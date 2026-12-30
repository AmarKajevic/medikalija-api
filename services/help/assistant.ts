// Pomoćnik "Pomoć": odgovara osoblju KAKO se koristi aplikacija, iz uputstva (./guide.ts),
// preko Google Gemini API-ja. Podaci o pacijentima se ne šalju: uz pitanje idu samo uputstvo,
// uloga i stranica na kojoj je korisnik, a iz pitanja se pre slanja uklanjaju imena korisnika
// doma, JMBG, telefoni i e-mail adrese.
//
// Podešavanje (env): GEMINI_API_KEY (obavezno; bez njega pomoćnik je isključen),
// GEMINI_MODEL (nije obavezno; podrazumevano "gemini-flash-lite-latest").
import Patient from "../../models/Patient.js";
import HelpFeedback from "../../models/HelpFeedback.js";
import { httpError } from "../../utils/errors.js";
import { guideFor, ROLE_LABEL, screenSections, type GuideRole } from "./guide.js";

// Lakši model odgovara za oko 1 s; "gemini-flash-latest" je u probi trajao i 45 s
export const DEFAULT_MODEL = "gemini-flash-lite-latest";
/** Kad glavni model ne odgovori (zauzet ili istekne vreme), pita se drugi */
export const FALLBACK_MODEL = "gemini-flash-latest";
const API = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_QUESTION = 600;
const MAX_TURNS = 6;
const TIMEOUT_MS = 20_000;

export const isAssistantEnabled = () => !!process.env.GEMINI_API_KEY;

// ---------------- Uklanjanje ličnih podataka ----------------

let namesCache: { at: number; words: string[] } | null = null;
const NAMES_TTL = 5 * 60_000;

/** Imena i prezimena svih korisnika doma (i otpuštenih), za uklanjanje iz pitanja */
async function patientNames(): Promise<string[]> {
  if (namesCache && Date.now() - namesCache.at < NAMES_TTL) return namesCache.words;
  const rows = await Patient.find({}, { name: 1, lastName: 1 }).lean<Array<{ name?: string; lastName?: string }>>();
  const words = new Set<string>();
  for (const p of rows) {
    for (const part of `${p.name ?? ""} ${p.lastName ?? ""}`.split(/[\s-]+/)) {
      const w = part.trim();
      if (w.length >= 3) words.add(w);
    }
  }
  // Duža prvo, da "Marković" ne ostane delimično
  namesCache = { at: Date.now(), words: [...words].sort((a, b) => b.length - a.length) };
  return namesCache.words;
}

