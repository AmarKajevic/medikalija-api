// Elementi unutar ugrađenih delova specifikacije (zaglavlje: logo, naziv, adresa...; tabele:
// kolone i redovi; potpisi...). Svaki element ima redosled, prikaz, tekst sa poljima za zamenu
// i izgled. Isti katalog postoji na frontendu (entities/spec-template/parts.ts) — menjati oba.

export type PartGroup = "line" | "column" | "row" | "signature";
export type PartSize = "small" | "normal" | "large";
export type PartColor = "default" | "accent" | "muted";

export interface SpecPart {
  key: string;
  enabled: boolean;
  /** Tekst elementa; podržava polja za zamenu. Red se ne štampa ako je neko polje u njemu prazno. */
  text: string;
  size: PartSize;
  bold: boolean;
  italic: boolean;
  color: PartColor;
  /** U istom redu sa prethodnim elementom (spojeno sa " · ") */
  inline: boolean;
}

export interface PartDef {
  key: string;
  group: PartGroup;
  label: string;
  text: string;
  enabled?: boolean;
  size?: PartSize;
  bold?: boolean;
  italic?: boolean;
  color?: PartColor;
  inline?: boolean;
  /** Bez teksta (logo, QR kod): samo veličina i mesto */
  noText?: boolean;
  /** Ne može se isključiti */
  required?: boolean;
  /** Prazan tekst = automatski (npr. naziv vanstandardnog smeštaja) */
  autoWhenEmpty?: boolean;
}

export const CUSTOM_PART = /^line-[a-z0-9]{1,24}$/;
export const MAX_CUSTOM_PARTS = 10;

const moneyColumns: PartDef[] = [
  { key: "label", group: "column", label: "Kolona naziva", text: "", required: true },
  { key: "rsd", group: "column", label: "Kolona RSD", text: "RSD" },
  { key: "or", group: "column", label: "Reč između valuta", text: "ili" },
  { key: "eur", group: "column", label: "Kolona EUR", text: "EUR" },
];

