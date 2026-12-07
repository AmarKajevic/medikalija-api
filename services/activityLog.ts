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

export const ACTIVITY_ACTION = "activity";

/** Oblast radnje (filter "Vrsta" na stranici Aktivnosti) */
export type LogCategory = "patients" | "dossier" | "billing" | "inventory" | "entries" | "reports" | "calendar" | "catalog" | "staff" | "settings" | "other";

const ID = "([0-9a-fA-F]{24})";
type Ref = "patient" | "spec" | "document" | "note" | "report" | "entry" | "event";

interface Rule {
  method: string;
  path: RegExp;
  /** Opis radnje; null = ne beleži se */
  label: string | null;
  category?: LogCategory;
  /** Na šta se odnosi id iz putanje (prva grupa u regex-u) — da se nađe korisnik */
  ref?: Ref;
}

const r = (method: string, path: string, label: string | null, category?: LogCategory, ref?: Ref): Rule => ({
  method,
  path: new RegExp(`^/api${path.replace(/:id/g, ID)}/?$`),
  label,
  category,
  ref,
});

const RULES: Rule[] = [
  // ---------- ne beleži se ----------
  r("*", "/auth/(login|google|refresh|logout|forgot|password|link/[^/]+|sessions/.*|links/send)", null),
  r("*", "/notifications.*", null),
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
  r("PATCH", "/patient/:id/readmit", "Ponovni prijem korisnika", "patients", "patient"),
  r("DELETE", "/patient/:id", "Obrisan korisnik", "patients"),
  r("POST", "/patient/duplicates/remove", "Obrisani duplikati korisnika", "patients"),

  // ---------- socijalni dosije i karton ----------
  r("PATCH", "/social/profile/:id", "Izmenjen karton korisnika", "dossier", "patient"),
  r("POST", "/social/documents", "Napisan dokument dosijea", "dossier"),
  r("POST", "/social/payer-options", "Dodata opcija „Ko plaća smeštaj”", "dossier"),
  r("PUT", "/social/documents/:id", "Izmenjen dokument dosijea", "dossier", "document"),
  r("POST", "/social/documents/:id/finalize", "Zaključen dokument dosijea", "dossier", "document"),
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
  r("POST", "/supplies/options", "Dodata opcija (perionica / higijenski paket)", "catalog"),
  r("PUT", "/supplies/options/:id", "Izmenjena opcija (perionica / higijenski paket)", "catalog"),
  r("DELETE", "/supplies/options/:id", "Obrisana opcija (perionica / higijenski paket)", "catalog"),
  r("POST", "/supplies/entries", "Unos: perionica veša / higijenski paket", "billing"),
  r("DELETE", "/supplies/entries/:id", "Obrisan unos (perionica / higijenski paket)", "billing"),
  r("POST", "/supplies/entries/:id/accept", "Odobren unos (perionica / higijenski paket)", "billing"),
  r("POST", "/supplies/entries/:id/reject", "Odbijen unos (perionica / higijenski paket)", "billing"),
  r("POST", "/specification/:id/email", "Specifikacija poslata mejlom", "billing", "spec"),
  r("POST", "/specification/:id/billing", "Sačuvan obračun (dug, smeštaj, kurs)", "billing", "spec"),
  r("PATCH", "/specification/:id/note", "Izmenjena napomena specifikacije", "billing", "spec"),
  r("POST", "/specification/:id/add-costs", "Dodat trošak u specifikaciju", "billing", "spec"),
  r("PATCH", "/specification/:id/item/[0-9a-fA-F]{24}", "Izmenjena stavka specifikacije", "billing", "spec"),
  r("DELETE", "/specification/:id/item/[0-9a-fA-F]{24}", "Obrisana stavka specifikacije", "billing", "spec"),

  r("DELETE", "/(?:medicine|articles|diagnosis|analysis/combination)/patient/:id/[a-z]+/delete-all", "Obrisana istorija korisnika", "patients", "patient"),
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
  r("POST", "/articles/add", "Potrošni materijal dodat na stanje", "inventory"),
  r("PUT", "/articles/:id", "Izmenjen potrošni materijal / dopuna stanja", "inventory"),
  r("DELETE", "/articles/:id", "Obrisan potrošni materijal", "inventory"),
  r("POST", "/medicine-reserve/move", "Lek premešten u rezervu", "inventory"),
  r("POST", "/medicine-reserve/return", "Lek vraćen iz rezerve", "inventory"),
  r("DELETE", "/medicine-reserve/:id", "Obrisan lek iz rezerve", "inventory"),

  // ---------- kalendar ----------
  r("POST", "/calendar", "Zakazan događaj", "calendar"),
  r("PUT", "/calendar/:id", "Izmenjen događaj", "calendar", "event"),
  r("DELETE", "/calendar/:id", "Obrisan događaj", "calendar"),
  r("POST", "/calendar/titles", "Dodat naziv događaja", "catalog"),
  r("PUT", "/calendar/titles/:id", "Izmenjen naziv događaja", "catalog"),
  r("DELETE", "/calendar/titles/:id", "Obrisan naziv događaja", "catalog"),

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

// Šabloni i cenovnici: ista tri pravila za svaki
const CATALOG: Array<[string, string]> = [
  ["/analysis", "analiza"],
  ["/analysis/combination", "kombinacija analiza"],
  ["/combinationGroup", "grupa analiza"],
  ["/diagnosisTemplate", "šablon nege (učinak rada)"],
  ["/care-tasks", "usluga (medicinsko osoblje)"],
  ["/lodging-prices", "cena smeštaja"],
  ["/lodging-notes", "napomena smeštaja"],
  ["/physio-prices", "vrsta / cena fizikalne terapije"],
  ["/professional-services", "stručna usluga"],
  ["/extra-costs", "drugi trošak"],
];
for (const [base, what] of CATALOG) {
  RULES.push(
    r("POST", `${base}(/add)?`, `Dodata stavka: ${what}`, "catalog"),
    r("PUT", `${base}/[^/]+`, `Izmenjena stavka: ${what}`, "catalog"),
    r("DELETE", `${base}/[^/]+`, `Obrisana stavka: ${what}`, "catalog"),
    r("DELETE", `${base}/(combinations|combination-groups)/[^/]+`, `Obrisana stavka: ${what}`, "catalog")
  );
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Upisi koji su u toku (upisuju se posle odgovora). Testovi ih sačekaju pre brisanja baze.
const inFlight = new Set<Promise<unknown>>();
export const settleActivityLog = () => Promise.allSettled([...inFlight]);

export function describeRequest(method: string, path: string): { label: string | null; category: LogCategory; ref?: Ref; id?: string } {
  for (const rule of RULES) {
    if (rule.method !== "*" && rule.method !== method) continue;
    const m = rule.path.exec(path);
    if (!m) continue;
    return { label: rule.label, category: rule.category ?? "other", ref: rule.ref, id: m[1] };
  }
  // Ruta bez pravila (npr. dodata kasnije): beleži se opštim opisom
  return { label: `Izmena (${method} ${path.replace(/^\/api/, "").replace(/[0-9a-fA-F]{24}/g, "…")})`, category: "other" };
}

type Body = Record<string, unknown> | undefined;
const oid = (v: unknown) => (typeof v === "string" && mongoose.isValidObjectId(v) ? v : v && typeof v === "object" && "_id" in v ? String((v as { _id: unknown })._id) : null);

// Kog korisnika (pacijenta) se radnja tiče: iz putanje, tela zahteva ili odgovora
async function patientOf(ref: Ref | undefined, id: string | undefined, body: Body, payload: Body): Promise<string | null> {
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
    // Novi korisnik, dokument, događaj...: id je u odgovoru
    const p = payload ?? {};
    return oid((p.patient as Body)?._id) ?? oid((p.document as Body)?.patient) ?? oid((p.event as Body)?.patient) ?? oid(p.patientId) ?? null;
  } catch {
    return null;
  }
}

// Naziv stavke (lek, usluga, događaj...) — samo nazivi, nikad lični podaci: kod korisnika,
// dosijea i osoblja "name" je ime osobe, pa se tamo ne uzima
const NAMED: LogCategory[] = ["inventory", "catalog", "calendar", "billing"];
function detailOf(category: LogCategory, body: Body, payload: Body): string {
  if (!NAMED.includes(category)) return "";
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
  // Odgovor se pamti da bi se iz njega pročitao id novog korisnika/dokumenta
  const json = res.json.bind(res);
  res.json = (data: unknown) => {
    res.locals.activityPayload = data;
    return json(data);
  };
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.user?._id) return;
    const path = req.originalUrl.split("?")[0]!.replace(/\/+$/, "");
    const what = describeRequest(req.method, path);
    if (!what.label) return;
    const body = (req.body ?? undefined) as Body;
    const payload = (res.locals.activityPayload ?? undefined) as Body;
    const write = (async () => {
      const patient = await patientOf(what.ref, what.id, body, payload);
      await AuditLog.create({
        action: ACTIVITY_ACTION,
        user: req.user._id,
        patient,
        summary: what.label!.slice(0, 300),
        fields: [what.category],
        detail: detailOf(what.category, body, payload),
      });
    })().catch((err) => console.error("activity log:", err));
    inFlight.add(write);
    void write.finally(() => inFlight.delete(write));
  });
  next();
}