export function resetNamesCache() {
  namesCache = null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Iz teksta uklanja JMBG, e-mail, telefone i imena korisnika doma */
export function scrub(text: string, names: string[]): string {
  let out = text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[e-mail]")
    .replace(/\b\d{13}\b/g, "[JMBG]")
    // Telefoni: 064 123 4567, 011/123-456, +381 64 1234567 (datumi kao 01.12.2026. ostaju)
    .replace(/(?:\+\d{3}[\s/-]?\d{1,2}|\b0\d{1,2})[\s/-]?\d{3}[\s/-]?\d{3,4}\b/g, "[broj]");
  for (const name of names) {
    // I u padežima: Dragan → Draganu, Marković → Markoviću, Jovana → Jovani
    const stem = name.length >= 4 && /[aeiou]$/i.test(name) ? name.slice(0, -1) : name;
    out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRe(stem)}\\p{L}{0,3}(?![\\p{L}])`, "giu"), "[korisnik]");
  }
  return out;
}

// ---------------- Pitanje ----------------

export interface HelpTurn {
  role: "user" | "assistant";
  text: string;
}

export interface HelpInput {
  question: unknown;
  history?: unknown;
  page?: { path?: unknown; title?: unknown; tab?: unknown } | null;
}

/** Putanja bez id-jeva i parametara: "/patients/66ab…?tab=care" → "/patients/:id" */
const safePath = (p: unknown) =>
  typeof p === "string" ? p.split(/[?#]/)[0]!.replace(/[0-9a-f]{24}/gi, ":id").replace(/[^\w/:.-]/g, "").slice(0, 120) : "";

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Kartica profila iz adrese (?tab=care) — samo poznate vrednosti */
const TAB_LABEL: Record<string, string> = { overview: "Pregled", care: "Nega", stock: "Porodične zalihe", medical: "Lekarski izveštaj", social: "Socijalno", physio: "Fizikalna terapija", reports: "Izveštaji" };

// Primeri dobrih odgovora (few-shot): oblik, dužina, iskrenost kad nešto ne postoji, bez medicinskih saveta
const EXAMPLES = `
P: kako da upišem da sam presvukla pacijenta
O: 1. U meniju levo kliknite "Korisnici".
2. Kliknite ime korisnika.
3. Na kartici "Nega", levo u delu "Novi unos", označite uslugu (npr. presvlačenje).
4. Ako je urađeno ranije, kliknite "promeni vreme" i upišite vreme.
5. Kliknite "Sačuvaj (1)" (broj pokazuje koliko ste usluga označili).
Ako se naplaćuje, uprava je odobrava pre nego što uđe u specifikaciju.

P: koliko tableta za pritisak da dam
O: To ne mogu da kažem — o lekovima i dozama odlučuje doktor. Terapiju koju je doktor propisao vidite na profilu korisnika, kartica "Lekarski izveštaj" → "Aktuelna terapija".

P: kako da izvezem sve pacijente u excel
O: U uputstvu ne piše da aplikacija to ima. Pitajte upravu (glavnu sestru ili administratora).

P: pogrešno sam upisala lek
O: 1. Otvorite profil korisnika, kartica "Nega".
2. Desno u "Nega i unosi" nađite taj unos.
3. Ako još čeka odobrenje, kliknite "Povuci unos" i potvrdite "Povuci".
4. Ako je već prihvaćen, javite upravi da ga ispravi u specifikaciji.`;

export function systemPrompt(role: string, page: { path: string; title: string; tab: string }) {
  const roleLabel = ROLE_LABEL[role as GuideRole] ?? "zaposleni";
  const screen = screenSections(role, page.path);
  const where = [page.title || "nepoznato", page.tab && `kartica "${page.tab}"`].filter(Boolean).join(", ");
  return `Ti si "Pomoć", pomoćnik u aplikaciji doma za stara lica. Pomažeš osoblju (često starijim ljudima koji se teško snalaze na računaru) da urade nešto u aplikaciji. Korisnik je ${roleLabel}.

PRAVILA (važnija od svega ostalog):
1. Odgovaraš ISKLJUČIVO iz UPUTSTVA ispod. Svako dugme, karticu, meni i korak koji pomeneš mora da stoji u uputstvu. Ne izmišljaj i ne pretpostavljaj kako "obično" rade aplikacije.
2. Pre nego što kažeš da nešto ne postoji, pažljivo pročitaj CELO uputstvo (i delove sa sličnim rečima: kombinacija, stavka, količina, brisanje...). Samo ako odgovora zaista nema, reci kratko: "U uputstvu ne piše da aplikacija to ima." i predloži da pitaju upravu (glavnu sestru ili administratora). Bolje iskreno "ne znam" nego pogrešan put.
3. Uputstvo sadrži samo ono što uloga "${roleLabel}" ima. Ako traži nešto čega nema u njegovom meniju ("Vaš meni"), reci da to radi uprava (ili ko je u uputstvu naveden).
4. Nazive dugmadi, kartica i stavki menija piši TAČNO kao u uputstvu, pod navodnicima. Uvek kreni od mesta odakle se kreće (meni levo ili ekran na kom je korisnik).
5. Oblik: srpski, latinica (ćirilica samo ako je pitanje na ćirilici), jednostavne reči. Najviše 6 kratkih numerisanih koraka (1., 2., 3.), po potrebi jedna rečenica napomene na kraju. Bez uvoda, pozdrava, naslova i tabela.
6. Kratko ili nejasno pitanje ("kako da dodam", "šta ovde da radim") odnosi se na TRENUTNI EKRAN — odgovori za njega. Tek ako ni ekran ne pomaže, postavi JEDNO kratko pitanje.
7. Ne daješ medicinske savete (doze, lečenje, dijagnoze) — za to je doktor. Na pitanja koja nisu o aplikaciji ljubazno vrati razgovor na aplikaciju.
8. Ne traži i ne ponavljaj lične podatke. Oznaka [korisnik] u pitanju je zamenjeno ime — ne pominji to.

TRENUTNI EKRAN: ${where}${page.path ? ` (${page.path})` : ""}.${
    screen.length ? `\nZa ovaj ekran su najvažniji delovi uputstva: ${screen.map((t) => `"${t}"`).join(", ")}. Ako pitanje može da se odnosi na ovaj ekran, odgovori za njega.` : ""
  }

PRIMERI DOBRIH ODGOVORA (oblik, ne sadržaj — sadržaj uvek iz uputstva):
${EXAMPLES.trim()}

UPUTSTVO ZA APLIKACIJU:
${guideFor(role)}`;
}

/** Čuva ocenu odgovora (👍/👎), bez imena pacijenata */
export async function saveFeedback(user: { _id?: unknown; role?: unknown } | undefined, input: { question?: unknown; answer?: unknown; rating?: unknown; page?: { path?: unknown } | null }) {
  if (input.rating !== "up" && input.rating !== "down") throw httpError(400, "Ocena nije ispravna.");
  const names = await patientNames();
  const question = scrub(clean(input.question, MAX_QUESTION), names);
  if (!question) throw httpError(400, "Nedostaje pitanje.");
  await HelpFeedback.create({
    userId: user?._id,
    role: String(user?.role ?? ""),
    rating: input.rating,
    question,
    answer: scrub(clean(input.answer, 3000), names),
    page: safePath(input.page?.path),
  });
}

/** Poslednje ocene (za administratora): najpre loše, da se ispravi uputstvo */
export async function listFeedback(rating?: unknown) {
  const filter = rating === "up" || rating === "down" ? { rating } : {};
  return HelpFeedback.find(filter, { userId: 0, __v: 0 }).sort({ createdAt: -1 }).limit(200).lean();
}

/** Pita Gemini i vraća odgovor (ili baca grešku sa porukom za korisnika) */
export async function askAssistant(role: string, input: HelpInput): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw httpError(503, "Pomoćnik još nije podešen. Obratite se administratoru.");

  const names = await patientNames();
  const question = scrub(clean(input.question, MAX_QUESTION), names);
  if (question.length < 2) throw httpError(400, "Napišite pitanje.");

  const history = (Array.isArray(input.history) ? input.history : [])
    .slice(-MAX_TURNS)
    .filter((t): t is HelpTurn => !!t && (t.role === "user" || t.role === "assistant") && typeof t.text === "string")
    .map((t) => ({ role: t.role === "user" ? "user" : "model", parts: [{ text: scrub(clean(t.text, 1500), names) }] }));

  const page = {
    path: safePath(input.page?.path),
    title: scrub(clean(input.page?.title, 80), names),
    tab: TAB_LABEL[typeof input.page?.tab === "string" ? input.page.tab : ""] ?? "",
  };
  const model = (process.env.GEMINI_MODEL || DEFAULT_MODEL).replace(/[^\w.-]/g, "");

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt(role, page) }] },
    contents: [...history, { role: "user", parts: [{ text: question }] }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 2048 },
  });
  const call = (m: string) =>
    fetch(`${API}/${m}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  // Zauzet model (česta, kratka pojava kod Google-a) ili isteklo vreme: odmah drugi model
  let res: Response | null = null;
  try {
    res = await call(model);
  } catch {
    res = null;
  }
  if ((!res || res.status === 503 || res.status === 500) && model !== FALLBACK_MODEL) {
    try {
      res = await call(FALLBACK_MODEL);
    } catch {
      res = null;
    }
  }
  if (!res) {
    console.error("Gemini: nijedan model nije odgovorio na vreme.");
    throw httpError(503, "Pomoćnik trenutno ne odgovara. Pokušajte ponovo za minut.");
  }

  if (res.status === 429) throw httpError(429, "Pomoćnik je trenutno zauzet (previše pitanja). Pokušajte ponovo za minut.");
  if (!res.ok) {
    if (res.status === 400 || res.status === 403) {
      const detail = await res.clone().text().catch(() => "");
      if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(detail)) {
        console.error("Gemini: ključ nije ispravan ili nema dozvolu (GEMINI_API_KEY).");
        throw httpError(503, "Ključ za pomoćnika nije ispravan. Obratite se administratoru.");
      }
    }
    console.error("Gemini greška:", res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw httpError(503, "Pomoćnik trenutno ne odgovara. Pokušajte ponovo kasnije.");
  }

  const data = (await res.json().catch(() => null)) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> } | null;
  const answer = (data?.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
  if (!answer) throw httpError(503, "Pomoćnik nije dao odgovor. Pokušajte da pitate drugačije.");
  return answer;
}
