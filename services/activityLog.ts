// services/activityLog.ts
//
// Zapisnik svih radnji osoblja za "Aktivnosti osoblja". Middleware posle svakog uspešnog zahteva
// koji menja podatke (POST/PUT/PATCH/DELETE) upisuje ko je, kada i šta uradio — i za kog korisnika.
// Opis radnje dolazi iz tabele RULES ispod; nova ruta bez pravila se beleži opštim opisom, pa
// nijedna radnja ne promakne.
//
// Ne beleži se:
//  - ono što se u aktivnostima već prikazuje iz svojih zapisa (unosi sestara, data terapija i
//    potrošni materijal, analize, učinak rada, socijalne beleške, potpisani lekarski izveštaji)
//  - automatsko čuvanje nacrta lekarskog izveštaja (svakih par sekundi dok doktor kuca)
//  - prijava, sesije, lozinka, obaveštenja, pregled obračuna bez čuvanja
// Čuvaju se samo nazivi (npr. naziv leka), nikad osetljive vrednosti (JMBG, dijagnoze...).
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import Specification from "../models/Specification.js";
import SocialDocument from "../models/SocialDocument.js";
import SocialNote from "../models/SocialNote.js";
import MedicalReport from "../models/MedicalReport.js";
import NurseEntry from "../models/NurseEntry.js";
import CalendarEvent from "../models/CalendarEvent.js";
import StockIssue from "../models/StockIssue.js";
import SupplyEntry from "../models/SupplyEntry.js";
import SupplyOption from "../models/SupplyOption.js";
import Analysis from "../models/Analysis.js";
import Combination from "../models/Combination.js";
import CombinationGroup from "../models/CombinationGroup.js";
import DiagnosisTemplate from "../models/DiagnosisTemplate.js";
import CareTask from "../models/CareTask.js";
import LodgingPrice from "../models/LodgingPrice.js";
import LodgingNote from "../models/LodgingNote.js";
import PhysioPrice from "../models/PhysioPrice.js";
import ProfessionalService from "../models/ProfessionalService.js";
import ExtraCost from "../models/ExtraCost.js";
import EventTitle from "../models/EventTitle.js";
import ItemBundle from "../models/ItemBundle.js";

export const ACTIVITY_ACTION = "activity";

/** Oblast radnje (filter "Vrsta" na stranici Aktivnosti) */
export type LogCategory = "patients" | "dossier" | "billing" | "inventory" | "entries" | "reports" | "calendar" | "catalog" | "staff" | "settings" | "other";

const ID = "([0-9a-fA-F]{24})";
type Ref = "patient" | "spec" | "document" | "note" | "report" | "entry" | "event";

type Body = Record<string, unknown> | undefined;

/** Šta se zna o radnji: telo zahteva, odgovor i stavka pročitana PRE izmene (npr. naziv obrisanog) */
interface Ctx {
  body: Body;
  payload: Body;
  before: Body;
}

interface Rule {
  method: string;
  path: RegExp;
  /** Opis radnje; null = ne beleži se */
  label: string | null;
  category?: LogCategory;
  /** Na šta se odnosi id iz putanje (prva grupa u regex-u) — da se nađe korisnik */
  ref?: Ref;
  /** Oblast koja se prikazuje kao vrsta (npr. "Analize" za cenovnik analiza) */
  area?: string;
  /** Čita stavku pre izmene (iz grupa u putanji) — za naziv obrisanog i korisnika */
  lookup?: (m: RegExpExecArray) => Promise<Body>;
  /** Tačniji opis kad zavisi od podataka (npr. vrsta usluge) */
  more?: (c: Ctx) => { label?: string; area?: string; detail?: string };
}

const r = (method: string, path: string, label: string | null, category?: LogCategory, ref?: Ref, extra: Partial<Rule> = {}): Rule => ({
  method,
  path: new RegExp(`^/api${path.replace(/:id/g, ID)}/?$`),
  label,
  category,
  ref,
  ...extra,
});

const lean = (q: { lean: () => Promise<unknown> }) => q.lean() as Promise<Body>;

