// Polja za Word šablone: jedan katalog (naziv polja, opis, grupa) i jedno mesto gde se
// popunjavaju iz podataka korisnika. Podatak unet jednom (npr. JMBG, staratelj) pojavljuje se
// u svakom šablonu koji koristi to polje. Nazivi su bez kvačica da se lako kucaju u Wordu.
import Patient from "../../models/Patient.js";
import { currentStayFrom } from "../patientStay.js";
import SocialProfile, { applicantIsSelf } from "../../models/SocialProfile.js";
import SocialDocument from "../../models/SocialDocument.js";
import SocialNote from "../../models/SocialNote.js";
import GlobalSetting, { DEFAULT_FACILITY } from "../../models/GlobalSetting.js";
import { calendarDayInZone, normalizeStoredDay } from "../../utils/dateUtils.js";
import { genderWords, scaleFields } from "./formFields.js";
import { addressLocative, declinePerson, declinePlace } from "./declension.js";
import { currentScale, type ScaleScores } from "./supportScale.js";

export interface MergeFieldDef {
  key: string;
  label: string;
  group: string;
}
export interface MergeListDef {
  key: string;
  label: string;
  fields: MergeFieldDef[];
}

const F = (group: string, key: string, label: string): MergeFieldDef => ({ key, label, group });

