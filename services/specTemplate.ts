// Šablon PDF specifikacije koji uređuje administrator (Podešavanja → Specifikacija):
// redosled i uključenost delova, naslovi, tekstovi za račun, boja naglaska i veličina slova.
// Ista struktura postoji i na frontendu (entities/specTemplate); server je izvor istine i
// uvek vraća potpun šablon (nedostajuće vrednosti dopunjene podrazumevanim).

export const SECTION_KEYS = ["header", "patient", "lodging", "physio", "items", "totals", "note", "payment", "qr", "signatures"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export interface SpecSection {
  key: SectionKey;
  enabled: boolean;
  /** Naslov dela u PDF-u; prazno = bez naslova. Podržava {period}, {sledeciPeriod}, {korisnik} */
  title: string;
}

export interface SpecTemplate {
  sections: SpecSection[];
  /** Boja naglaska (naslovi, zaglavlja tabela, linija ispod zaglavlja) */
  accentColor: string;
  /** Osnovna veličina slova u PDF-u (pt) */
  fontSize: number;
  headerAlign: "left" | "center";
  /** Stavke specifikacije razvrstane po grupama (lekovi, potrošni materijal, usluge...) */
  groupItems: boolean;
  texts: {
    paymentInstructions: string;
    legalNote: string;
    /** Podnožje svake strane; prazno = "Uplata na račun: …" iz podataka ustanove */
    footer: string;
    signatureLeft: string;
    signatureRight: string;
    responsiblePerson: string;
    qrCaption: string;
  };
  /** Koliko dana važi link za pregled na mreži (QR kod i mejl) */
  shareDays: number;
}

export const DEFAULT_SECTION_TITLES: Record<SectionKey, string> = {
  header: "",
  patient: "",
  lodging: "",
  physio: "Vanredna fizikalna terapija za period: {period}",
  items: "Specifikacija troškova za period: {period}",
  totals: "Konačan obračun",
  note: "Napomena:",
  payment: "Podaci za uplatu",
  qr: "Pregled na mreži",
  signatures: "",
};

const DISABLED_BY_DEFAULT: SectionKey[] = ["signatures"];

export const DEFAULT_SPEC_TEMPLATE: SpecTemplate = {
  sections: SECTION_KEYS.map((key) => ({ key, enabled: !DISABLED_BY_DEFAULT.includes(key), title: DEFAULT_SECTION_TITLES[key] })),
  accentColor: "#2c712e",
  fontSize: 11,
  headerAlign: "left",
  groupItems: false,
  texts: {
    paymentInstructions: "Molimo da uplatu izvršite u roku od 8 dana od prijema specifikacije. U svrsi uplate navedite ime i prezime korisnika i period.",
    legalNote: "",
    footer: "",
    signatureLeft: "Sastavio",
    signatureRight: "Odgovorno lice",
    responsiblePerson: "",
    qrCaption: "Skenirajte kod telefonom da vidite specifikaciju na mreži.",
  },
  shareDays: 60,
};

const TEXT_LIMITS: Record<keyof SpecTemplate["texts"], number> = {
  paymentInstructions: 600,
  legalNote: 400,
  footer: 200,
  signatureLeft: 60,
  signatureRight: 60,
  responsiblePerson: 120,
  qrCaption: 160,
};

const COLOR = /^#[0-9a-fA-F]{6}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export class TemplateError extends Error {}

/**
 * Spaja sačuvan (ili poslat) šablon sa podrazumevanim. `strict` = poruka o grešci za neispravnu
 * vrednost (čuvanje); bez njega se neispravno tiho zamenjuje podrazumevanim (čitanje iz baze).
 */
export function normalizeTemplate(input: unknown, strict = false): SpecTemplate {
  const fail = (msg: string) => {
    if (strict) throw new TemplateError(msg);
  };
  const src = isObj(input) ? input : {};
  const d = DEFAULT_SPEC_TEMPLATE;

  // Delovi: poznati ključevi u poslatom redosledu, bez duplikata; nedostajući na kraj (isključeni)
  const sections: SpecSection[] = [];
  const seen = new Set<string>();
  if (src.sections !== undefined && !Array.isArray(src.sections)) fail("Delovi šablona moraju biti lista.");
  for (const s of Array.isArray(src.sections) ? src.sections : []) {
    if (!isObj(s) || typeof s.key !== "string" || !(SECTION_KEYS as readonly string[]).includes(s.key) || seen.has(s.key)) {
      fail("Nepoznat ili ponovljen deo šablona.");
      continue;
    }
    seen.add(s.key);
    let title = typeof s.title === "string" ? s.title.trim() : DEFAULT_SECTION_TITLES[s.key as SectionKey];
    if (title.length > 120) {
      fail("Naslov dela je predugačak (najviše 120 znakova).");
      title = title.slice(0, 120);
    }
    sections.push({ key: s.key as SectionKey, enabled: s.enabled !== false, title });
  }
  const missing = SECTION_KEYS.filter((k) => !seen.has(k));
  // Prazan / nepostojeći šablon: podrazumevani raspored
  if (sections.length === 0) sections.push(...d.sections.map((s) => ({ ...s })));
  else sections.push(...missing.map((key) => ({ key, enabled: false, title: DEFAULT_SECTION_TITLES[key] })));

  let accentColor = d.accentColor;
  if (src.accentColor !== undefined) {
    if (typeof src.accentColor === "string" && COLOR.test(src.accentColor)) accentColor = src.accentColor.toLowerCase();
    else fail("Boja mora biti u obliku #RRGGBB.");
  }

  let fontSize = d.fontSize;
  if (src.fontSize !== undefined) {
    const n = Number(src.fontSize);
    if (Number.isInteger(n) && n >= 8 && n <= 14) fontSize = n;
    else fail("Veličina slova mora biti između 8 i 14.");
  }

  let headerAlign = d.headerAlign;
  if (src.headerAlign !== undefined) {
    if (src.headerAlign === "left" || src.headerAlign === "center") headerAlign = src.headerAlign;
    else fail("Neispravno poravnanje zaglavlja.");
  }

  let shareDays = d.shareDays;
  if (src.shareDays !== undefined) {
    const n = Number(src.shareDays);
    if (Number.isInteger(n) && n >= 1 && n <= 365) shareDays = n;
    else fail("Trajanje linka mora biti od 1 do 365 dana.");
  }

  const texts = { ...d.texts };
  if (src.texts !== undefined && !isObj(src.texts)) fail("Tekstovi šablona nisu ispravni.");
  const srcTexts = isObj(src.texts) ? src.texts : {};
  for (const key of Object.keys(TEXT_LIMITS) as (keyof SpecTemplate["texts"])[]) {
    const v = srcTexts[key];
    if (v === undefined) continue;
    if (typeof v !== "string") {
      fail("Tekstovi šablona moraju biti tekst.");
      continue;
    }
    const t = v.trim();
    if (t.length > TEXT_LIMITS[key]) {
      fail(`Tekst je predugačak (najviše ${TEXT_LIMITS[key]} znakova).`);
      continue;
    }
    texts[key] = t;
  }

  return { sections, accentColor, fontSize, headerAlign, groupItems: src.groupItems === undefined ? d.groupItems : src.groupItems === true, texts, shareDays };
}