// ---------- usluge: perionica veša, higijenski paket, dodatna fizikalna terapija ----------
const SUPPLY_AREA: Record<string, string> = { laundry: "Perionica veša", hygiene: "Higijenski paket", physio: "Dodatne fizikalne terapije" };
const sub = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);
const supplyOf = (c: Ctx) => sub(c.payload?.entry) ?? sub(c.payload?.option) ?? c.before;
const supplyArea = (c: Ctx) => SUPPLY_AREA[String(c.body?.kind ?? supplyOf(c)?.kind ?? "")] ?? "Usluge";
const supplyName = (c: Ctx) => String(supplyOf(c)?.name ?? c.body?.name ?? "");
const day = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  return m ? `${m[3]}.${m[2]}.${m[1]}.` : "";
};
const supply = (label: string) => (c: Ctx) => ({ label, area: supplyArea(c), detail: supplyName(c) });
const findEntry = (m: RegExpExecArray) => lean(SupplyEntry.findById(m[1], { name: 1, kind: 1, patient: 1, recurring: 1 }));
const findOption = (m: RegExpExecArray) => lean(SupplyOption.findById(m[1], { name: 1, kind: 1 }));

async function specItem(m: RegExpExecArray): Promise<Body> {
  const spec = (await Specification.findOne({ _id: m[1], "items._id": m[2] }, { "items.$": 1 }).lean()) as { items?: Array<{ name?: string }> } | null;
  return spec?.items?.[0] ? { name: spec.items[0].name ?? "" } : undefined;
}

