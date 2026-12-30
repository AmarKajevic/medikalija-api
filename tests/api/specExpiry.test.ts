// Specifikacije koje ističu: prioritetni korisnici na početnoj i obaveštenje upravi 5 dana ranije.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Notification from "../../models/Notification.js";
import Specification from "../../models/Specification.js";
import { authHeader, createPatient, createUser, DAY_MS, useTestDatabase, type UserDoc } from "../helpers/setup.js";
import { today } from "../../utils/dateUtils.js";
import { listExpiringSpecifications, notifyExpiringSpecifications, resetExpiryCheck } from "../../services/specExpiry.js";

useTestDatabase();

let admin: UserDoc;
let mainNurse: UserDoc;
let nurse: UserDoc;

beforeEach(async () => {
  admin = await createUser("admin");
  mainNurse = await createUser("main-nurse");
  nurse = await createUser("nurse");
  resetExpiryCheck();
});

const day = (offset: number) => new Date(today().getTime() + offset * DAY_MS);

/** Korisnik čiji se tekući period (30 dana od prijema) završava za `daysLeft` dana */
async function patientEndingIn(daysLeft: number, name = "Petar") {
  const patient = await createPatient({ name, admissionDate: day(daysLeft - 29) });
  await Specification.create({ patientId: patient._id, startDate: day(daysLeft - 29), endDate: day(daysLeft), items: [], totalPrice: 1200 });
  return patient;
}

describe("specifikacije koje ističu", () => {
  test("prioritet: tekući period ističe za ≤5 dana; dalji periodi i otpušteni se ne prikazuju", async () => {
    await patientEndingIn(3, "Milica");
    await patientEndingIn(1, "Stevan");
    await patientEndingIn(12, "Jovan");
    const gone = await patientEndingIn(1, "Ana");
    await gone.updateOne({ dischargeDate: day(-1) });

    const list = await listExpiringSpecifications();
    assert.deepEqual(list.map((e) => [e.name, e.daysLeft]), [["Stevan", 1], ["Milica", 3]]);
    assert.equal(list[1]!.totalPrice, 1200);
  });

  test("zastarela oznaka 'aktivan' ne pravi lažno 'isteklo': rok je po kalendaru", async () => {
    // Prijem pre 57 dana: tekući period je drugi (ističe za 2 dana), a aktivnim je ostao prvi
    const patient = await createPatient({ name: "Vera", admissionDate: day(-57) });
    await Specification.create({ patientId: patient._id, startDate: day(-57), endDate: day(-28), isActive: true, items: [], totalPrice: 0 });
    const list = await listExpiringSpecifications();
    assert.deepEqual(list.map((e) => [e.name, e.daysLeft]), [["Vera", 2]]);
  });

  test("lokalni server (van produkcije) ne upisuje obaveštenja", async () => {
    await patientEndingIn(2, "Milica");
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    try {
      assert.equal(await notifyExpiringSpecifications({ force: true }), 0);
    } finally {
      process.env.NODE_ENV = env;
    }
    assert.equal(await Notification.countDocuments(), 0);
  });

  test("nov korisnik bez zapisa perioda: rok se računa po prijemu, bez upisa u specifikacije", async () => {
    await createPatient({ name: "Nada", admissionDate: day(-27) }); // period 30 dana → ističe za 2 dana
    const list = await listExpiringSpecifications();
    assert.equal(list.length, 1);
    assert.equal(list[0]!.daysLeft, 2);
    assert.equal(list[0]!.specificationId, null);
    assert.equal(await Specification.countDocuments(), 0);
  });

  test("obaveštenje stiže svakome iz uprave, jednom po periodu, sa vezom ka korisniku", async () => {
    const patient = await patientEndingIn(4, "Milica");
    assert.equal(await notifyExpiringSpecifications({ force: true }), 2);
    assert.equal(await notifyExpiringSpecifications({ force: true }), 0);

    const sent = await Notification.find().lean();
    assert.deepEqual(sent.map((n) => String(n.userId)).sort(), [String(admin._id), String(mainNurse._id)].sort());
    assert.equal(String(sent[0]!.patientId), String(patient._id));
    assert.match(sent[0]!.message, /Specifikacija za Milica Petrović ističe za 4 dana/);
    assert.equal(await Notification.countDocuments({ userId: nurse._id }), 0);
  });

  test("početna uprave: lista prioriteta, aktivnosti osoblja i obaveštenja", async () => {
    await patientEndingIn(0, "Milica");
    const res = await request(app).get("/api/dashboard/stats").set(authHeader(admin));
    assert.equal(res.status, 200);
    assert.equal(res.body.stats.expiringSpecifications.length, 1);
    assert.equal(res.body.stats.expiringSpecifications[0].daysLeft, 0);
    assert.equal(res.body.stats.expiryWarningDays, 5);
    assert.ok(Array.isArray(res.body.stats.staffActivity));

    const notes = await request(app).get("/api/notifications").set(authHeader(admin));
    assert.equal(notes.body.notifications.length, 1);
    assert.match(notes.body.notifications[0].message, /ističe danas/);

    // Sestra ne dobija ni listu ni obaveštenje
    const personal = await request(app).get("/api/dashboard/stats").set(authHeader(nurse));
    assert.equal(personal.body.stats.expiringSpecifications, undefined);
  });

  test("tuđe obaveštenje ne može da se označi kao pročitano", async () => {
    const note = await Notification.create({ userId: admin._id, type: "specification", message: "x" });
    await request(app).put(`/api/notifications/${note._id}/read`).set(authHeader(nurse));
    assert.equal((await Notification.findById(note._id))!.isRead, false);
    await request(app).put(`/api/notifications/${note._id}/read`).set(authHeader(admin));
    assert.equal((await Notification.findById(note._id))!.isRead, true);
  });
});
