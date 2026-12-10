// Kombinacije stavki: admin pravi grupu lekova, materijala, analiza, usluga i troškova; uprava je
// jednim klikom dodaje u specifikaciju — sve ili ništa kad nečega nema na stanju.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Medicine from "../../models/Medicine.js";
import Article from "../../models/Articles.js";
import PatientMedicine from "../../models/PatientMedicine.js";
import Analysis from "../../models/Analysis.js";
import Combination from "../../models/Combination.js";
import ProfessionalService from "../../models/ProfessionalService.js";
import ExtraCost from "../../models/ExtraCost.js";
import Specification from "../../models/Specification.js";
import AuditLog from "../../models/AuditLog.js";
import UsedCombinations from "../../models/UsedCombinations.js";
import UsedMedicine from "../../models/UsedMedicine.js";
import { authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let mainNurse: UserDoc;
let nurse: UserDoc;
let patientId: string;
let ids: Record<string, string>;

beforeEach(async () => {
  admin = await createUser("admin");
  mainNurse = await createUser("main-nurse");
  nurse = await createUser("nurse");
  patientId = String((await createPatient())._id);
  const med = await Medicine.create({ name: "Brufen", pricePerUnit: 30, quantity: 10 });
  const art = await Article.create({ name: "Gaza", price: 50, quantity: 5 });
  const a1 = await Analysis.create({ name: "CRP", price: 900, createdBy: admin._id });
  const a2 = await Analysis.create({ name: "SE", price: 300, createdBy: admin._id });
  const combo = await Combination.create({ name: "Upala", analyses: [a1._id, a2._id] });
  const service = await ProfessionalService.create({ name: "Previjanje rane", priceRSD: 1500 });
  const cost = await ExtraCost.create({ name: "Prevoz", priceRSD: 1000 });
  ids = { med: String(med._id), art: String(art._id), combo: String(combo._id), service: String(service._id), cost: String(cost._id) };
});

const as = (user: UserDoc) => ({
  get: (url: string) => request(app).get(url).set(authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set(authHeader(user)).send(body),
  put: (url: string, body: object) => request(app).put(url).set(authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set(authHeader(user)).send(body),
  del: (url: string) => request(app).delete(url).set(authHeader(user)),
});

const bundleBody = () => ({
  name: "Previjanje",
  note: "Za rane posle operacije",
  items: [
    { kind: "medicine", ref: ids.med, amount: 2 },
    { kind: "article", ref: ids.art, amount: 3 },
    { kind: "analysis", ref: ids.combo, amount: 1 },
    { kind: "professional", ref: ids.service, amount: 1 },
    { kind: "extra", ref: ids.cost, amount: 2 },
  ],
});

async function createBundle() {
  const res = await as(admin).post("/api/bundles", bundleBody());
  assert.equal(res.status, 201, res.body.message);
  return res.body.bundle._id as string;
}

const items = async () => (await Specification.findOne({ patientId }).lean())?.items ?? [];

describe("kombinacije stavki", () => {
  test("admin pravi i menja; glavna sestra vidi i koristi, ne menja; sestra nema pristup", async () => {
    const choices = (await as(admin).get("/api/bundles/choices")).body.choices;
    assert.deepEqual(choices.medicine[0], { _id: ids.med, name: "Brufen", price: 30, stock: 10 });
    assert.equal(choices.analysis[0].price, 1200, "cena kombinacije analiza = zbir analiza");

    const id = await createBundle();
    assert.equal((await as(admin).post("/api/bundles", { ...bundleBody(), name: "PREVIJANJE" })).status, 409, "isti naziv");
    assert.equal((await as(admin).post("/api/bundles", { name: "Prazna", items: [] })).status, 400);
    assert.equal((await as(admin).post("/api/bundles", { name: "X", items: [{ kind: "extra", ref: ids.cost, amount: 1.5 }] })).status, 400, "trošak ceo broj puta");
    assert.equal((await as(mainNurse).post("/api/bundles", { ...bundleBody(), name: "Druga" })).status, 403);
    assert.equal((await as(mainNurse).get("/api/bundles")).body.bundles.length, 1);
    assert.equal((await as(nurse).get("/api/bundles")).status, 403);

    const upd = await as(admin).put(`/api/bundles/${id}`, { ...bundleBody(), name: "Previjanje rane" });
    assert.equal(upd.status, 200, upd.body.message);
    assert.equal(upd.body.bundle.items[0].name, "Brufen", "naziv stavke se pamti");
  });

  test("dodavanje u specifikaciju: jedna stavka „A + B”, porodično stanje prvo; brisanje vraća stanje", async () => {
    const id = await createBundle();
    await PatientMedicine.create({ patient: patientId, medicine: ids.med, quantity: 1 });
    const res = await as(mainNurse).post(`/api/bundles/${id}/charge`, { patientId });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.partial, false);

    const list = await items();
    assert.equal(list.length, 1, "kombinacija je jedna stavka");
    const item = list[0]!;
    assert.equal(item.category, "bundle");
    assert.equal(item.name, "Previjanje");
    assert.equal(item.amount, 1);
    assert.deepEqual(
      item.analyses.map((a) => [a.name, a.price]),
      [["Brufen × 2", 30], ["Gaza × 3", 150], ["Upala", 1200], ["Previjanje rane", 1500], ["Prevoz × 2", 2000]],
      "Brufen: 1 sa porodičnog stanja, 1 naplaćen"
    );
    assert.equal(item.price, 4880);
    assert.equal((await Specification.findOne({ patientId }).lean())?.totalPrice, 4880);
    assert.equal((await Medicine.findById(ids.med).lean())?.quantity, 9);
    assert.equal((await PatientMedicine.findOne({ patient: patientId }).lean())?.quantity, 0);
    assert.equal((await Article.findById(ids.art).lean())?.quantity, 2);
    assert.equal(await UsedCombinations.countDocuments({ patient: patientId }), 1);

    const spec = (await Specification.findOne({ patientId }).lean())!;
    const amount = await as(admin).patch(`/api/specification/${spec._id}/item/${item._id}`, { amount: 2 });
    assert.equal(amount.status, 400, "količina kombinacije se ne menja");

    const del = await as(admin).del(`/api/specification/${spec._id}/item/${item._id}`);
    assert.equal(del.status, 200, del.body.message);
    assert.equal((await items()).length, 0);
    assert.equal((await Medicine.findById(ids.med).lean())?.quantity, 10, "lek vraćen na stanje doma");
    assert.equal((await PatientMedicine.findOne({ patient: patientId }).lean())?.quantity, 1, "i na porodično stanje");
    assert.equal((await Article.findById(ids.art).lean())?.quantity, 5);
    assert.equal(await UsedCombinations.countDocuments({ patient: patientId }), 0);
    assert.equal(await UsedMedicine.countDocuments({ patient: patientId }), 0);
    for (let i = 0; i < 50 && !(await AuditLog.countDocuments({ summary: /Kombinacija stavki dodata/ })); i++) await new Promise((r) => setTimeout(r, 20));
    const log = await AuditLog.findOne({ summary: /Kombinacija stavki dodata/ }).lean();
    assert.equal(String(log?.patient), patientId);
    assert.match(log?.detail ?? "", /^Previjanje: Brufen × 2/);
  });

  test("nema dovoljno na stanju ili stavka više ne postoji: ništa se ne dodaje", async () => {
    const id = await createBundle();
    await Article.updateOne({ _id: ids.art }, { $set: { quantity: 1 } });
    const res = await as(admin).post(`/api/bundles/${id}/charge`, { patientId });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Gaza \(potrebno 3, ima 1\)/);
    assert.equal((await items()).length, 0, "ništa nije dodato");
    assert.equal((await Medicine.findById(ids.med).lean())?.quantity, 10, "stanje leka nije dirano");

    await Article.updateOne({ _id: ids.art }, { $set: { quantity: 10 } });
    await ExtraCost.deleteOne({ _id: ids.cost });
    const gone = await as(admin).post(`/api/bundles/${id}/charge`, { patientId });
    assert.equal(gone.status, 409);
    assert.match(gone.body.message, /više ne postoji: Prevoz/);
    assert.equal((await items()).length, 0);
  });
});