const RULES: Rule[] = [
  // ---------- ne beleži se ----------
  r("*", "/auth/(login|google|refresh|logout|forgot|password|link/[^/]+|sessions/.*|links/send)", null),
  r("*", "/notifications.*", null),
  r("*", "/help/.*", null), // pitanja pomoćniku ("Pomoć")
  r("POST", "/nurse-entries", null), // prikazuje se kao unos sestre
  r("POST", "/medicine/use", null),
  r("POST", "/articles/use", null),
  r("POST", "/analysis/combination/addToPatient/:id", null),
  r("POST", "/diagnosis/addDiagnosis", null),
  r("POST", "/social-notes", null),
  r("POST", "/medical-reports", null), // nacrt je privatan; potpisan izveštaj se prikazuje posebno
  r("PUT", "/medical-reports/:id", null), // automatsko čuvanje nacrta
  r("POST", "/medical-reports/:id/sign", null),
  r("DELETE", "/medical-reports/:id", null), // brisanje sopstvenog nacrta
  r("POST", "/specification/calculate-preview", null),
  // Izveštaj fizioterapeuta: nacrt je privatan; potpisan se prikazuje posebno
  r("POST", "/physio-reports", null),
  r("PUT", "/physio-reports/:id", null),
  r("POST", "/physio-reports/:id/sign", null),
  r("DELETE", "/physio-reports/:id", null),

  // ---------- korisnici ----------
  r("POST", "/patient/addPatient", "Novi korisnik", "patients"),
  r("POST", "/social/residents", "Novi korisnik", "patients"),
  r("PUT", "/patient/:id", "Izmenjeni podaci korisnika", "patients", "patient"),
  r("PATCH", "/patient/:id/discharge", "Otpust korisnika", "patients", "patient"),
  r("PATCH", "/patient/:id/readmit", "Reaktivacija korisnika", "patients", "patient"),
  r("DELETE", "/patient/:id", "Obrisan korisnik", "patients"),
  r("POST", "/patient/duplicates/remove", "Obrisani duplikati korisnika", "patients"),

  // ---------- socijalni dosije i karton ----------
  r("PATCH", "/social/profile/:id", "Izmenjen karton korisnika", "dossier", "patient"),
  r("POST", "/social/documents", "Napisan dokument dosijea", "dossier"),
  r("POST", "/social/payer-options", "Dodata opcija „Ko plaća smeštaj”", "dossier"),
  r("PUT", "/social/documents/:id", "Izmenjen dokument dosijea", "dossier", "document"),
  r("POST", "/social/documents/:id/finalize", "Zaključen dokument dosijea", "dossier", "document"),
  r("POST", "/social/documents/:id/reopen", "Otvoren zaključen dokument radi izmene", "dossier", "document"),
  r("DELETE", "/social/documents/:id", "Obrisan nacrt dokumenta", "dossier"),
  r("POST", "/social/templates", "Dodat Word šablon", "dossier"),
  r("PUT", "/social/templates/:id", "Izmenjen Word šablon", "dossier"),
  r("DELETE", "/social/templates/:id", "Obrisan Word šablon", "dossier"),
  r("PUT", "/social-notes/:id", "Izmenjena socijalna beleška", "dossier", "note"),
  r("POST", "/social-notes/:id/follow-up", "Završen podsetnik", "dossier", "note"),
  r("DELETE", "/social-notes/:id", "Obrisana socijalna beleška", "dossier"),

  // ---------- specifikacija i obračun ----------
  r("POST", "/specification/:id/billing-period", "Izabran period specifikacije", "billing", "patient"),
  r("POST", "/specification/:id/non-standard", "Otvoren vanstandardni period", "billing", "patient"),
  r("POST", "/specification/:id/periods", "Otvoren period specifikacije", "billing", "patient"),
  r("PUT", "/specification/:id/periods/[0-9a-fA-F]{24}", "Izmenjeni datumi perioda", "billing", "patient"),
  r("POST", "/specification/:id/activate", "Aktiviran period specifikacije", "billing", "patient"),
  r("POST", "/specification/:id/activate-next", "Aktiviran sledeći period", "billing", "patient"),
  r("POST", "/specification/:id/activate/[0-9a-fA-F]{24}", "Aktiviran period specifikacije", "billing", "patient"),
  r("POST", "/specification/:id/share", null), // pravi se pri svakom PDF-u sa QR kodom
  r("DELETE", "/specification/:id/shares", "Poništeni linkovi za pregled specifikacije", "billing", "spec"),
  r("POST", "/specification/:id/payment", "Izmenjen status uplate specifikacije", "billing", "spec"),
  r("POST", "/supplies/options", "Nova opcija u cenovniku", "catalog", undefined, { more: supply("Nova opcija u cenovniku") }),
  r("PUT", "/supplies/options/:id", "Izmenjena opcija u cenovniku", "catalog", undefined, { lookup: findOption, more: supply("Izmenjena opcija u cenovniku") }),
  r("DELETE", "/supplies/options/:id", "Obrisana opcija iz cenovnika", "catalog", undefined, { lookup: findOption, more: supply("Obrisana opcija iz cenovnika") }),
  r("POST", "/supplies/entries", "Nov unos usluge", "billing", undefined, {
    more: (c) => {
      const e = sub(c.payload?.entry);
      const label =
        e?.kind === "physio"
          ? "Zabeležena dodatna fizikalna terapija"
          : e?.status === "logged"
            ? "Zabeležena usluga (nije od doma, ne naplaćuje se)"
            : e?.recurring
              ? e?.status === "pending"
                ? "Nova mesečna usluga — poslata na odobrenje"
                : "Nova mesečna usluga — naplaćuje se svakog meseca"
              : e?.status === "pending"
                ? "Nova usluga — poslata na odobrenje"
                : "Nova usluga — dodata u specifikaciju";
      return { label, area: supplyArea(c), detail: supplyName(c) };
    },
  }),
  r("PUT", "/supplies/entries/:id", "Izmenjena dodatna fizikalna terapija", "billing", undefined, { lookup: findEntry, more: supply("Izmenjena dodatna fizikalna terapija") }),
  r("DELETE", "/supplies/entries/:id", "Obrisan unos usluge", "billing", undefined, { lookup: findEntry, more: supply("Obrisan unos usluge") }),
  r("POST", "/supplies/entries/:id/accept", "Odobrena usluga", "billing", undefined, {
    lookup: findEntry,
    more: (c) => ({ label: c.before?.recurring ? "Odobrena mesečna usluga" : "Odobrena usluga — dodata u specifikaciju", area: supplyArea(c), detail: supplyName(c) }),
  }),
  r("POST", "/supplies/entries/:id/reject", "Odbijena usluga", "billing", undefined, { lookup: findEntry, more: supply("Odbijena usluga") }),
  r("POST", "/supplies/entries/:id/stop", "Obustavljena mesečna usluga", "billing", undefined, {
    lookup: findEntry,
    more: (c) => ({
      label: c.body?.endDate ? `Obustavljena mesečna usluga (prestala ${day(c.body.endDate)})` : "Mesečna usluga ponovo traje",
      area: supplyArea(c),
      detail: supplyName(c),
    }),
  }),
  r("POST", "/specification/:id/email", "Specifikacija poslata mejlom", "billing", "spec"),
  r("POST", "/specification/:id/billing", "Sačuvan obračun (dug, smeštaj, kurs)", "billing", "spec"),
  r("PATCH", "/specification/:id/note", "Izmenjena napomena specifikacije", "billing", "spec"),
  r("POST", "/specification/:id/add-costs", "Dodat trošak u specifikaciju", "billing", "spec"),
  r("PATCH", "/specification/:id/item/([0-9a-fA-F]{24})", "Izmenjena stavka specifikacije", "billing", "spec", {
    lookup: specItem,
    more: (c) => ({ detail: [c.before?.name, c.body?.amount !== undefined ? `nova količina ${String(c.body.amount).replace(".", ",")}` : ""].filter(Boolean).join(" · ") }),
  }),
  r("DELETE", "/specification/:id/item/([0-9a-fA-F]{24})", "Obrisana stavka specifikacije", "billing", "spec", { lookup: specItem, more: (c) => ({ detail: String(c.before?.name ?? "") }) }),

  r("DELETE", "/(?:medicine|articles|diagnosis|analysis/combination)/patient/:id/[a-z]+/delete-all", "Obrisana istorija korisnika", "patients", "patient"),
  r("POST", "/bundles/:id/charge", "Kombinacija stavki dodata u specifikaciju", "billing", undefined, {
    area: "Kombinacije stavki",
    lookup: (m) => lean(ItemBundle.findById(m[1], { name: 1 })),
    more: (c) => ({
      label: c.payload?.partial ? "Kombinacija stavki delimično dodata u specifikaciju" : "Kombinacija stavki dodata u specifikaciju",
      detail: [c.before?.name, Array.isArray(c.payload?.added) ? (c.payload.added as string[]).join(", ") : ""].filter(Boolean).join(": "),
    }),
  }),
  r("POST", "/physio-prices/charge", "Fizikalna terapija naplaćena u specifikaciji", "billing"),
  r("POST", "/professional-services/charge", "Stručna usluga dodata u specifikaciju", "billing"),

  // ---------- unosi osoblja (odobravanje) ----------
  r("POST", "/nurse-entries/accept", "Prihvaćeni unosi osoblja", "entries"),
  r("POST", "/nurse-entries/:id/accept", "Prihvaćen unos osoblja", "entries", "entry"),
  r("POST", "/nurse-entries/:id/reject", "Odbijen unos osoblja", "entries", "entry"),
  r("DELETE", "/nurse-entries/:id", "Povučen unos", "entries"),

  // ---------- lekarski izveštaji ----------
  r("POST", "/medical-reports/:id/addenda", "Dopuna lekarskog izveštaja", "reports", "report"),

  // ---------- zalihe ----------
  r("POST", "/medicine/add", "Lek dodat na stanje", "inventory"),
  r("PUT", "/medicine/:id", "Izmenjen lek / dopuna stanja", "inventory"),
  r("DELETE", "/medicine/:id", "Obrisan lek", "inventory"),
  r("PATCH", "/medicine/form", "Lekovi razvrstani po vrsti", "inventory"),
  r("PUT", "/medicine/patient-stock/:id", "Izmenjena porodična zaliha leka", "inventory"),
  r("DELETE", "/medicine/patient-stock/:id", "Obrisana porodična zaliha leka", "inventory"),
  r("PUT", "/articles/patient/:patientId/stock/:articleId", "Izmenjena porodična zaliha potrošnog materijala", "inventory"),
  r("DELETE", "/articles/patient/:patientId/stock/:articleId", "Obrisana porodična zaliha potrošnog materijala", "inventory"),
  r("POST", "/articles/add", "Potrošni materijal dodat na stanje", "inventory"),
  r("PUT", "/articles/:id", "Izmenjen potrošni materijal / dopuna stanja", "inventory"),
  r("DELETE", "/articles/:id", "Obrisan potrošni materijal", "inventory"),
  r("POST", "/medicine-reserve/move", "Premešteno u rezervu", "inventory"),
  r("POST", "/medicine-reserve/return", "Vraćeno iz rezerve", "inventory"),
  r("DELETE", "/medicine-reserve/:id", "Obrisano iz rezerve", "inventory"),
  r("POST", "/stock-issues", "Izdato kuhinji sa stanja", "inventory", undefined, { more: (c) => ({ detail: `${String(sub(c.payload?.issue)?.name ?? "")} × ${String(sub(c.payload?.issue)?.amount ?? "")}` }) }),
  r("DELETE", "/stock-issues/:id", "Poništeno izdavanje kuhinji (vraćeno na stanje)", "inventory", undefined, { lookup: (m) => lean(StockIssue.findById(m[1], { name: 1 })) }),

  // ---------- kalendar ----------
  r("POST", "/calendar", "Zakazan događaj", "calendar"),
  r("PUT", "/calendar/:id", "Izmenjen događaj", "calendar", "event"),
  r("DELETE", "/calendar/:id", "Obrisan događaj", "calendar"),
  r("POST", "/calendar/titles", "Dodat naziv događaja", "catalog", undefined, { area: "Kalendar" }),
  r("PUT", "/calendar/titles/:id", "Izmenjen naziv događaja", "catalog", undefined, { area: "Kalendar", lookup: (m) => lean(EventTitle.findById(m[1], { name: 1 })) }),
  r("DELETE", "/calendar/titles/:id", "Obrisan naziv događaja", "catalog", undefined, { area: "Kalendar", lookup: (m) => lean(EventTitle.findById(m[1], { name: 1 })) }),

  // ---------- osoblje ----------
  r("POST", "/auth/invitations", "Pozvan novi član osoblja", "staff"),
  r("POST", "/auth/staff", "Dodat zaposleni (bez prijave)", "staff"),
  r("POST", "/auth/users/:id/invite", "Poslata pozivnica", "staff"),
  r("POST", "/auth/users/:id/reset-link", "Poslat link za novu lozinku", "staff"),
  r("PATCH", "/auth/users/:id", "Izmenjen nalog osoblja (uloga / pristup)", "staff"),
  r("DELETE", "/auth/users/:id", "Obrisan nalog osoblja", "staff"),

  // ---------- podešavanja ----------
  r("PUT", "/settings/facility", "Izmenjeni podaci ustanove", "settings"),
  r("PUT", "/settings/spec-template", "Izmenjen šablon specifikacije", "settings"),
  r("DELETE", "/settings/spec-template", "Vraćen podrazumevani šablon specifikacije", "settings"),
  r("PUT", "/exchange-rates", "Izmenjen kurs evra", "settings"),
];

