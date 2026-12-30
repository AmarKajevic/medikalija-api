// Usluge perionice veša i higijenski paketi: katalog, unos po korisniku i od koga je,
// naplata od doma (uprava odmah, socijalni radnik uz odobrenje), "Osnovno" na kartonu korisnika.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Specification from "../../models/Specification.js";
import SocialProfile from "../../models/SocialProfile.js";
import Notification from "../../models/Notification.js";
import { authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let social: UserDoc;
let nurse: UserDoc;
let patientId: string;

beforeEach(async () => {
  admin = await createUser("admin");
  social = await createUser("social-worker");
  nurse = await createUser("nurse");
  patientId = String((await createPatient())._id);
});

const as = (user: UserDoc) => ({
  get: (url: string) => request(app).get(url).set(authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set(authHeader(user)).send(body),
  put: (url: string, body: object) => request(app).put(url).set(authHeader(user)).send(body),
  del: (url: string) => request(app).delete(url).set(authHeader(user)),
});

async function option(kind = "laundry", name = "Pranje i peglanje", priceRSD = 2500) {
  const res = await as(social).post("/api/supplies/options", { kind, name, priceRSD });
  assert.equal(res.status, 201, res.body.message);
  return res.body.option._id as string;
}

const specItems = async () => (await Specification.findOne({ patientId }).lean())?.items ?? [];

describe("katalog opcija", () => {
  test("admin i socijalni radnik vode opcije po vrsti; sestra nema pristup", async () => {
    await option("laundry", "Pranje i peglanje");
    await option("hygiene", "Mesečni paket", 3200);
    assert.equal((await as(admin).post("/api/supplies/options", { kind: "laundry", name: "PRANJE I PEGLANJE", priceRSD: 1 })).status, 409);
    assert.equal((await as(admin).post("/api/supplies/options", { kind: "kuhinja", name: "X", priceRSD: 1 })).status, 400);
    const laundry = (await as(admin).get("/api/supplies/options?kind=laundry")).body.options;
    assert.deepEqual(laundry.map((o: { name: string }) => o.name), ["Pranje i peglanje"]);
    assert.equal((await as(nurse).get("/api/supplies/options?kind=laundry")).status, 403);
  });
});

describe("unosi", () => {
  test("od doma, uneo admin: odmah u specifikaciju (kategorija perionice)", async () => {
    const opt = await option();
    const res = await as(admin).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, amount: 2, provider: "home" });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.entry.status, "accepted");
    const item = (await specItems()).find((i) => i.category === "laundry");
    assert.equal(item?.name, "Perionica veša — Pranje i peglanje");
    assert.equal(item?.price, 5000);
  });

  test("od doma, uneo socijalni radnik: čeka odobrenje i obaveštenje upravi; admin odobrava", async () => {
    const opt = await option("hygiene", "Mesečni paket", 3200);
    const res = await as(social).post("/api/supplies/entries", { kind: "hygiene", patientId, optionId: opt, provider: "home" });
    assert.equal(res.body.entry.status, "pending");
    assert.equal((await specItems()).length, 0, "ništa nije naplaćeno pre odobrenja");
    assert.equal(await Notification.countDocuments({ userId: admin._id }), 1);
    assert.equal((await as(admin).get("/api/nurse-entries/pending-summary")).body.total, 1, "ulazi u brojač Za odobrenje");

    assert.equal((await as(social).post(`/api/supplies/entries/${res.body.entry._id}/accept`)).status, 403, "socijalni radnik ne odobrava");
    const ok = await as(admin).post(`/api/supplies/entries/${res.body.entry._id}/accept`);
    assert.equal(ok.status, 200, ok.body.message);
    assert.equal(ok.body.entry.status, "accepted");
    assert.equal((await specItems()).find((i) => i.category === "hygiene")?.price, 3200);
    assert.equal((await as(admin).post(`/api/supplies/entries/${res.body.entry._id}/accept`)).status, 409, "nema dvostruke naplate");

    // Stavka obrisana iz specifikacije: unos se vraća na odobrenje
    const spec = await Specification.findOne({ patientId });
    const itemId = spec!.items.find((i) => i.category === "hygiene")!._id;
    assert.equal((await as(admin).del(`/api/specification/${spec!._id}/item/${itemId}`)).status, 200);
    const back = (await as(admin).get(`/api/supplies/entries?patientId=${patientId}`)).body.entries[0];
    assert.equal(back.status, "pending");
  });

  test("od srodnika/staratelja: samo se beleži; odbijanje; brisanje samo svojih nenaplaćenih", async () => {
    const opt = await option();
    const logged = await as(social).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, provider: "relative", providerName: "ćerka Jovana" });
    assert.equal(logged.body.entry.status, "logged");
    assert.equal(logged.body.entry.providerName, "ćerka Jovana");
    assert.equal((await specItems()).length, 0);

    const pending = await as(social).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, provider: "home" });
    const rej = await as(admin).post(`/api/supplies/entries/${pending.body.entry._id}/reject`, { reason: "Porodica donosi sama" });
    assert.equal(rej.body.entry.status, "rejected");

    const byAdmin = await as(admin).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, provider: "home" });
    assert.equal((await as(social).del(`/api/supplies/entries/${byAdmin.body.entry._id}`)).status, 403, "naplaćeno briše samo uprava");
    assert.equal((await as(social).del(`/api/supplies/entries/${logged.body.entry._id}`)).status, 200);
    assert.equal((await as(admin).del(`/api/supplies/entries/${byAdmin.body.entry._id}`)).status, 200);
    assert.equal((await specItems()).filter((i) => i.category === "laundry").length, 0, "brisanjem nestaje i iz specifikacije");
    assert.equal((await as(admin).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, provider: "komsija" })).status, 400);
  });
});

