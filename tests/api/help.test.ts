// Pomoćnik "Pomoć": odgovara iz uputstva preko Gemini API-ja (ovde lažnog), bez ličnih podataka.
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import { resetNamesCache, scrub } from "../../services/help/assistant.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { guideFor, quotedLabels, screenSections } from "../../services/help/guide.js";
import { authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

const realFetch = globalThis.fetch;
let calls: Array<{ url: string; init: RequestInit }> = [];
let reply: () => Response;
let nurse: UserDoc;

const geminiAnswer = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "razmišljanje", thought: true }, { text }] } }] }), { status: 200 });

beforeEach(async () => {
  process.env.GEMINI_API_KEY = "test-kljuc";
  delete process.env.GEMINI_MODEL;
  resetNamesCache();
  calls = [];
  reply = () => geminiAnswer("1. Otvorite \"Korisnici\".");
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    // Supertest ide na lokalni server; samo poziv ka Google-u se glumi
    if (!url.includes("generativelanguage.googleapis.com")) return realFetch(input, init);
    calls.push({ url, init: init ?? {} });
    return reply();
  }) as typeof fetch;
  nurse = await createUser("nurse");
  await createPatient({ name: "Dragan", lastName: "Marković" });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.GEMINI_API_KEY;
});

const ask = (body: object, user: UserDoc = nurse) => request(app).post("/api/help/ask").set(authHeader(user)).send(body);