export const MERGE_FIELDS: MergeFieldDef[] = [
  F("Korisnik", "ime", "Ime"),
  F("Korisnik", "prezime", "Prezime"),
  F("Korisnik", "ime_prezime", "Ime i prezime"),
  F("Korisnik", "jmbg", "JMBG"),
  F("Korisnik", "datum_rodjenja", "Datum rođenja"),
  F("Korisnik", "datum_i_mesto_rodjenja", "Datum i mesto rođenja"),
  F("Korisnik", "godine", "Broj godina"),
  F("Korisnik", "mesto_rodjenja", "Mesto rođenja"),
  F("Korisnik", "ime_roditelja", "Ime jednog roditelja"),
  F("Korisnik", "pol", "Pol"),
  F("Korisnik", "adresa", "Adresa prebivališta"),
  F("Korisnik", "opstina", "Opština prebivališta"),
  F("Korisnik", "drzavljanstvo", "Državljanstvo"),
  F("Korisnik", "bracni_status", "Bračni status"),
  F("Korisnik", "obrazovanje", "Obrazovanje"),
  F("Korisnik", "zanimanje", "Zanimanje"),
  F("Korisnik", "broj_licne_karte", "Broj lične karte"),
  F("Korisnik", "prezime_ime", "Prezime i ime"),
  F("Korisnik", "prezime_roditelj_ime", "Prezime, ime jednog roditelja i ime"),
  F("Korisnik", "godina_rodjenja", "Godina rođenja"),
  F("Korisnik", "prezime_pre_braka", "Prezime pre zaključenja braka"),
  F("Korisnik", "otac", "Prezime i ime oca"),
  F("Korisnik", "majka", "Prezime i ime majke i njeno devojačko prezime"),
  F("Korisnik", "bracni_drug", "Bračni drug (ime, devojačko prezime, adresa)"),
  F("Korisnik", "nacionalnost", "Nacionalnost"),
  F("Korisnik", "veroispovest", "Veroispovest"),
  F("Korisnik", "socijalni_status", "Socijalni status"),
  F("Korisnik", "osiguranje_osnov", "Zdravstveno osiguranje — osnov"),
  F("Korisnik", "imovina", "Podaci o imovini"),
  F("Korisnik", "telefon", "Telefon korisnika"),
  F("Korisnik", "email", "E-pošta korisnika"),
  F("Korisnik", "dijagnoza", "Bolest (za izjavu srodnika)"),
  F("Prijem", "datum_zahteva", "Datum zahteva za prijem"),
  F("Prijem", "podnosilac", "Podnosilac zahteva / obveznik ugovora"),
  F("Prijem", "podnosilac_srodstvo", "Srodstvo podnosioca"),
  F("Prijem", "podnosilac_adresa", "Adresa podnosioca"),
  F("Prijem", "podnosilac_jmbg", "JMBG podnosioca"),
  F("Prijem", "podnosilac_lk", "Broj lične karte podnosioca"),
  F("Prijem", "podnosilac_telefon", "Telefon podnosioca"),
  F("Prijem", "podnosilac_email", "E-pošta podnosioca"),
  F("Ugovor", "obveznik", "Obveznik ugovora — ime i prezime"),
  F("Ugovor", "obveznik_adresa", "Adresa obveznika"),
  F("Ugovor", "obveznik_jmbg", "JMBG obveznika"),
  F("Ugovor", "obveznik_lk", "Broj lične karte obveznika"),
  F("Ugovor", "obveznik_telefon", "Telefon obveznika"),
  F("Ugovor", "obveznik_email", "E-pošta obveznika"),
  F("Prijem", "placa_smestaj_tekst", "Ko snosi troškove smeštaja (iz „Ko plaća smeštaj”)"),
  F("Prijem", "cena_eur", "Cena smeštaja (EUR)"),
  F("Prijem", "datum_otpusta", "Datum prestanka smeštaja"),
  F("Prijem", "prestanak_ostalo", "Osnov prestanka — ostalo (opis)"),
  F("Korisnik", "lbo", "LBO / broj zdravstvene kartice"),
  F("Korisnik", "izabrani_lekar", "Izabrani lekar"),
  F("Smeštaj", "broj_dosijea", "Broj dosijea"),
  F("Smeštaj", "datum_prijema", "Datum prijema"),
  F("Smeštaj", "smestaj", "Smeštaj (odeljenje, soba)"),
  F("Smeštaj", "osnov_smestaja", "Osnov smeštaja"),
  F("Smeštaj", "osnov_smestaja_opis", "Osnov smeštaja sa brojem ugovora / rešenja"),
  F("Smeštaj", "broj_ugovora", "Broj ugovora"),
  F("Smeštaj", "datum_ugovora", "Datum ugovora"),
  F("Smeštaj", "csr", "Centar za socijalni rad"),
  F("Smeštaj", "voditelj_slucaja", "Voditelj slučaja"),
  F("Smeštaj", "broj_resenja_csr", "Broj rešenja CSR-a"),
  F("Smeštaj", "datum_resenja_csr", "Datum rešenja CSR-a"),
  F("Smeštaj", "penzija", "Vrsta penzije"),
  F("Smeštaj", "prihodi", "Redovna lična primanja (iznos)"),
  F("Smeštaj", "placa_smestaj", "Ko plaća smeštaj"),
  F("Smeštaj", "stepen_podrske", "Stepen podrške"),
  F("Smeštaj", "zaduzeni_zaposleni", "Zaduženi zaposleni iz delokruga svog rada"),
  F("Pravni status", "poslovna_sposobnost", "Poslovna sposobnost"),
  F("Pravni status", "staratelj", "Staratelj (ime i prezime)"),
  F("Pravni status", "staratelj_srodstvo", "Odnos staratelja sa korisnikom"),
  F("Pravni status", "staratelj_telefon", "Telefon staratelja"),
  F("Pravni status", "resenje_o_starateljstvu", "Rešenje o starateljstvu (broj, datum, organ)"),
  F("Pravni status", "osoba_od_poverenja", "Osoba od poverenja"),
  F("Porodica", "kontakt_osoba", "Glavni kontakt (ime, srodstvo, telefon)"),
  F("Porodica", "hitni_kontakt", "Hitni kontakt"),
  F("Procena", "datum_procene", "Datum poslednje procene"),
  F("Procena", "anamneza", "Socijalna anamneza"),
  F("Procena", "zdravstveno_stanje", "Zdravstveno stanje"),
  F("Procena", "briga_o_sebi", "Briga o sebi (funkcionalni status)"),
  F("Procena", "psihicko_stanje", "Kognitivno i psihičko stanje"),
  F("Procena", "komunikacija", "Komunikacija"),
  F("Procena", "porodica_i_veze", "Porodica i socijalne veze"),
  F("Procena", "interesovanja", "Interesovanja i navike"),
  F("Procena", "snage", "Snage korisnika"),
  F("Procena", "rizici", "Rizici"),
  F("Procena", "potrebe", "Potrebe"),
  F("Procena", "misljenje_korisnika", "Mišljenje korisnika i porodice"),
  F("Procena", "zakljucak", "Zaključak procene"),
  F("Individualni plan", "datum_plana", "Datum poslednjeg individualnog plana"),
  F("Individualni plan", "rok_pregleda_plana", "Rok za ponovni pregled plana"),
  F("Ustanova", "ustanova", "Naziv ustanove"),
  F("Ustanova", "ustanova_adresa", "Adresa ustanove"),
  F("Ustanova", "ustanova_telefon", "Telefon ustanove"),
  F("Ustanova", "danas", "Današnji datum"),
  F("Ustanova", "socijalni_radnik", "Socijalni radnik (ko pravi dokument)"),
];

