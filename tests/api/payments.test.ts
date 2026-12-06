// Plaćanje specifikacije: onlajn plaćanje preko provajdera (probni provajder), potpisana potvrda,
// idempotentnost, provera iznosa, obaveštenje upravi i ručno označavanje uplate prenosom.
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Specification from "../../models/Specification.js";
import SpecPayment from "../../models/SpecPayment.js";
import Notification from "../../models/Notification.js";
import { mockSignature } from "../../services/payments/mockProvider.js";
import { DAY_MS, authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let nurse: UserDoc;
let specId: string;
let token: string;

const snapshot = (totalRSD = 112320) => ({
  patientName: "Petar Petrović",
  startDate: "2026-11-01",
  endDate: "2026-11-30",
  items: [{ formattedName: "Pavlon", amount: 2, price: 500 }],
  totalRSD,
  facility: { name: "Dom", bankAccount: "845-0000000404849-87" },
});

beforeEach(async () => {
  process.env.PAYMENT_PROVIDER = "mock";
  admin = await createUser("admin");
  nurse = await createUser("nurse");
  const patient = await createPatient();
  const spec = await Specification.create({ patientId: patient._id, startDate: new Date(Date.now() - 10 * DAY_MS), endDate: new Date(Date.now() + 19 * DAY_MS), items: [], totalPrice: 0 });
  specId = String(spec._id);
  const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
  token = share.body.share.url.split("/s/")[1];
});

afterEach(() => {
  delete process.env.PAYMENT_PROVIDER;
});

/** Potvrda kao od provajdera (potpisana) */
const webhook = (body: object, sign = true) =>
  request(app)
    .post("/api/payments/webhook/mock")
    .set("x-mock-signature", sign ? mockSignature(JSON.stringify(body)) : "lose")
    .send(body);

async function checkout() {
  const res = await request(app).post(`/api/public/spec/${token}/checkout`);
  assert.equal(res.status, 200, res.body.message);
  const ref = (await SpecPayment.findOne({ status: "pending" }).lean())!.providerRef!;
  return { res, ref };
}

describe("onlajn plaćanje (probni provajder)", () => {
  test("pregled javlja da se može platiti karticom; plaćanje: pending → paid, obaveštenje upravi", async () => {
    const view = await request(app).get(`/api/public/spec/${token}`);
    assert.equal(view.body.cardPayments, "karticom (probno)");
    assert.equal(view.body.payment.status, "unpaid");

    const { res, ref } = await checkout();
    assert.match(res.body.redirectUrl, /\/api\/payments\/mock\/mock_/);
    const pending = await SpecPayment.findOne({ providerRef: ref }).lean();
    assert.equal(pending?.amountRSD, 112320, "iznos je iz snimka na serveru");
    assert.equal((await request(app).get(`/api/public/spec/${token}/payment`)).body.payment.status, "pending");

    assert.equal((await webhook({ providerRef: ref, status: "paid", amountRSD: 112320 })).status, 200);
    const status = (await request(app).get(`/api/public/spec/${token}/payment`)).body.payment;
    assert.equal(status.status, "paid");
    assert.equal(status.method, "card");
    const notes = await Notification.find({ type: "specification" }).lean();
    assert.equal(notes.length, 1, "samo uprava (admin), ne sestra");
    assert.equal(String(notes[0]!.userId), String(admin._id));
    assert.match(notes[0]!.message, /Plaćeno 112\.320,00 RSD karticom/);

    // Ponovljena potvrda ne pravi novu uplatu ni novo obaveštenje
    assert.equal((await webhook({ providerRef: ref, status: "paid", amountRSD: 112320 })).status, 200);
    assert.equal(await Notification.countDocuments({ type: "specification" }), 1);
    // Već plaćeno: novo plaćanje se ne pokreće
    assert.equal((await request(app).post(`/api/public/spec/${token}/checkout`)).status, 409);
    void nurse;
  });

  test("odbija nepotpisanu potvrdu i iznos koji se ne slaže", async () => {
    const { ref } = await checkout();
    assert.equal((await webhook({ providerRef: ref, status: "paid", amountRSD: 112320 }, false)).status, 400);
    assert.equal((await SpecPayment.findOne({ providerRef: ref }).lean())?.status, "pending");

    assert.equal((await webhook({ providerRef: ref, status: "paid", amountRSD: 1 })).status, 200);
    const p = await SpecPayment.findOne({ providerRef: ref }).lean();
    assert.equal(p?.status, "failed");
    assert.match(p!.note, /Iznos se ne slaže/);
    assert.equal((await request(app).get(`/api/public/spec/${token}/payment`)).body.payment.status, "unpaid");
    assert.equal((await webhook({ providerRef: "nepostoji", status: "paid", amountRSD: 1 })).status, 404);
  });

  test("probna stranica plaćanja: Plati vraća na stranicu za pregled i beleži uplatu", async () => {
    const { res, ref } = await checkout();
    const path = new URL(res.body.redirectUrl).pathname;
    const page = await request(app).get(path);
    assert.equal(page.status, 200);
    assert.match(page.text, /PROBNO/);
    const done = await request(app).post(path).type("form").send({ result: "paid" });
    assert.equal(done.status, 303);
    assert.match(done.headers.location!, new RegExp(`/s/${token}\\?placanje=uspeh$`));
    assert.equal((await SpecPayment.findOne({ providerRef: ref }).lean())?.status, "paid");
  });

  test("bez podešenog provajdera nema plaćanja karticom ni probne stranice", async () => {
    delete process.env.PAYMENT_PROVIDER;
    assert.equal((await request(app).get(`/api/public/spec/${token}`)).body.cardPayments, null);
    assert.equal((await request(app).post(`/api/public/spec/${token}/checkout`)).status, 503);
    assert.equal((await webhook({ providerRef: "x", status: "paid", amountRSD: 1 })).status, 404);
  });

  test("probni provajder se nikad ne uključuje u produkciji", async () => {
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      assert.equal((await request(app).post(`/api/public/spec/${token}/checkout`)).status, 503);
    } finally {
      process.env.NODE_ENV = env;
    }
  });
});

describe("uplata prenosom (uprava označava)", () => {
  test("označi kao plaćeno, poništi; samo uprava; bez duplih zapisa", async () => {
    const mark = (body: object, user = admin) => request(app).post(`/api/specification/${specId}/payment`).set(authHeader(user)).send(body);
    assert.equal((await mark({ paid: true, amountRSD: 112320 }, nurse)).status, 403);
    const res = await mark({ paid: true, amountRSD: 112320 });
    assert.equal(res.status, 200);
    assert.equal(res.body.payment.status, "paid");
    assert.equal(res.body.payment.method, "transfer");
    // Ponovo "plaćeno" ne pravi dupli zapis
    await mark({ paid: true, amountRSD: 112320 });
    assert.equal(await SpecPayment.countDocuments({ status: "paid" }), 1);
    assert.equal((await request(app).get(`/api/public/spec/${token}`)).body.payment.status, "paid");

    const undo = await mark({ paid: false });
    assert.equal(undo.body.payment.status, "unpaid");
    const got = await request(app).get(`/api/specification/${specId}/payment`).set(authHeader(admin));
    assert.equal(got.body.history[0].status, "cancelled");
    assert.equal((await mark({ paid: "da" })).status, 400);
  });
});