describe("pomoćnik", () => {
  test("uklanja imena korisnika, JMBG, telefon i e-mail; datumi ostaju", () => {
    const out = scrub("Kako da dam lek Draganu Markoviću, JMBG 0101940710012, tel 064 123 4567, marko@mail.rs, od 01.12.2026.?", ["Marković", "Dragan"]);
    assert.doesNotMatch(out, /Dragan|Markovi|0101940710012|064 123 4567|marko@mail/);
    assert.match(out, /\[JMBG\]/);
    assert.match(out, /\[broj\]/);
    assert.match(out, /\[e-mail\]/);
    assert.match(out, /01\.12\.2026\./, "datum se ne dira");
  });

  test("uputstvo po ulozi: sestra ne dobija delove za upravu", () => {
    assert.doesNotMatch(guideFor("nurse"), /Specifikacija troškova/);
    assert.match(guideFor("admin"), /Specifikacija troškova/);
    assert.match(guideFor("nepoznata"), /Osnovno o aplikaciji/);
    // Meni i kartice profila po ulozi
    assert.match(guideFor("nurse"), /"Rad doktora"/);
    assert.match(guideFor("nurse"), /kartice "Nega" \(otvara se prva\), "Lekarski izveštaj" i "Porodične zalihe"/);
    // Porodične zalihe: uprava ih vodi na profilu (kartica "Zalihe"), meni je kraći
    assert.match(guideFor("admin"), /kartice "Pregled", "Nega", "Porodične zalihe"/);
    assert.match(guideFor("admin"), /"Dodatne usluge"/);
    assert.doesNotMatch(guideFor("admin"), /grupa Zalihe: "Lekovi", "Potrošni materijali", "Porodične zalihe"/);
    assert.match(guideFor("nurse"), /"Dodaj za korisnika"/);
    assert.doesNotMatch(guideFor("main-nurse"), /## Podešavanja/);
    assert.match(guideFor("admin"), /## Podešavanja/);
    assert.doesNotMatch(guideFor("caregiver"), /Porodične zalihe/);
  });

  test("trenutni ekran: delovi uputstva za stranicu i ulogu", () => {
    assert.deepEqual(screenSections("main-nurse", "/approvals"), ["Za odobrenje i Dnevnik nege (uprava)"]);
    assert.deepEqual(screenSections("nurse", "/approvals"), [], "sestra nema taj ekran");
    assert.ok(screenSections("nurse", "/patients/:id").some((t) => t.startsWith("Upis nege")));
    assert.deepEqual(screenSections("admin", ""), []);
    // Početna: uprava dobija opis svoje početne (prioriteti, prečice), doktor svoje
    assert.equal(screenSections("admin", "/")[0], "Početna strana (uprava)");
    assert.equal(screenSections("doctor", "/")[0], "Početna strana (doktor)");
    assert.ok(!screenSections("nurse", "/").includes("Početna strana (uprava)"));
  });

  test("profil po ulozi: tačna dugmad u zaglavlju i traci, bez menija Više", () => {
    assert.match(guideFor("admin"), /"Prioritetni korisnici"/);
    assert.match(guideFor("admin"), /Traka "Dodaj za korisnika": "Porodične zalihe", "Perionica veša", "Higijenski paket", "Dodatna fizikalna", "Fizikalna terapija", "Lekarski izveštaj", "Termin"/);
    assert.match(guideFor("social-worker"), /Dugmad u zaglavlju: "Izmeni podatke", "Raspored perioda \(20 godina\)" i "Otpusti pacijenta"/);
    assert.doesNotMatch(guideFor("social-worker"), /"Istorija specifikacija"/);
    assert.match(guideFor("nurse"), /Traka "Dodaj za korisnika": "Porodične zalihe" i "Termin"/);
    assert.doesNotMatch(guideFor("nurse"), /"Prioritetni korisnici"/);
    assert.match(guideFor("nurse"), /"Moji nedavni unosi"/);
    for (const role of ["admin", "main-nurse", "nurse", "doctor", "social-worker", "physiotherapist", "caregiver"]) {
      // "Manje"/"Više" kod nege su strelice za broj puta; menija "Više" u zaglavlju nema
      assert.doesNotMatch(guideFor(role), /Dugme "Više"|"Više" →|→ "Više"|\("Više"\)/, `${role}: nema menija Više`);
      assert.match(guideFor(role), /"Označi sve kao pročitano"/, `${role}: zvonce`);
    }
  });

  // Nazivi pod navodnicima u uputstvu moraju postojati u frontendu (inače pomoćnik vodi na dugme
  // kog nema). Neki se u kodu sastavljaju (npr. "Zabeleži lek") — oni su na listi izuzetaka.
  test("uputstvo ne pominje dugmad kojih nema u aplikaciji", (t) => {
    const root = fileURLToPath(new URL("../../../medikalija-frontend/src", import.meta.url));
    if (!existsSync(root)) return t.skip("frontend nije pored API-ja");
    let src = "";
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !f.includes(".test.")) src += readFileSync(p, "utf8");
      }
    };
    walk(root);
    const norm = (x: string) => x.replace(/…/g, "...").replace(/\s+/g, " ");
    const code = norm(src);
    const composed = new Set(["Sačuvaj (2)", "Zabeleži lek", "Zabeleži potrošni materijal", "Dodaj … kom.", "Dodaj lek", "Naziv - A + B + C", "Nedostaje: …"]);
    const missing = quotedLabels().filter((l) => !composed.has(l) && !code.includes(norm(l)));
    assert.deepEqual(missing, []);
  });

  test("pita Gemini sa uputstvom, ulogom i stranicom; ime pacijenta ne odlazi", async () => {
    const res = await ask({
      question: "Kako da Draganu Markoviću upišem pelene?",
      page: { path: "/patients/66ab12cd34ef56ab12cd34ef?tab=care", title: "Dragan Marković", tab: "care" },
      history: [{ role: "user", text: "Zdravo" }, { role: "assistant", text: "Izvolite." }],
    });
    assert.equal(res.status, 200, res.body.message);
    assert.equal(res.body.answer, "1. Otvorite \"Korisnici\".", "misli modela se ne prikazuju");

    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /models\/gemini-flash-lite-latest:generateContent$/);
    assert.equal((calls[0]!.init.headers as Record<string, string>)["x-goog-api-key"], "test-kljuc");
    const sent = String(calls[0]!.init.body);
    assert.doesNotMatch(sent, /Dragan|Markovi|66ab12cd34ef56ab12cd34ef/, "bez imena i id-ja pacijenta");
    assert.match(sent, /medicinska sestra/);
    assert.match(sent, /\/patients\/:id/);
    assert.match(sent, /Nega i unosi/);
    assert.match(sent, /kartica \\"Nega\\"/, "kartica na kojoj je korisnik");
    assert.match(sent, /najvažniji delovi uputstva: \\"Korisnici: lista i profil\\"/);
    assert.match(sent, /PRIMERI DOBRIH ODGOVORA/);
    const body = JSON.parse(sent);
    assert.equal(body.contents.length, 3, "istorija + pitanje");
    assert.equal(body.contents[1].role, "model");
  });

  test("bez ključa: isključen; greške Gemini-ja su razumljive poruke", async () => {
    delete process.env.GEMINI_API_KEY;
    assert.equal((await request(app).get("/api/help/status").set(authHeader(nurse))).body.enabled, false);
    assert.equal((await ask({ question: "Kako?" })).status, 503);

    process.env.GEMINI_API_KEY = "test-kljuc";
    assert.equal((await request(app).get("/api/help/status").set(authHeader(nurse))).body.enabled, true);
    assert.equal((await ask({ question: "" })).status, 400);

    reply = () => new Response("{}", { status: 429 });
    const busy = await ask({ question: "Kako da dodam lek?" });
    assert.equal(busy.status, 429);
    assert.match(busy.body.message, /zauzet/);

    reply = () => new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }), { status: 400 });
    assert.match((await ask({ question: "Kako da dodam lek?" })).body.message, /Ključ za pomoćnika nije ispravan/);

    // Preopterećen glavni model → odgovara rezervni (lakši) model
    calls = [];
    let n = 0;
    reply = () => (++n === 1 ? new Response("{}", { status: 503 }) : geminiAnswer("Rezervni odgovor."));
    const fallback = await ask({ question: "Kako da dodam lek?" });
    assert.equal(fallback.body.answer, "Rezervni odgovor.");
    assert.match(calls[1]!.url, /models\/gemini-flash-latest:/);

    // Glavni model ne odgovori (mreža/isteklo vreme) → takođe rezervni
    n = 0;
    reply = () => {
      if (++n === 1) throw new DOMException("isteklo", "TimeoutError");
      return geminiAnswer("Posle isteka.");
    };
    assert.equal((await ask({ question: "Kako da dodam lek?" })).body.answer, "Posle isteka.");

    reply = () => new Response("greška", { status: 500 });
    assert.equal((await ask({ question: "Kako da dodam lek?" })).status, 503, "ni rezervni ne odgovara");

    assert.equal((await request(app).post("/api/help/ask").send({ question: "x" })).status, 401, "samo prijavljeni");

    // Uloge sa ograničenim pristupom (socijalni radnik, fizioterapeut, negovateljica) takođe pitaju
    reply = () => geminiAnswer("U redu.");
    for (const role of ["social-worker", "physiotherapist", "caregiver"] as const) {
      const res = await ask({ question: "Kako da nađem korisnika?" }, await createUser(role));
      assert.equal(res.status, 200, `${role}: ${res.body.message}`);
    }
  });

  test("ocena odgovora: čuva se bez imena; pregled samo za administratora", async () => {
    const rate = (body: object, user: UserDoc = nurse) => request(app).post("/api/help/feedback").set(authHeader(user)).send(body);
    assert.equal((await rate({ question: "Kako?", answer: "x", rating: "meh" })).status, 400);
    assert.equal((await rate({ answer: "x", rating: "up" })).status, 400);
    const ok = await rate({ question: "Kako da Draganu dam lek?", answer: "Otvorite profil Dragan Marković.", rating: "down", page: { path: "/patients/66ab12cd34ef56ab12cd34ef" } });
    assert.equal(ok.status, 200, ok.body.message);

    assert.equal((await request(app).get("/api/help/feedback").set(authHeader(nurse))).status, 403);
    const admin = await createUser("admin");
    const list = await request(app).get("/api/help/feedback?rating=down").set(authHeader(admin));
    assert.equal(list.status, 200);
    assert.equal(list.body.feedback.length, 1);
    const [f] = list.body.feedback;
    assert.equal(f.rating, "down");
    assert.equal(f.role, "nurse");
    assert.equal(f.page, "/patients/:id");
    assert.doesNotMatch(`${f.question} ${f.answer}`, /Dragan|Markovi/);
    assert.equal(f.userId, undefined, "ko je ocenio se ne prikazuje");
    assert.equal((await request(app).get("/api/help/feedback?rating=up").set(authHeader(admin))).body.feedback.length, 0);
  });
});