/** Tabele: red u Wordu sa {#kontakti} … {/kontakti} ponavlja se za svaki kontakt */
export const MERGE_LISTS: MergeListDef[] = [
  {
    key: "kontakti",
    label: "Porodica i kontakti",
    fields: [F("", "kontakt_ime", "Ime i prezime"), F("", "kontakt_srodstvo", "Srodstvo"), F("", "kontakt_telefon", "Telefon"), F("", "kontakt_email", "E-pošta"), F("", "kontakt_adresa", "Adresa"), F("", "kontakt_napomena", "Napomena")],
  },
  {
    key: "ciljevi",
    label: "Ciljevi poslednjeg individualnog plana",
    fields: [
      F("", "rb", "Redni broj"),
      F("", "oblast", "Oblast"),
      F("", "cilj", "Cilj"),
      F("", "ishod", "Očekivani ishod"),
      F("", "aktivnosti", "Aktivnosti"),
      F("", "odgovorni", "Odgovorno lice"),
      F("", "rok", "Rok"),
    ],
  },
  {
    key: "beleske",
    label: "Službene beleške (socijalni karton)",
    fields: [F("", "beleska_datum", "Datum"), F("", "beleska_naslov", "Naslov"), F("", "beleska", "Beleška")],
  },
];

const LABELS: Record<string, Record<string, string>> = {
  sex: { M: "muški", Ž: "ženski" },
  marital: { single: "neoženjen / neudata", married: "u braku", partnership: "vanbračna zajednica", divorced: "razveden / razvedena", widowed: "udovac / udovica" },
  legal: { full: "nije lišen poslovne sposobnosti", conscious: "nije lišen poslovne sposobnosti", partial: "delimično lišen poslovne sposobnosti", none: "potpuno lišen poslovne sposobnosti", temporary: "pod privremenim starateljstvom" },
  placement: { contract: "ugovor", csr: "rešenje centra za socijalni rad" },
  payer: { resident: "svojom penzijom", family: "porodica", csr: "CSR / opština", mixed: "više platilaca", other: "drugo" },
  pension: { old_age: "starosna", family: "porodična", disability: "invalidska", foreign: "inostrana", none: "bez penzije", tnp: "tuđa nega i pomoć (TNP)", other: "drugo" },
  // Socijalni status (isto polje kao penzija, sa još dve opcije); "drugo" → stari slobodan tekst
  socialStatus: {
    old_age: "penzioner (starosna penzija)",
    family: "penzioner (porodična penzija)",
    disability: "penzioner (invalidska penzija)",
    foreign: "penzioner (inostrana penzija)",
    none: "bez penzije",
    employed: "u radnom odnosu",
    unemployed: "nezaposleno lice",
    tnp: "korisnik tuđe nege i pomoći (TNP)",
  },
  level: { "1": "1. stepen", "2": "2. stepen", "3": "3. stepen", "4": "4. stepen" },
};

/** Bračni status u obliku za pol korisnika ("udovica" umesto "udovac / udovica") */
function maritalLabel(status?: string, sex?: string) {
  const bySex: Record<string, [string, string]> = {
    single: ["neoženjen", "neudata"],
    married: ["oženjen", "udata"],
    divorced: ["razveden", "razvedena"],
    widowed: ["udovac", "udovica"],
  };
  const pair = bySex[status ?? ""];
  if (pair && sex === "M") return pair[0];
  if (pair && sex === "Ž") return pair[1];
  return LABELS.marital![status ?? ""] ?? "";
}

