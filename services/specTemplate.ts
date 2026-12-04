// Šablon PDF specifikacije koji uređuje administrator (Podešavanja → Specifikacija):
// raspored delova (redosled, širina — delovi se slažu jedan pored drugog dok ima mesta u redu),
// dodatna polja (tekst, prazan prostor, linija), naslovi, tekstovi za račun, boja i stil.
// Ista struktura postoji i na frontendu (entities/specTemplate); server je izvor istine i
// uvek vraća potpun šablon (nedostajuće vrednosti dopunjene podrazumevanim).

import { defaultParts, normalizeParts, type SpecPart } from "./specTemplateParts.js";

export const SECTION_KEYS = ["header", "qr", "docInfo", "patient", "lodging", "physio", "items", "totals", "note", "payment", "signatures"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
/** Dodatno polje: "custom-" + kratak id */
export type CustomKey = `custom-${string}`;

export const WIDTHS = ["full", "twoThirds", "half", "third"] as const;
export type SectionWidth = (typeof WIDTHS)[number];
export const ALIGNS = ["left", "center", "right"] as const;
export type SectionAlign = (typeof ALIGNS)[number];
export const CUSTOM_KINDS = ["text", "space", "line"] as const;
export type CustomKind = (typeof CUSTOM_KINDS)[number];

export interface SpecSection {
  key: SectionKey | CustomKey;
  enabled: boolean;
  /** Naslov dela u PDF-u; prazno = bez naslova. Podržava {period}, {sledeciPeriod}, {korisnik}... */
  title: string;
  width: SectionWidth;
  align: SectionAlign;
  /** Elementi ugrađenog dela (logo, naziv, kolone, redovi...) redom; vidi specTemplateParts.ts */
  parts?: SpecPart[];
  /** Samo dodatna polja */
  kind?: CustomKind;
  text?: string;
  boxed?: boolean;
}

export interface SpecStyle {
  /** Zaglavlje ustanove: linija ispod, traka u boji ili bez ukrasa */
  header: "line" | "band" | "plain";
  /** Tabele: sve linije, samo vodoravne ili naizmenično senčeni redovi */
  table: "grid" | "lines" | "striped";
  /** Red "ukupno za uplatu": običan ili istaknut bojom */
  total: "plain" | "highlight";
  /** Naslovi delova: obični, velikim slovima ili podvučeni */
  titles: "plain" | "caps" | "underline";
}

export interface SpecTemplate {
  sections: SpecSection[];
  /** Boja naglaska (naslovi, zaglavlja tabela, linija ispod zaglavlja) */
  accentColor: string;
  /** Osnovna veličina slova u PDF-u (pt) */
  fontSize: number;
  style: SpecStyle;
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
  docInfo: "SPECIFIKACIJA TROŠKOVA",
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

const DEFAULT_ALIGN: Partial<Record<SectionKey, SectionAlign>> = { patient: "center", docInfo: "right", qr: "right" };
// Podrazumevano: zaglavlje levo, QR kod u gornjem desnom uglu
const DEFAULT_WIDTH: Partial<Record<SectionKey, SectionWidth>> = { header: "twoThirds", qr: "third" };
const DISABLED_BY_DEFAULT: SectionKey[] = ["signatures", "docInfo"];

export const DEFAULT_STYLE: SpecStyle = { header: "line", table: "grid", total: "plain", titles: "plain" };

const builtIn = (key: SectionKey, enabled: boolean, legacy: Partial<SpecTemplate["texts"]> = DEFAULT_TEXTS): SpecSection => ({
  key,
  enabled,
  title: DEFAULT_SECTION_TITLES[key],
  width: DEFAULT_WIDTH[key] ?? "full",
  align: DEFAULT_ALIGN[key] ?? "left",
  parts: defaultParts(key, legacy),
});

const DEFAULT_TEXTS: SpecTemplate["texts"] = {
  paymentInstructions: "Molimo da uplatu izvršite u roku od 8 dana od prijema specifikacije. U svrsi uplate navedite ime i prezime korisnika i period.",
  legalNote: "",
  footer: "",
  signatureLeft: "Sastavio",
  signatureRight: "Odgovorno lice",
  responsiblePerson: "",
  qrCaption: "Skenirajte kod telefonom da vidite specifikaciju na mreži.",
};

export const DEFAULT_SPEC_TEMPLATE: SpecTemplate = {
  sections: SECTION_KEYS.map((key) => builtIn(key, !DISABLED_BY_DEFAULT.includes(key))),
  accentColor: "#2c712e",
  fontSize: 11,
  style: DEFAULT_STYLE,
  groupItems: false,
  texts: DEFAULT_TEXTS,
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

export const MAX_CUSTOM = 12;
const CUSTOM_TEXT_MAX = 1000;
const CUSTOM_KEY = /^custom-[a-z0-9]{1,24}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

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
  // Stari šabloni: poravnanje zaglavlja je bilo posebno polje
  const legacyHeaderAlign: SectionAlign | undefined = src.headerAlign === "center" ? "center" : undefined;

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

  // Delovi: poznati ključevi i dodatna polja u poslatom redosledu, bez duplikata;
  // nedostajući ugrađeni delovi idu na kraj (isključeni)
  const sections: SpecSection[] = [];
  const seen = new Set<string>();
  let customCount = 0;
  if (src.sections !== undefined && !Array.isArray(src.sections)) fail("Delovi šablona moraju biti lista.");
  for (const s of Array.isArray(src.sections) ? src.sections : []) {
    if (!isObj(s) || typeof s.key !== "string" || seen.has(s.key)) {
      fail("Nepoznat ili ponovljen deo šablona.");
      continue;
    }
    const isCustom = CUSTOM_KEY.test(s.key);
    if (!isCustom && !oneOf(SECTION_KEYS, s.key)) {
      fail("Nepoznat ili ponovljen deo šablona.");
      continue;
    }
    if (isCustom && ++customCount > MAX_CUSTOM) {
      fail(`Najviše ${MAX_CUSTOM} dodatnih polja.`);
      continue;
    }
    seen.add(s.key);
    const fallbackTitle = isCustom ? "" : DEFAULT_SECTION_TITLES[s.key as SectionKey];
    let title = typeof s.title === "string" ? s.title.trim() : fallbackTitle;
    if (title.length > 120) {
      fail("Naslov dela je predugačak (najviše 120 znakova).");
      title = title.slice(0, 120);
    }
    let width: SectionWidth = "full";
    if (s.width !== undefined) {
      if (oneOf(WIDTHS, s.width)) width = s.width;
      else fail("Neispravna širina dela.");
    }
    const defaultAlign = s.key === "header" && legacyHeaderAlign ? legacyHeaderAlign : (DEFAULT_ALIGN[s.key as SectionKey] ?? "left");
    let align: SectionAlign = defaultAlign;
    if (s.align !== undefined) {
      if (oneOf(ALIGNS, s.align)) align = s.align;
      else fail("Neispravno poravnanje dela.");
    }
    const section: SpecSection = { key: s.key as SpecSection["key"], enabled: s.enabled !== false, title, width, align };
    if (!isCustom) section.parts = normalizeParts(s.key, s.parts, texts, fail);
    if (isCustom) {
      let kind: CustomKind = "text";
      if (s.kind !== undefined) {
        if (oneOf(CUSTOM_KINDS, s.kind)) kind = s.kind;
        else fail("Nepoznata vrsta dodatnog polja.");
      }
      let text = typeof s.text === "string" ? s.text.trim() : "";
      if (s.text !== undefined && typeof s.text !== "string") fail("Tekst dodatnog polja mora biti tekst.");
      if (text.length > CUSTOM_TEXT_MAX) {
        fail(`Tekst dodatnog polja je predugačak (najviše ${CUSTOM_TEXT_MAX} znakova).`);
        text = text.slice(0, CUSTOM_TEXT_MAX);
      }
      Object.assign(section, { kind, text, boxed: s.boxed === true });
    }
    sections.push(section);
  }
  const missing = SECTION_KEYS.filter((k) => !seen.has(k));
  // Prazan / nepostojeći šablon: podrazumevani raspored
  if (sections.length === 0) {
    sections.push(...SECTION_KEYS.map((key) => ({ ...builtIn(key, !DISABLED_BY_DEFAULT.includes(key), texts), ...(key === "header" && legacyHeaderAlign ? { align: legacyHeaderAlign } : {}) })));
  } else sections.push(...missing.map((key) => builtIn(key, false, texts)));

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

  const style: SpecStyle = { ...DEFAULT_STYLE };
  if (src.style !== undefined && !isObj(src.style)) fail("Stil šablona nije ispravan.");
  const srcStyle = isObj(src.style) ? src.style : {};
  const STYLE_OPTIONS: { [K in keyof SpecStyle]: readonly SpecStyle[K][] } = {
    header: ["line", "band", "plain"],
    table: ["grid", "lines", "striped"],
    total: ["plain", "highlight"],
    titles: ["plain", "caps", "underline"],
  };
  for (const key of Object.keys(STYLE_OPTIONS) as (keyof SpecStyle)[]) {
    const v = srcStyle[key];
    if (v === undefined) continue;
    if (oneOf(STYLE_OPTIONS[key] as readonly string[], v)) (style as unknown as Record<string, string>)[key] = v;
    else fail("Neispravan stil šablona.");
  }

  let shareDays = d.shareDays;
  if (src.shareDays !== undefined) {
    const n = Number(src.shareDays);
    if (Number.isInteger(n) && n >= 1 && n <= 365) shareDays = n;
    else fail("Trajanje linka mora biti od 1 do 365 dana.");
  }

  return { sections, accentColor, fontSize, style, groupItems: src.groupItems === undefined ? d.groupItems : src.groupItems === true, texts, shareDays };
}