// Šabloni i cenovnici: ista pravila za svaki. Vrsta u aktivnostima je oblast (npr. "Analize"),
// a naslov kaže šta je urađeno u cenovniku — da se ne pomeša sa unosom za korisnika.
type NameLookup = (id: string) => Promise<Body>;
interface CatalogDef {
  base: string;
  area: string;
  /** Naslovi: dodato, izmenjeno, obrisano */
  titles: [string, string, string];
  /** Stari opis ("Dodata stavka: analiza") — zapisi pre ove izmene se prikazuju novim naslovom */
  legacy: string;
  find?: NameLookup;
}
const byId =
  <T>(model: mongoose.Model<T>, field = "name"): NameLookup =>
  async (id) => {
    if (!mongoose.isValidObjectId(id)) return undefined;
    const doc = (await model.findById(id, { [field]: 1 }).lean()) as Record<string, unknown> | null;
    return doc ? { name: doc[field] } : undefined;
  };
export const CATALOG: CatalogDef[] = [
  { base: "/analysis", area: "Analize", titles: ["Nova analiza u cenovniku", "Izmenjena analiza u cenovniku", "Obrisana analiza iz cenovnika"], legacy: "analiza", find: byId(Analysis) },
  { base: "/analysis/combination", area: "Analize", titles: ["Nova kombinacija analiza", "Izmenjena kombinacija analiza", "Obrisana kombinacija analiza"], legacy: "kombinacija analiza", find: byId(Combination) },
  { base: "/combinationGroup", area: "Analize", titles: ["Nova grupa analiza", "Izmenjena grupa analiza", "Obrisana grupa analiza"], legacy: "grupa analiza", find: byId(CombinationGroup) },
  { base: "/diagnosisTemplate", area: "Učinak rada", titles: ["Nov šablon učinka rada", "Izmenjen šablon učinka rada", "Obrisan šablon učinka rada"], legacy: "šablon nege (učinak rada)", find: byId(DiagnosisTemplate) },
  { base: "/care-tasks", area: "Nega", titles: ["Nova usluga nege u cenovniku", "Izmenjena usluga nege u cenovniku", "Obrisana usluga nege iz cenovnika"], legacy: "usluga (medicinsko osoblje)", find: byId(CareTask) },
  { base: "/lodging-prices", area: "Smeštaj", titles: ["Nova cena smeštaja", "Izmenjena cena smeštaja", "Obrisana cena smeštaja"], legacy: "cena smeštaja", find: byId(LodgingPrice) },
  { base: "/lodging-notes", area: "Smeštaj", titles: ["Nova napomena smeštaja", "Izmenjena napomena smeštaja", "Obrisana napomena smeštaja"], legacy: "napomena smeštaja", find: byId(LodgingNote, "text") },
  {
    base: "/physio-prices",
    area: "Fizikalna terapija",
    titles: ["Nova vrsta fizikalne terapije", "Izmenjena vrsta / cena fizikalne terapije", "Obrisana vrsta fizikalne terapije"],
    legacy: "vrsta / cena fizikalne terapije",
    find: async (kind) => {
      const doc = (await PhysioPrice.findOne({ kind }, { name: 1, kind: 1 }).lean()) as { name?: string; kind?: string } | null;
      return doc ? { name: doc.name || doc.kind } : undefined;
    },
  },
  { base: "/professional-services", area: "Stručne usluge", titles: ["Nova stručna usluga u cenovniku", "Izmenjena stručna usluga", "Obrisana stručna usluga"], legacy: "stručna usluga", find: byId(ProfessionalService) },
  { base: "/bundles", area: "Kombinacije stavki", titles: ["Nova kombinacija stavki", "Izmenjena kombinacija stavki", "Obrisana kombinacija stavki"], legacy: "kombinacija stavki", find: byId(ItemBundle) },
  { base: "/extra-costs", area: "Drugi troškovi", titles: ["Nov trošak u cenovniku", "Izmenjen trošak u cenovniku", "Obrisan trošak iz cenovnika"], legacy: "drugi trošak", find: byId(ExtraCost) },
];
for (const c of CATALOG) {
  const lookup = c.find ? (m: RegExpExecArray) => c.find!(m[1]!) : undefined;
  const [added, changed, removed] = c.titles;
  RULES.push(
    r("POST", `${c.base}(/add)?`, added, "catalog", undefined, { area: c.area }),
    r("PUT", `${c.base}/([^/]+)`, changed, "catalog", undefined, { area: c.area, lookup }),
    r("DELETE", `${c.base}/([^/]+)`, removed, "catalog", undefined, { area: c.area, lookup }),
    r("DELETE", `${c.base}/(?:combinations|combination-groups)/([^/]+)`, removed, "catalog", undefined, { area: c.area, lookup })
  );
}

