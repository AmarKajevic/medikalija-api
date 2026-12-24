// Kuhinja: izdavanje lekova i potrošnog materijala sa stanja doma (bez korisnika i specifikacije).
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Medicine from "../../models/Medicine.js";
import Article from "../../models/Articles.js";
import Specification from "../../models/Specification.js";
import AuditLog from "../../models/AuditLog.js";
import { authHeader, createUser, must, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let mainNurse: UserDoc;
let nurse: UserDoc;

beforeEach(async () => {
  admin = await createUser("admin");
  mainNurse = await createUser("main-nurse");
  nurse = await createUser("nurse");
});

const as = (user: UserDoc) => ({
  get: (url: string) => request(app).get(url).set(authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set(authHeader(user)).send(body),
  del: (url: string) => request(app).delete(url).set(authHeader(user)),
});

describe("kuhinja: izdavanje sa stanja", () => {
  test("potrošni materijal se skida sa stanja, pakovanja se preračunaju, nema specifikacije", async () => {
    const gloves = await Article.create({ name: "Rukavice", price: 12, quantity: 100, unitsPerPackage: 50, packageCount: 2 });
    const res = await as(admin).post("/api/stock-issues", { kind: "article", itemId: gloves._id, amount: "30", note: "za podelu obroka" });
    assert.equal(res.status, 201, res.body.message);
    assert.equal(res.body.issue.name, "Rukavice");
    assert.equal(res.body.issue.unitPrice, 12);
    const after = must(await Article.findById(gloves._id));
    assert.equal(after.quantity, 70);
    assert.equal(after.packageCount, 1);
    assert.equal(await Specification.countDocuments(), 0);

    const list = await as(admin).get("/api/stock-issues");
    assert.equal(list.status, 200);
    assert.equal(list.body.issues.length, 1);
    assert.equal(list.body.issues[0].note, "za podelu obroka");
    assert.equal(list.body.issues[0].createdBy.name, admin.name);

    // Zapis u aktivnostima osoblja
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(await AuditLog.exists({ summary: /Izdato kuhinji/ }));
  });

  test("lek: decimalna količina; nedovoljno na stanju → 400 i stanje ostaje", async () => {
    const med = await Medicine.create({ name: "Kalcijum", pricePerUnit: 5, quantity: 10 });
    assert.equal((await as(mainNurse).post("/api/stock-issues", { kind: "medicine", itemId: med._id, amount: "2,5" })).status, 201);
    assert.equal(must(await Medicine.findById(med._id)).quantity, 7.5);
    const tooMuch = await as(admin).post("/api/stock-issues", { kind: "medicine", itemId: med._id, amount: 8 });
    assert.equal(tooMuch.status, 400);
    assert.match(tooMuch.body.message, /Nedovoljno leka/);
    assert.equal(must(await Medicine.findById(med._id)).quantity, 7.5);
  });

  test("poništavanje vraća količinu na stanje", async () => {
    const art = await Article.create({ name: "Kese", price: 3, quantity: 20 });
    const { body } = await as(admin).post("/api/stock-issues", { kind: "article", itemId: art._id, amount: 5 });
    const del = await as(admin).del(`/api/stock-issues/${body.issue._id}`);
    assert.equal(del.status, 200, del.body.message);
    assert.equal(must(await Article.findById(art._id)).quantity, 20);
    assert.equal((await as(admin).get("/api/stock-issues")).body.issues.length, 0);
    assert.equal((await as(admin).del(`/api/stock-issues/${body.issue._id}`)).status, 404);
  });

  test("neispravan unos i sestra → odbijeno", async () => {
    const art = await Article.create({ name: "Kese", price: 3, quantity: 20 });
    assert.equal((await as(admin).post("/api/stock-issues", { kind: "food", itemId: art._id, amount: 1 })).status, 400);
    assert.equal((await as(admin).post("/api/stock-issues", { kind: "article", itemId: art._id, amount: 0 })).status, 400);
    assert.equal((await as(admin).post("/api/stock-issues", { kind: "article", itemId: art._id, amount: 1, date: "2999-01-01" })).status, 400);
    assert.equal((await as(admin).post("/api/stock-issues", { kind: "medicine", itemId: art._id, amount: 1 })).status, 404);
    assert.equal((await as(nurse).post("/api/stock-issues", { kind: "article", itemId: art._id, amount: 1 })).status, 403);
    assert.equal((await as(nurse).get("/api/stock-issues")).status, 403);
    assert.equal(must(await Article.findById(art._id)).quantity, 20);
  });
});