export const PART_CATALOG: Record<string, { defs: PartDef[]; custom?: PartGroup; customLabel?: string }> = {
  header: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [
      { key: "logo", group: "line", label: "Logo", text: "", noText: true },
      { key: "name", group: "line", label: "Naziv ustanove", text: "{ustanova}", size: "large", bold: true },
      { key: "subtitle", group: "line", label: "Podnaslov", text: "{podnaslov}", size: "small", color: "muted" },
      { key: "address", group: "line", label: "Adresa", text: "{adresa}", size: "small", color: "muted" },
      { key: "city", group: "line", label: "Mesto", text: "{mesto}", size: "small", color: "muted", inline: true },
      { key: "pib", group: "line", label: "PIB", text: "PIB {pib}", size: "small", color: "muted", inline: true },
      { key: "mb", group: "line", label: "Matični broj", text: "MB {mb}", size: "small", color: "muted", inline: true },
      { key: "phone", group: "line", label: "Telefon", text: "Tel. {telefon}", size: "small", color: "muted", inline: true },
      { key: "email", group: "line", label: "E-mail", text: "{email}", size: "small", color: "muted", inline: true },
      { key: "web", group: "line", label: "Sajt", text: "{web}", size: "small", color: "muted", inline: true },
      { key: "account", group: "line", label: "Tekući račun", text: "Tekući račun: {racun}", size: "small", color: "muted", enabled: false },
    ],
  },
  docInfo: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [
      { key: "period", group: "line", label: "Period", text: "Period: {period}", size: "small" },
      { key: "date", group: "line", label: "Datum izdavanja", text: "Datum izdavanja: {datum}", size: "small" },
      { key: "total", group: "line", label: "Iznos za uplatu", text: "Za uplatu: {ukupnoRSD} / {ukupnoEUR}", size: "small", bold: true },
      { key: "patient", group: "line", label: "Korisnik", text: "Korisnik: {korisnik}", size: "small", enabled: false },
    ],
  },
  patient: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [
      { key: "name", group: "line", label: "Ime i prezime", text: "{korisnik}", size: "large", bold: true },
      { key: "period", group: "line", label: "Period", text: "Period: {period}", size: "small", color: "muted", enabled: false },
      { key: "next", group: "line", label: "Sledeći period", text: "Sledeći period: {sledeciPeriod}", size: "small", color: "muted", enabled: false },
    ],
  },
  lodging: {
    defs: [
      ...moneyColumns,
      { key: "debt", group: "row", label: "Dug", text: "Dug iz prethodnog perioda" },
      { key: "lodging", group: "row", label: "Smeštaj", text: "Smeštaj za period {sledeciPeriod}" },
      { key: "early", group: "row", label: "Vanstandardni smeštaj", text: "", autoWhenEmpty: true },
      { key: "sum", group: "row", label: "Zbir", text: "UKUPNO", bold: true },
    ],
  },
  physio: {
    defs: [
      { key: "name", group: "column", label: "Kolona naziva", text: "NAZIV", required: true },
      { key: "qty", group: "column", label: "Kolona količine", text: "KOLIČINA" },
      { key: "price", group: "column", label: "Kolona iznosa", text: "RSD", required: true },
      { key: "total", group: "row", label: "Red ukupno", text: "Ukupno", bold: true },
    ],
  },
  items: {
    defs: [
      { key: "name", group: "column", label: "Kolona naziva", text: "NAZIV", required: true },
      { key: "qty", group: "column", label: "Kolona količine", text: "KOLIČINA" },
      { key: "price", group: "column", label: "Kolona iznosa", text: "RSD", required: true },
      { key: "total", group: "row", label: "Red ukupno", text: "Ukupno", bold: true },
    ],
  },
  totals: {
    defs: [
      ...moneyColumns,
      { key: "lodging", group: "row", label: "Smeštaj", text: "Smeštaj" },
      { key: "early", group: "row", label: "Vanstandardni smeštaj", text: "", autoWhenEmpty: true },
      { key: "physio", group: "row", label: "Fizikalna terapija", text: "Vanredna fizikalna terapija" },
      { key: "costs", group: "row", label: "Specifikacija troškova", text: "Specifikacija troškova" },
      { key: "debt", group: "row", label: "Dug", text: "Dug iz prethodnog perioda" },
      { key: "grand", group: "row", label: "Ukupno za uplatu", text: "Račun za naplatu (ukupno)", bold: true, required: true },
    ],
  },
  note: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [{ key: "text", group: "line", label: "Napomena iz specifikacije", text: "{napomena}", size: "small", required: true }],
  },
  payment: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [
      { key: "account", group: "line", label: "Tekući račun", text: "Tekući račun: {racun} · {ustanova}", size: "small" },
      { key: "instructions", group: "line", label: "Uputstvo za uplatu", text: "", size: "small" },
      { key: "legal", group: "line", label: "Pravna napomena", text: "", size: "small", italic: true, color: "muted" },
    ],
  },
  qr: {
    custom: "line",
    customLabel: "Red teksta",
    defs: [
      { key: "code", group: "line", label: "QR kod za pregled", text: "", noText: true },
      { key: "caption", group: "line", label: "Tekst uz kod", text: "", size: "small" },
      { key: "url", group: "line", label: "Adresa linka", text: "{link}", size: "small", color: "muted" },
      { key: "pay", group: "line", label: "QR kod za plaćanje", text: "", noText: true },
      { key: "payCaption", group: "line", label: "Tekst uz kod za plaćanje", text: "Platite skeniranjem u aplikaciji svoje banke.", size: "small" },
    ],
  },
  signatures: {
    custom: "signature",
    customLabel: "Potpis",
    defs: [
      { key: "left", group: "signature", label: "Potpis 1", text: "Sastavio" },
      { key: "right", group: "signature", label: "Potpis 2", text: "Odgovorno lice" },
    ],
  },
};

export const GROUP_LABEL: Record<PartGroup, string> = { line: "Elementi (redom odozgo)", column: "Kolone (redom sleva)", row: "Redovi tabele", signature: "Potpisi (redom sleva)" };

const fromDef = (d: PartDef, text = d.text): SpecPart => ({
  key: d.key,
  enabled: d.enabled !== false,
  text,
  size: d.size ?? "normal",
  bold: !!d.bold,
  italic: !!d.italic,
  color: d.color ?? "default",
  inline: !!d.inline,
});

/** Tekstovi iz starih šablona (uputstvo za uplatu, potpisi, tekst uz QR) kao početni tekst elemenata */
export interface LegacyTexts {
  paymentInstructions?: string;
  legalNote?: string;
  signatureLeft?: string;
  signatureRight?: string;
  responsiblePerson?: string;
  qrCaption?: string;
}