/**
 * Prikaz zapisa iz zapisnika: oblast (vrsta) i naslov. Stari zapisi cenovnika ("Dodata stavka:
 * analiza") dobijaju novu oblast i naslov, da se vidi da je menjan cenovnik analiza.
 */
export function presentLog(summary: string, fields: readonly string[] | null | undefined): { title: string; area: string } {
  const area = fields?.[1] ?? "";
  const m = /^(Dodata|Izmenjena|Obrisana) stavka: (.+)$/.exec(summary);
  const def = m ? CATALOG.find((c) => c.legacy === m[2]) : undefined;
  if (def) return { title: def.titles[m![1] === "Dodata" ? 0 : m![1] === "Izmenjena" ? 1 : 2], area: def.area };
  return { title: summary, area };
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matchRule(method: string, path: string): { rule: Rule; m: RegExpExecArray } | null {
  for (const rule of RULES) {
    if (rule.method !== "*" && rule.method !== method) continue;
    const m = rule.path.exec(path);
    if (m) return { rule, m };
  }
  return null;
}

// Upisi koji su u toku (upisuju se posle odgovora). Testovi ih sačekaju pre brisanja baze.
const inFlight = new Set<Promise<unknown>>();
export const settleActivityLog = () => Promise.allSettled([...inFlight]);

export function describeRequest(method: string, path: string): { label: string | null; category: LogCategory; ref?: Ref; id?: string } {
  const found = matchRule(method, path);
  if (found) {
    const { rule, m } = found;
    return { label: rule.label, category: rule.category ?? "other", ...(rule.ref ? { ref: rule.ref } : {}), ...(m[1] ? { id: m[1] } : {}) };
  }
  // Ruta bez pravila (npr. dodata kasnije): beleži se opštim opisom
  return { label: `Izmena (${method} ${path.replace(/^\/api/, "").replace(/[0-9a-fA-F]{24}/g, "…")})`, category: "other" };
}

const oid = (v: unknown) => (typeof v === "string" && mongoose.isValidObjectId(v) ? v : v && typeof v === "object" && "_id" in v ? String((v as { _id: unknown })._id) : null);

// Kog korisnika (pacijenta) se radnja tiče: iz putanje, tela zahteva ili odgovora
async function patientOf(ref: Ref | undefined, id: string | undefined, body: Body, payload: Body, before?: Body): Promise<string | null> {
  try {
    if (ref && id) {
      if (ref === "patient") return id;
      const found =
        ref === "spec"
          ? await Specification.findById(id, { patientId: 1 }).lean().then((d) => d?.patientId)
          : ref === "document"
            ? await SocialDocument.findById(id, { patient: 1 }).lean().then((d) => d?.patient)
            : ref === "note"
              ? await SocialNote.findById(id, { patient: 1 }).lean().then((d) => d?.patient)
              : ref === "report"
                ? await MedicalReport.findById(id, { patient: 1 }).lean().then((d) => d?.patient)
                : ref === "entry"
                  ? await NurseEntry.findById(id, { patient: 1 }).lean().then((d) => d?.patient)
                  : await CalendarEvent.findById(id, { patient: 1 }).lean().then((d) => d?.patient);
      if (found) return String(found);
    }
    const fromBody = oid(body?.patientId) ?? oid(body?.patient);
    if (fromBody) return fromBody;
    if (before) {
      const fromBefore = oid(before.patient);
      if (fromBefore) return fromBefore;
    }
    // Novi korisnik, dokument, događaj...: id je u odgovoru
    const p = payload ?? {};
    return oid((p.patient as Body)?._id) ?? oid((p.document as Body)?.patient) ?? oid((p.event as Body)?.patient) ?? oid((p.entry as Body)?.patient) ?? oid(p.patientId) ?? null;
  } catch {
    return null;
  }
}

// Naziv stavke (lek, usluga, događaj...) — samo nazivi, nikad lični podaci: kod korisnika,
// dosijea i osoblja "name" je ime osobe, pa se tamo ne uzima
const NAMED: LogCategory[] = ["inventory", "catalog", "calendar", "billing"];
function detailOf(category: LogCategory, body: Body, payload: Body, before?: Body): string {
  if (!NAMED.includes(category)) return "";
  if (typeof before?.name === "string" && before.name.trim() && !body?.name) return before.name.trim().slice(0, 120);
  const fromPayload = (key: string) => {
    const v = payload?.[key] as Body;
    return typeof v?.name === "string" ? v.name : typeof v?.title === "string" ? v.title : "";
  };
  const text = [body?.name, body?.title, body?.label].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const value = text ?? (fromPayload("medicine") || fromPayload("article") || fromPayload("event") || fromPayload("task") || "");
  return value.trim().slice(0, 120);
}

/** Middleware: posle uspešnog zahteva koji menja podatke upisuje radnju u zapisnik. */
export function recordActivity(req: Request, res: Response, next: NextFunction) {
  if (!MUTATING.has(req.method)) return next();
  const path = req.originalUrl.split("?")[0]!.replace(/\/+$/, "");
  const found = matchRule(req.method, path);
  if (found && found.rule.label === null) return next();
  // Odgovor se pamti da bi se iz njega pročitao id novog korisnika/dokumenta
  const json = res.json.bind(res);
  res.json = (data: unknown) => {
    res.locals.activityPayload = data;
    return json(data);
  };
  // Stavka pre izmene (npr. naziv onoga što se briše) — jedan upit, samo za takve rute
  const before: Promise<Body> = found?.rule.lookup ? found.rule.lookup(found.m).catch(() => undefined) : Promise.resolve(undefined);
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.user?._id) return;
    const what = describeRequest(req.method, path);
    if (!what.label) return;
    const body = (req.body ?? undefined) as Body;
    const payload = (res.locals.activityPayload ?? undefined) as Body;
    const write = (async () => {
      const prior = await before;
      const extra = found?.rule.more?.({ body, payload, before: prior }) ?? {};
      const area = extra.area ?? found?.rule.area ?? "";
      const patient = await patientOf(what.ref, what.id, body, payload, prior);
      await AuditLog.create({
        action: ACTIVITY_ACTION,
        user: req.user._id,
        patient,
        summary: (extra.label ?? what.label!).slice(0, 300),
        fields: area ? [what.category, area] : [what.category],
        detail: (extra.detail || detailOf(what.category, body, payload, prior)).slice(0, 120),
      });
    })().catch((err) => console.error("activity log:", err));
    inFlight.add(write);
    void write.finally(() => inFlight.delete(write));
  });
  before.then(() => next(), () => next());
}