describe("karton korisnika: Osnovno", () => {
  test("pokretljivost vidi osoblje; cenu iz ugovora samo uprava i socijalni radnik; poslednji unosi", async () => {
    await SocialProfile.create({ patient: patientId, socialHealth: { mobility: "Polupokretan, hoda uz hodalicu", selfCare: "Delimično samostalan" }, contract: { priceEUR: 950, roomType: "double" } });
    const opt = await option();
    await as(admin).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: opt, provider: "guardian" });

    const forNurse = (await as(nurse).get(`/api/supplies/patient/${patientId}/facts`)).body;
    assert.equal(forNurse.care.mobility, "Polupokretan, hoda uz hodalicu");
    assert.equal(forNurse.contract, null, "sestra ne vidi cenu");
    assert.equal(forNurse.laundry.length, 1);
    assert.equal(forNurse.laundry[0].provider, "guardian");

    const forSocial = (await as(social).get(`/api/supplies/patient/${patientId}/facts`)).body;
    assert.deepEqual(forSocial.contract, { priceEUR: 950, room: "dvokrevetna soba", categories: [] });
  });
});

describe("mesečne usluge (svakog meseca dok se ne obustavi)", () => {
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const itemsOf = async (specId: unknown, category: string) =>
    ((await Specification.findById(specId).lean())?.items ?? []).filter((i) => i.category === category);

  test("posle odobrenja ide u svaki period; obustava uklanja iz perioda koji počinju posle datuma", async () => {
    const opt = await option("hygiene", "Mesečni paket", 3200);
    const first = (await as(admin).get(`/api/specification/${patientId}`)).body.specification;
    const res = await as(admin).post("/api/supplies/entries", { kind: "hygiene", patientId, optionId: opt, provider: "home", recurring: true, date: key(new Date(first.startDate)) });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.entry.status, "accepted");
    assert.equal(res.body.entry.recurring, true);
    assert.equal((await itemsOf(first._id, "hygiene")).length, 1);

    // Sledeći period: naplata se upisuje sama kad se period otvori, i samo jednom
    const next = (await as(admin).post(`/api/specification/${patientId}/activate-next`)).body.specification;
    assert.equal(next.items.filter((i: { category: string }) => i.category === "hygiene").length, 1);
    await as(admin).get(`/api/specification/${patientId}`);
    await as(admin).get(`/api/specification/view/${next._id}`);
    assert.equal((await itemsOf(next._id, "hygiene")).length, 1, "nema dvostruke naplate");
    assert.equal((await itemsOf(first._id, "hygiene"))[0]?.price, 3200);

    const id = res.body.entry._id;
    assert.equal((await as(social).post(`/api/supplies/entries/${id}/stop`, { endDate: key(new Date(first.endDate)) })).status, 403, "obustavlja uprava");
    assert.equal((await as(admin).post(`/api/supplies/entries/${id}/stop`, { endDate: "2000-01-01" })).status, 400, "ne pre početka");

    // Korisnik je prestao pre početka drugog perioda: iz njega se briše, prvi ostaje
    const stop = await as(admin).post(`/api/supplies/entries/${id}/stop`, { endDate: key(new Date(first.endDate)) });
    assert.equal(stop.status, 200, stop.body.message);
    assert.equal((await itemsOf(next._id, "hygiene")).length, 0);
    assert.equal((await itemsOf(first._id, "hygiene")).length, 1);
    await as(admin).get(`/api/specification/view/${next._id}`);
    assert.equal((await itemsOf(next._id, "hygiene")).length, 0, "ne vraća se posle obustave");

    // Ponovo traje (prazan datum)
    assert.equal((await as(admin).post(`/api/supplies/entries/${id}/stop`, { endDate: "" })).status, 200);
    assert.equal((await itemsOf(next._id, "hygiene")).length, 1);

    // Uprava ručno obriše naplatu iz perioda: ne vraća se sama
    const item = (await itemsOf(next._id, "hygiene"))[0]!;
    assert.equal((await as(admin).del(`/api/specification/${next._id}/item/${item._id}`)).status, 200);
    await as(admin).get(`/api/specification/view/${next._id}`);
    assert.equal((await itemsOf(next._id, "hygiene")).length, 0);

    // Brisanje unosa uklanja naplatu iz svih perioda
    assert.equal((await as(admin).del(`/api/supplies/entries/${id}`)).status, 200);
    assert.equal((await itemsOf(first._id, "hygiene")).length, 0);
  });

  test("dodatna fizikalna terapija: samo se beleži (koliko je dodeljeno), ne ide u specifikaciju ni na odobrenje", async () => {
    const opt = await option("physio", "Dve nedeljno", 6000);
    const res = await as(social).post("/api/supplies/entries", { kind: "physio", patientId, optionId: opt, recurring: true });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.entry.status, "logged");
    assert.equal(res.body.entry.recurring, false);
    assert.equal(res.body.entry.unitPriceRSD, 0, "opcija nema cenu");
    await as(admin).get(`/api/specification/${patientId}`);
    assert.equal((await specItems()).length, 0, "nije u specifikaciji");
    assert.equal(await Notification.countDocuments({ userId: admin._id }), 0, "ne traži odobrenje");

    const facts = (await as(admin).get(`/api/supplies/patient/${patientId}/facts`)).body;
    assert.equal(facts.physio.length, 1);
    assert.equal(facts.physio[0].name, "Dve nedeljno");
  });
});