export function defaultParts(section: string, legacy: LegacyTexts = {}): SpecPart[] {
  const cat = PART_CATALOG[section];
  if (!cat) return [];
  const seed: Record<string, string | undefined> = {
    "payment.instructions": legacy.paymentInstructions,
    "payment.legal": legacy.legalNote,
    "qr.caption": legacy.qrCaption,
    "signatures.left": legacy.signatureLeft,
    "signatures.right": legacy.signatureRight !== undefined || legacy.responsiblePerson ? [legacy.signatureRight ?? "Odgovorno lice", legacy.responsiblePerson].filter(Boolean).join("\n") : undefined,
  };
  return cat.defs.map((d) => fromDef(d, seed[`${section}.${d.key}`] ?? d.text));
}

export const partDef = (section: string, key: string): PartDef | undefined => PART_CATALOG[section]?.defs.find((d) => d.key === key);

export function newCustomPart(section: string): SpecPart {
  const group = PART_CATALOG[section]?.custom ?? "line";
  const id = Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, "") || "x";
  return { key: `line-${id}`, enabled: true, text: group === "signature" ? "Potpis" : "", size: group === "line" ? "small" : "normal", bold: false, italic: false, color: "default", inline: false };
}

export const partGroupOf = (section: string, key: string): PartGroup => partDef(section, key)?.group ?? PART_CATALOG[section]?.custom ?? "line";
export const partLabel = (section: string, p: SpecPart) => partDef(section, p.key)?.label ?? (PART_CATALOG[section]?.customLabel ?? "Red teksta");

const SIZES: PartSize[] = ["small", "normal", "large"];
const COLORS: PartColor[] = ["default", "accent", "muted"];
const PART_TEXT_MAX = 500;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Elementi dela: poznati ključevi i dodatni redovi u poslatom redosledu, bez duplikata;
 * nedostajući elementi kataloga idu na kraj sa podrazumevanim vrednostima.
 * `fail` baca grešku u strogom režimu (čuvanje), inače se neispravno preskače.
 */
export function normalizeParts(section: string, input: unknown, legacy: LegacyTexts, fail: (msg: string) => void): SpecPart[] {
  const cat = PART_CATALOG[section];
  if (!cat) return [];
  const defaults = defaultParts(section, legacy);
  if (input === undefined || input === null) return defaults;
  if (!Array.isArray(input)) {
    fail("Elementi dela moraju biti lista.");
    return defaults;
  }
  const out: SpecPart[] = [];
  const seen = new Set<string>();
  let custom = 0;
  for (const p of input) {
    if (!isObj(p) || typeof p.key !== "string" || seen.has(p.key)) {
      fail("Nepoznat ili ponovljen element dela.");
      continue;
    }
    const def = partDef(section, p.key);
    const isCustom = !def && !!cat.custom && CUSTOM_PART.test(p.key);
    if (!def && !isCustom) {
      fail("Nepoznat element dela.");
      continue;
    }
    if (isCustom && ++custom > MAX_CUSTOM_PARTS) {
      fail(`Najviše ${MAX_CUSTOM_PARTS} dodatnih elemenata u jednom delu.`);
      continue;
    }
    seen.add(p.key);
    const base = defaults.find((d) => d.key === p.key) ?? { key: p.key, enabled: true, text: "", size: "normal" as PartSize, bold: false, italic: false, color: "default" as PartColor, inline: false };
    let text = base.text;
    if (p.text !== undefined) {
      if (typeof p.text !== "string") fail("Tekst elementa mora biti tekst.");
      else if (p.text.length > PART_TEXT_MAX) fail(`Tekst elementa je predugačak (najviše ${PART_TEXT_MAX} znakova).`);
      else text = p.text.trim();
    }
    let size = base.size;
    if (p.size !== undefined) {
      if (SIZES.includes(p.size as PartSize)) size = p.size as PartSize;
      else fail("Neispravna veličina elementa.");
    }
    let color = base.color;
    if (p.color !== undefined) {
      if (COLORS.includes(p.color as PartColor)) color = p.color as PartColor;
      else fail("Neispravna boja elementa.");
    }
    out.push({
      key: p.key,
      enabled: def?.required ? true : p.enabled !== false,
      text: def?.noText ? "" : text,
      size,
      bold: p.bold === undefined ? base.bold : p.bold === true,
      italic: p.italic === undefined ? base.italic : p.italic === true,
      color,
      inline: p.inline === undefined ? base.inline : p.inline === true,
    });
  }
  for (const d of defaults) if (!seen.has(d.key)) out.push(d);
  return out;
}
