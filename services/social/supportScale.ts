// Skala za procenu intenziteta podrške (obrazac 11, čl. 14–15 Pravilnika o minimalnim standardima).
// 25 indikatora u 4 oblasti ("Radno angažovanje / obrazovanje" je izbačeno na zahtev doma); svaki se ocenjuje za "trenutno stanje (TS)" i "očekivani ishod (OI)".
// Ocena (kao u metodologiji): 1 = najmanje samostalan (ne može sam), 4 = potpuno samostalan.
// Stepen podrške po oblasti se čita iz zbira ocena (tabela 8.7), a dominantni stepen je NAJNIŽI
// stepen među četiri oblasti (I = najviše podrške, IV = samostalno uz podsećanje).
// Isto i u aplikaciji (features/social/dossier.ts) — menja se na oba mesta.

export const SCALE_MIN = 1;
export const SCALE_MAX = 4;
/** Dokumenti sačuvani pre ove verzije imaju obrnute ocene (1 = samostalno) */
export const SCALE_VERSION = 2;

export const SCALE_GROUPS = [
  {
    key: "daily",
    label: "Svakodnevne životne aktivnosti",
    // Gornje granice zbira za I, II, III i IV stepen (tabela 8.7)
    bands: [9, 15, 20, 24],
    items: [
      ["toilet", "Upotreba toaleta"],
      ["hygiene", "Održavanje lične higijene"],
      ["dressing", "Oblačenje i svlačenje odeće"],
      ["footwear", "Obuvanje i izuvanje obuće"],
      ["meals", "Uzimanje obroka"],
      ["medication", "Uzimanje propisane terapije"],
    ],
  },
  {
    key: "instrumental",
    label: "Instrumentalne životne veštine",
    // 8 stavki (bez "Radno angažovanje / obrazovanje"): granice tabele 8.7 za 9 stavki
    // [15, 22, 30, 36] srazmerno svedene na 8 stavki (× 8/9, zaokruženo)
    bands: [13, 20, 27, 32],
    items: [
      ["transport", "Korišćenje javnog prevoza"],
      ["services", "Korišćenje javnih službi"],
      ["shopping", "Kupovina (namirnice i ostalo)"],
      ["money", "Raspolaganje novcem"],
      ["housekeeping", "Održavanje higijene ličnog i zajedničkog prostora"],
      ["cooking", "Pripremanje hrane i napitaka"],
      ["phone", "Korišćenje telefona"],
      ["orientationSpace", "Orijentacija u prostoru"],
    ],
  },
  {
    key: "social",
    label: "Funkcionisanje u socijalnom okruženju",
    bands: [15, 22, 30, 36],
    items: [
      ["rules", "Odnos prema pravilima"],
      ["peers", "Odnos prema vršnjacima"],
      ["others", "Odnos prema drugim osobama"],
      ["family", "Održavanje porodičnih odnosa"],
      ["groups", "Grupne aktivnosti — učešće u aktivnostima u zajednici"],
      ["danger", "Izbegavanje opasnosti"],
      ["orientationTime", "Orijentacija u vremenu"],
      ["communication", "Komunikacija"],
      ["aggression", "Agresivnost"],
    ],
  },
  {
    key: "mobility",
    label: "Mobilnost",
    bands: [3, 5, 7, 8],
    items: [
      ["indoor", "Mobilnost unutar ustanove"],
      ["outdoor", "Mobilnost u spoljnoj sredini"],
    ],
  },
] as const;

export const SCALE_ITEMS: readonly string[] = SCALE_GROUPS.flatMap((g) => g.items.map(([key]) => key));

export type ScaleScores = Record<string, { now?: number | null; expected?: number | null }>;

/** Zbir oblasti → stepen I–IV po tabeli 8.7 (0 = zbir van tabele) */
export function bandLevel(bands: readonly number[], sum: number): number {
  const i = bands.findIndex((max) => sum <= max);
  return sum > 0 && i >= 0 ? i + 1 : 0;
}

/**
 * Zbirovi i stepeni po oblastima, R+/R- i dominantni stepen. Stepen oblasti postoji tek kad su
 * ocenjeni svi njeni indikatori; dominantni tek kad su ocenjene sve četiri oblasti.
 */
export function scaleSummary(scores: ScaleScores) {
  const val = (k: string, col: "now" | "expected") => {
    const n = Number(scores[k]?.[col]);
    return n >= SCALE_MIN && n <= SCALE_MAX ? n : 0;
  };
  const groups = SCALE_GROUPS.map((g) => {
    const keys = g.items.map(([k]) => k as string);
    const side = (col: "now" | "expected") => {
      const sum = keys.reduce((s, k) => s + val(k, col), 0);
      const rated = keys.filter((k) => val(k, col)).length;
      return { sum, rated, level: rated === keys.length ? bandLevel(g.bands, sum) : 0 };
    };
    const now = side("now");
    const expected = side("expected");
    // R+ = napredak (OI − TS), R- = nazadovanje (TS − OI), samo gde su unete obe ocene
    const both = keys.filter((k) => val(k, "now") && val(k, "expected"));
    const plus = both.reduce((s, k) => s + Math.max(0, val(k, "expected") - val(k, "now")), 0);
    const minus = both.reduce((s, k) => s + Math.max(0, val(k, "now") - val(k, "expected")), 0);
    return { key: g.key, of: keys.length, now: now.sum, expected: expected.sum, rated: now.rated, levelNow: now.level, levelExpected: expected.level, plus, minus };
  });
  const dominant = (pick: (g: (typeof groups)[number]) => number) => (groups.every((g) => pick(g) > 0) ? Math.min(...groups.map(pick)) : 0);
  return {
    groups,
    totalNow: groups.reduce((s, g) => s + g.now, 0),
    totalExpected: groups.reduce((s, g) => s + g.expected, 0),
    plus: groups.reduce((s, g) => s + g.plus, 0),
    minus: groups.reduce((s, g) => s + g.minus, 0),
    rated: groups.reduce((s, g) => s + g.rated, 0),
    of: SCALE_ITEMS.length,
    level: dominant((g) => g.levelNow),
    levelExpected: dominant((g) => g.levelExpected),
  };
}

/** Ocene iz dokumenta sačuvanog pre verzije 2 (1 = samostalno) → nova skala (4 = samostalno) */
export function currentScale(scores: ScaleScores | Map<string, unknown> | null | undefined, version: number | null | undefined): ScaleScores {
  const plain = (scores instanceof Map ? Object.fromEntries(scores) : { ...(scores ?? {}) }) as ScaleScores;
  if ((version ?? 1) >= SCALE_VERSION) return plain;
  const flip = (v: number | null | undefined) => (v && v >= SCALE_MIN && v <= SCALE_MAX ? SCALE_MAX + SCALE_MIN - v : null);
  return Object.fromEntries(Object.entries(plain).map(([k, row]) => [k, { now: flip(row?.now), expected: flip(row?.expected) }]));
}