describe("dodatna fizikalna po broju puta nedeljno", () => {
  test("bez opcije: upisuje se kao „2 puta nedeljno”, samo evidencija; neispravan broj se odbija", async () => {
    const res = await as(social).post("/api/supplies/entries", { kind: "physio", patientId, optionId: "", timesPerWeek: 2, date: "2026-12-01" });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.entry.name, "2 puta nedeljno");
    assert.equal(res.body.entry.status, "logged");
    assert.equal((await as(social).post("/api/supplies/entries", { kind: "physio", patientId, timesPerWeek: 1 })).body.entry.name, "1 put nedeljno");
    assert.equal((await as(social).post("/api/supplies/entries", { kind: "physio", patientId, timesPerWeek: 0 })).status, 400);
    assert.equal((await as(social).post("/api/supplies/entries", { kind: "physio", patientId, timesPerWeek: 2.5 })).status, 400);
    // Perionica i dalje traži paket
    assert.equal((await as(social).post("/api/supplies/entries", { kind: "laundry", patientId, timesPerWeek: 2, provider: "home" })).status, 400);
    assert.equal((await specItems()).length, 0);
  });
});

describe("izmena i brisanje dodatne fizikalne terapije", () => {
  test("menja se broj puta nedeljno, opcija, datum i napomena; briše je i drugi socijalni radnik i uprava", async () => {
    const created = await as(admin).post("/api/supplies/entries", { kind: "physio", patientId, timesPerWeek: 2, date: "2026-12-01" });
    const id = created.body.entry._id as string;
    let res = await as(social).put(`/api/supplies/entries/${id}`, { timesPerWeek: 3, date: "2026-12-05", note: "Posle operacije kuka" });
    assert.equal(res.status, 200, res.body.message);
    assert.equal(res.body.entry.name, "3 puta nedeljno");
    assert.equal(res.body.entry.note, "Posle operacije kuka");
    assert.equal(res.body.entry.date.slice(0, 10), "2026-12-05");
    const opt = await option("physio", "Magnetna terapija", 0);
    res = await as(social).put(`/api/supplies/entries/${id}`, { optionId: opt });
    assert.equal(res.body.entry.name, "Magnetna terapija");
    assert.equal((await as(social).put(`/api/supplies/entries/${id}`, { timesPerWeek: 0 })).status, 400);
    assert.equal((await as(nurse).put(`/api/supplies/entries/${id}`, { timesPerWeek: 2 })).status, 403);
    // Perionica se ne menja (naplaćuje se) — briše se pa unosi ponovo
    const laundry = await as(admin).post("/api/supplies/entries", { kind: "laundry", patientId, optionId: await option(), provider: "relative" });
    assert.equal((await as(admin).put(`/api/supplies/entries/${laundry.body.entry._id}`, { note: "x" })).status, 400);
    // Unos koji je upisala uprava briše i socijalni radnik (samo evidencija)
    assert.equal((await as(social).del(`/api/supplies/entries/${id}`)).status, 200);
    // Tuđi unos perionice socijalni radnik ne briše
    assert.equal((await as(social).del(`/api/supplies/entries/${laundry.body.entry._id}`)).status, 403);
  });
});

describe("lista korisnika", () => {
  test("broj dosijea iz socijalnog kartona", async () => {
    await SocialProfile.create({ patient: patientId, dossierNumber: "SR-2026/087" });
    const list = (await as(social).get("/api/patient")).body.patients as Array<{ _id: string; dossierNumber: string }>;
    assert.equal(list.find((p) => p._id === patientId)?.dossierNumber, "SR-2026/087");
  });
});