/** Ime iz "Prezime i ime": bez prezimena korisnika, inače bez prve reči (prezimena) */
/** Reč bez velikih slova i kvačica, za poređenje prezimena ("Kapetanović" ≈ "kapetanovic") */
const plain = (w: string) => w.toLocaleLowerCase("sr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "dj");
/** Broj slova koja se razlikuju (Levenštajn), za prezime upisano sa greškom u kucanju */
function distance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Ime iz "Prezime Ime" ili "Ime Prezime": prezime je reč jednaka prezimenu korisnika (i sa greškom od
 * jednog-dva slova), inače jedina reč na -ić; ako se ne može odrediti, prva reč je prezime.
 */
function firstNameOf(full: string | null | undefined, lastName: string) {
  const words = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words.join(" ");
  const last = plain(lastName.trim());
  const rest = (i: number) => words.filter((_, j) => j !== i).join(" ");
  if (last) {
    const exact = words.findIndex((w) => plain(w) === last);
    if (exact >= 0) return rest(exact);
    if (last.length >= 5) {
      const near = words.findIndex((w) => distance(plain(w), last) <= 2);
      if (near >= 0) return rest(near);
    }
  }
  const ic = words.map((w, i) => (/i[cć]$/i.test(w) ? i : -1)).filter((i) => i >= 0);
  if (ic.length === 1) return rest(ic[0]!);
  return words.slice(1).join(" ");
}

/** Ime jednog roditelja: iz imena oca, pa majke; ranije ručno upisano samo dok oni nisu uneti (isto i u aplikaciji) */
export function parentFirstName(p: { fatherName?: string | null; motherName?: string | null; parentName?: string | null }, lastName = "") {
  return firstNameOf(p.fatherName, lastName) || firstNameOf(p.motherName, lastName) || (p.parentName ?? "").trim();
}

/** dd.mm.gggg. (kalendarski dan, nezavisno od zone) */
export const fmtDay = (v: Date | string | null | undefined) => {
  const d = normalizeStoredDay(v ?? null);
  if (!d) return "";
  return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}.`;
};

const ageOf = (birth: Date | null) => {
  if (!birth) return "";
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  if (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return String(age);
};

const join = (...parts: Array<string | null | undefined>) => parts.filter((p) => p && p.trim()).join(", ");

/** "ugovor br. 112/2026 od 14.03.2026." ili "rešenje CSR Beograd br. … od …" */
function placementText(p: { placementBasis?: string; contractNumber?: string; contractDate?: Date | null; csrName?: string; csrDecisionNumber?: string; csrDecisionDate?: Date | null }) {
  const no = (n?: string) => (n ? ` br. ${n}` : "");
  const on = (d?: Date | null) => (d ? ` od ${fmtDay(d)}` : "");
  if (p.placementBasis === "contract") return `Ugovor o smeštaju${no(p.contractNumber)}${on(p.contractDate)}`;
  if (p.placementBasis === "csr") return `Rešenje ${p.csrName || "centra za socijalni rad"}${no(p.csrDecisionNumber)}${on(p.csrDecisionDate)}`;
  return "";
}

/** Svi podaci korisnika za šablone: polja (tekst) i tabele (nizovi redova). Prazno polje je "". */
/** Podaci iz baze za obrasce jednog korisnika (dokumenti i beleške tekućeg boravka) */
async function loadMergeSource(patientId: string) {
  // Posle ponovnog prijema važe samo dokumenti i beleške tekućeg boravka
  const stayPatient = await Patient.findById(patientId).select("admissionDate previousStays").lean();
  const stayFrom = currentStayFrom(stayPatient);
  const inStay = stayFrom ? { date: { $gte: stayFrom } } : {};
  // Poslednji dokument svake vrste iz obrazaca (zaključen ima prednost, pa najnoviji)
  const latest = (type: string) => SocialDocument.findOne({ patient: patientId, type, ...inStay }).sort({ status: -1, date: -1, createdAt: -1 }).lean();
  const [intakeDoc, anamnesisDoc, assessmentDoc, scaleDoc, planDoc, reviewDoc] = await Promise.all(
    ["intake", "anamnesis", "assessment", "support_scale", "plan", "plan_review"].map(latest)
  );
  const [patient, profile, plan, assessment, notes, settings] = await Promise.all([
    Patient.findById(patientId).lean(),
    SocialProfile.findOne({ patient: patientId }).populate<{ assignedStaff: { name: string; lastName: string } | null }>("assignedStaff", "name lastName").lean(),
    SocialDocument.findOne({ patient: patientId, type: { $in: ["plan", "plan_review"] }, status: "final", ...inStay }).sort({ date: -1 }).lean(),
    // Poslednja zaključena procena (ili nacrt, ako zaključene još nema)
    SocialDocument.findOne({ patient: patientId, type: { $in: ["assessment", "reassessment"] }, ...inStay }).sort({ status: -1, date: -1 }).lean(),
    SocialNote.find({ patient: patientId, ...inStay }).sort({ date: 1 }).limit(200).lean(),
    GlobalSetting.findOne().lean(),
  ]);
  if (!patient) return null;
  return { patient, profile, plan, assessment, notes, settings, intakeDoc, anamnesisDoc, assessmentDoc, scaleDoc, planDoc, reviewDoc };
}

export type MergeSource = NonNullable<Awaited<ReturnType<typeof loadMergeSource>>>;

export async function buildMergeData(patientId: string, author?: { name: string; lastName: string } | null) {
  const src = await loadMergeSource(patientId);
  return src ? composeMergeData(src, author) : null;
}

/**
 * Sastavlja polja, liste i oznake za obrasce iz već učitanih podataka. Isto se koristi i za pregled
 * obrasca novog korisnika pre čuvanja (podaci iz unosa, bez dokumenata i beleški).
 */
export function composeMergeData(src: MergeSource, author?: { name: string; lastName: string } | null) {
  const { patient, profile, plan, assessment, notes, settings, intakeDoc, anamnesisDoc, assessmentDoc, scaleDoc, planDoc, reviewDoc } = src;
  const p = profile ?? ({} as Partial<NonNullable<typeof profile>>);
  const birth = normalizeStoredDay(patient.dateOfBirth ?? null);
  const contacts = p.contacts ?? [];
  const primary = contacts.find((c) => c.emergency) ?? contacts[0];
  // Oba broja telefona srodnika, npr. "064 111, 011 222"
  const phones = (c?: { phone?: string | null; phone2?: string | null }) => join(c?.phone, c?.phone2);
  const contactLine = (c?: { name: string; relation?: string; phone?: string; phone2?: string }) => (c ? join(c.name, c.relation, phones(c)) : "");
  const g = p.guardian;
  const sections = (assessment?.sections ?? {}) as Record<string, string>;
  const section = (key: string) => sections[key] ?? "";
  // Dok admin ne sačuva podešavanja ustanove, važe podrazumevani podaci (kao u zaglavlju aplikacije)
  const facility = settings?.facility ?? DEFAULT_FACILITY;

  const fields: Record<string, string> = {
    ime: patient.name,
    prezime: patient.lastName,
    ime_prezime: `${patient.name} ${patient.lastName}`,
    jmbg: p.jmbg ?? "",
    datum_rodjenja: fmtDay(birth),
    datum_i_mesto_rodjenja: join(fmtDay(birth), p.birthPlace),
    godine: ageOf(birth),
    mesto_rodjenja: p.birthPlace ?? "",
    ime_roditelja: parentFirstName(p, patient.lastName),
    pol: LABELS.sex![p.sex ?? ""] ?? "",
    adresa: patient.address ?? "",
    opstina: p.municipality ?? "",
    drzavljanstvo: p.citizenship ?? "",
    bracni_status: maritalLabel(p.maritalStatus, p.sex),
    obrazovanje: p.education ?? "",
    zanimanje: p.occupation ?? "",
    broj_licne_karte: p.idCardNumber ?? "",
    lbo: p.healthInsuranceNumber ?? "",
    izabrani_lekar: p.chosenDoctor ?? "",
    broj_dosijea: p.dossierNumber ?? "",
    datum_prijema: fmtDay(patient.admissionDate),
    smestaj: p.accommodation ?? "",
    osnov_smestaja: LABELS.placement![p.placementBasis ?? ""] ?? "",
    osnov_smestaja_opis: placementText(p),
    broj_ugovora: p.contractNumber ?? "",
    datum_ugovora: fmtDay(p.contractDate),
    csr: p.csrName ?? "",
    voditelj_slucaja: p.caseManager ?? "",
    broj_resenja_csr: p.csrDecisionNumber ?? "",
    datum_resenja_csr: fmtDay(p.csrDecisionDate),
    penzija: LABELS.pension![p.pensionType ?? ""] ?? "",
    // Redovna lična primanja: samo iznos koji je upisao socijalni radnik
    prihodi: p.incomeAmount ?? "",
    // Stari ključ (npr. "family") ili tekst izbora ("svojom penzijom + porodica")
    placa_smestaj: LABELS.payer![p.payer ?? ""] ?? (p.payer ?? ""),
    stepen_podrske: LABELS.level![String(p.supportLevel ?? 0)] ?? "",
    zaduzeni_zaposleni: p.assignedStaff ? `${p.assignedStaff.name} ${p.assignedStaff.lastName}` : "",
    poslovna_sposobnost: LABELS.legal![p.legalCapacity ?? ""] ?? "",
    staratelj: g?.name ?? "",
    staratelj_srodstvo: g?.relation ?? "",
    staratelj_telefon: g?.phone ?? "",
    resenje_o_starateljstvu: g ? join(g.decisionNumber, fmtDay(g.decisionDate), g.authority) : "",
    osoba_od_poverenja: contactLine(p.trustedPerson?.name ? (p.trustedPerson as { name: string }) : undefined),
    kontakt_osoba: contactLine(primary) || patient.contactPerson || "",
    hitni_kontakt: contactLine(contacts.find((c) => c.emergency)),
    datum_procene: fmtDay(assessment?.date),
    anamneza: section("socialHistory"),
    zdravstveno_stanje: section("health"),
    briga_o_sebi: section("selfCare"),
    psihicko_stanje: section("mental"),
    komunikacija: section("communication"),
    porodica_i_veze: section("socialTies"),
    interesovanja: section("interests"),
    snage: section("strengths"),
    rizici: section("risks"),
    potrebe: section("needs"),
    misljenje_korisnika: section("userView"),
    zakljucak: section("conclusion"),
    datum_plana: fmtDay(plan?.date),
    rok_pregleda_plana: fmtDay(plan?.nextReview),
    ustanova: facility?.name ?? "",
    ustanova_adresa: join(facility?.address, facility?.city),
    ustanova_telefon: facility?.phone ?? "",
    danas: fmtDay(new Date()),
    socijalni_radnik: author ? `${author.name} ${author.lastName}` : "",
  };

  // ── Obrasci postupka smeštaja ──
  const a = p.applicant ?? ({} as NonNullable<typeof p.applicant>);
  const self = applicantIsSelf(a.kind);
  const parent = parentFirstName(p, patient.lastName);
  const docSections = (doc: { sections?: unknown } | null | undefined) => (doc?.sections ?? {}) as Record<string, string>;
  const sectionFields = (prefix: string, doc: { sections?: unknown } | null | undefined) =>
    Object.fromEntries(Object.entries(docSections(doc)).map(([k, v]) => [`${prefix}_${k}`, v ?? ""]));
  const scaleScores = currentScale(scaleDoc?.scale as unknown as ScaleScores, scaleDoc?.scaleVersion);
  // Stepen podrške običnim brojem, kao i ostali brojevi u procenama (ne rimskim)
  const level = (n: number) => (n >= 1 && n <= 4 ? String(n) : "");
  const spouse = p.spouse;
  const trustee = p.trustee;
  // Obveznik ugovora: isti kao podnosilac (srodnik/staratelj/drugo lice), drugo lice ili nema ga
  const o = p.obligor;
  const obligor =
    o?.source === "none"
      ? null
      : o?.source === "other"
        ? { name: o.name ?? "", address: o.address ?? "", jmbg: o.jmbg ?? "", lk: o.idCardNumber ?? "", email: o.email ?? "", phone: o.phone ?? "", viber: o.messenger ?? "" }
        : (!self && a.kind) || (a.kind === "self_relative" && a.name)
          ? { name: a.name ?? "", address: a.address ?? "", jmbg: a.jmbg ?? "", lk: a.idCardNumber ?? "", email: a.email ?? "", phone: a.phone ?? "", viber: a.messenger ?? "" }
          : null;
  const contract = p.contract;
  const signerName = self ? `${patient.name} ${patient.lastName}` : a.name ?? "";
  // Mesto odakle dolazi: opština, inače mesto iz adrese (prvi deo pre zareza)
  const arrivalPlace = (p.municipality || (patient.address ?? "").split(",")[0] || "").trim();

  Object.assign(fields, {
    prezime_ime: `${patient.lastName} ${patient.name}`,
    prezime_roditelj_ime: parent ? `${patient.lastName} (${parent}) ${patient.name}` : `${patient.lastName} ${patient.name}`,
    prezime_ime_devojacko: p.maidenName ? `${patient.lastName} ${patient.name}, rođ. ${p.maidenName}` : `${patient.lastName} ${patient.name}`,
    godina_rodjenja: birth ? `${birth.getUTCFullYear()}.` : "",
    prezime_pre_braka: p.maidenName ?? "",
    otac: p.fatherName ?? "",
    majka: join(p.motherName, p.motherMaidenName ? `rođ. ${p.motherMaidenName}` : ""),
    // Neoženjen/neudata, razveden i udovac/udovica nemaju bračnog druga
    bracni_drug: ["single", "divorced", "widowed"].includes(p.maritalStatus ?? "") ? "" : join(spouse?.name, spouse?.maidenName ? `rođ. ${spouse.maidenName}` : "", spouse?.address),
    nacionalnost: p.nationality ?? "",
    veroispovest: p.religion ?? "",
    socijalni_status: LABELS.socialStatus![p.pensionType ?? ""] ?? p.socialStatus ?? "",
    osiguranje_osnov: p.insuranceBasis ?? "",
    imovina: p.property ?? "",
    telefon: p.phone ?? "",
    // Obrazac 4.1: adresa i telefon korisnika u prvom redu, pa srodnici
    korisnik_kontakt: join(`${patient.name} ${patient.lastName}`, patient.address, p.phone),
    email: p.email ?? "",
    viber: p.messenger ?? "",
    dijagnoza: p.diagnosis ?? "",
    mesto_dolaska: arrivalPlace,
    // Padeži za rečenice u obrascima: "moju Milicu Jovanović", "Korisnici Milici Jovanović",
    // "lične stvari korisnika Milice Jovanović", "iz Beograda", "živi u Beogradu, …"
    ime_prezime_gen: declinePerson(patient.name, patient.lastName, p.sex, "gen"),
    ime_prezime_dat: declinePerson(patient.name, patient.lastName, p.sex, "dat"),
    ime_prezime_akuz: declinePerson(patient.name, patient.lastName, p.sex, "acc"),
    mesto_dolaska_gen: arrivalPlace ? declinePlace(arrivalPlace, "gen") : "",
    adresa_lok: patient.address ? addressLocative(patient.address) : "",
    datum_zahteva: fmtDay(p.requestDate),
    datum_otpusta: fmtDay(patient.dischargeDate),
    prestanak_ostalo: p.dischargeReason === 8 ? (p.dischargeOther ?? "") : "",
    podnosilac: signerName,
    // Ugovor ima posebno ime i prezime obveznika: prva reč je ime, ostalo prezime
    podnosilac_ime: signerName.trim().split(/\s+/)[0] ?? "",
    podnosilac_prezime: signerName.trim().split(/\s+/).slice(1).join(" "),
    // Dokumenti koji se potpisuju pri prijemu (ugovor, saglasnosti, izjava 7, opšti podaci): datum ugovora,
    // inače datum prijema — ne današnji, da obrazac odštampan kasnije ima tačan datum
    ugovor_datum: fmtDay(p.contractDate) || fmtDay(patient.admissionDate),
    datum_potpisa: fmtDay(p.contractDate) || fmtDay(patient.admissionDate),
    podnosilac_srodstvo: self ? "" : a.relation ?? "",
    podnosilac_adresa: self ? patient.address ?? "" : a.address ?? "",
    podnosilac_jmbg: self ? p.jmbg ?? "" : a.jmbg ?? "",
    podnosilac_lk: self ? p.idCardNumber ?? "" : a.idCardNumber ?? "",
    podnosilac_email: self ? p.email ?? "" : a.email ?? "",
    podnosilac_telefon: self ? p.phone ?? "" : a.phone ?? "",
    podnosilac_viber: self ? p.messenger ?? "" : a.messenger ?? "",
    obveznik: obligor?.name ?? "",
    obveznik_ime: (obligor?.name ?? "").trim().split(/\s+/)[0] ?? "",
    obveznik_prezime: (obligor?.name ?? "").trim().split(/\s+/).slice(1).join(" "),
    obveznik_adresa: obligor?.address ?? "",
    obveznik_jmbg: obligor?.jmbg ?? "",
    obveznik_lk: obligor?.lk ?? "",
    obveznik_email: obligor?.email ?? "",
    obveznik_telefon: obligor?.phone ?? "",
    obveznik_viber: obligor?.viber ?? "",
    // Jedno pitanje: "Ko plaća smeštaj" (stari slobodan tekst samo ako izbor nije unet)
    placa_smestaj_tekst: (LABELS.payer![p.payer ?? ""] ?? (p.payer ?? "")) || (p.payerNote ?? ""),
    poslovna_sposobnost_tekst: join(LABELS.legal![p.legalCapacity ?? ""], g?.authority, g?.decisionNumber ? `br. ${g.decisionNumber}` : "", fmtDay(g?.decisionDate)),
    // Obrazac 4, III.6: "Prezime, ime i adresa staraoca"
    staratelj_tekst: join(g?.name, g?.address, g?.phone),
    poverenik: trustee?.name ?? "",
    poverenik_adresa: trustee?.address ?? "",
    poverenik_lk: trustee?.idCardNumber ?? "",
    poverenik_telefon: trustee?.phone ?? "",
    cena_eur: contract?.priceEUR != null ? String(contract.priceEUR).replace(".", ",") : "",
    racun_korisnika: contract?.bankAccount ?? "",
    stepen: level(p.supportLevel ?? 0),
    // Stručni dokumenti (obrasci 2, 4, 10–13): datumi i delovi teksta poslednjeg dokumenta
    pp_datum: fmtDay(intakeDoc?.date),
    // Obrazac 4: datum lista iz kartona, inače raniji dokument, inače datum prijema
    an_datum: fmtDay(p.socialHealth?.date) || fmtDay(anamnesisDoc?.date) || fmtDay(patient.admissionDate),
    pr_datum: fmtDay(assessmentDoc?.date),
    sk_datum: fmtDay(scaleDoc?.date),
    sk_ponovna: fmtDay(scaleDoc?.nextReview),
    ip_datum: fmtDay(planDoc?.date),
    ip_evaluacija: fmtDay(planDoc?.nextReview),
    pg_datum: fmtDay(reviewDoc?.date),
    ...sectionFields("pp", intakeDoc),
    // Obrazac 4 (II–V): karton (socijalno-zdravstveni podaci); raniji list kao dokument samo dopunjuje prazno
    ...sectionFields("an", anamnesisDoc),
    ...Object.fromEntries(
      Object.entries(p.socialHealth ?? {})
        .filter(([k, v]) => k !== "date" && typeof v === "string" && v.trim())
        .map(([k, v]) => [`an_${k}`, String(v)])
    ),
    ...sectionFields("pr", assessmentDoc),
    ...sectionFields("sk", scaleDoc),
    ...sectionFields("ip", planDoc),
    ...sectionFields("pg", reviewDoc),
    ...scaleFields(scaleScores, level),
    ...genderWords("k", p.sex),
    ...genderWords("p", self ? p.sex : a.sex),
  });

  // Oznake za izbor u obrascu (soba, kategorija, osnov prestanka) — {#soba_1}…{/soba_1}
  const flags: Record<string, boolean> = {
    podnosilac_korisnik: self,
    podnosilac_srodnik: !self && !!a.kind,
    // Ugovor: kolona "Obveznik ugovora" i potpis "2.Srodnik" se popunjavaju samo kad obveznik postoji
    obveznik_postoji: !!obligor,
  };
  for (const [i, room] of ["single", "double", "any"].entries()) flags[`soba_${i + 1}`] = contract?.roomType === room;
  for (let i = 1; i <= 10; i++) flags[`kat_${i}`] = (contract?.categories ?? []).includes(i);
  for (let i = 1; i <= 8; i++) flags[`prestanak_${i}`] = p.dischargeReason === i;

  const lists = {
    kontakti: contacts.map((c) => ({
      kontakt_red: join(c.name, c.relation, c.address, phones(c), c.email),
      kontakt_ime: c.name,
      kontakt_srodstvo: c.relation ?? "",
      kontakt_telefon: phones(c),
      kontakt_email: c.email ?? "",
      kontakt_adresa: c.address ?? "",
      kontakt_napomena: c.note ?? "",
    })),
    ciljevi: (plan?.goals ?? []).map((goal, i) => ({
      rb: String(i + 1),
      oblast: goal.area ?? "",
      cilj: goal.goal,
      ishod: goal.outcome ?? "",
      aktivnosti: goal.activities ?? "",
      odgovorni: goal.responsible ?? "",
      rok: fmtDay(goal.due),
    })),
    // Beleška je trenutak (ne kalendarski dan): datum po vremenskoj zoni doma
    beleske: notes.map((n) => ({
      beleska_datum: fmtDay(calendarDayInZone(new Date(n.date))),
      beleska_naslov: n.title ?? "",
      beleska: n.text,
      // List praćenja: naslov i tekst u jednoj ćeliji
      beleska_tekst: n.title ? `${n.title}: ${n.text}` : n.text,
    })),
  };

  return { fields, lists, flags };
}
