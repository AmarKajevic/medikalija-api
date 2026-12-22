// Početna strana socijalnog radnika (stanje dosijea svih korisnika) i pretraga po broju dosijea.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import SocialProfile from "../../models/SocialProfile.js";
import SocialDocument from "../../models/SocialDocument.js";
import SocialNote from "../../models/SocialNote.js";
import { authHeader, createPatient, createUser, DAY_MS, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let social: UserDoc;
let patient: Awaited<ReturnType<typeof createPatient>>;
beforeEach(async () => {
  social = await createUser("social-worker");
  patient = await createPatient({ name: "Milica", lastName: "Jovanović", admissionDate: new Date(Date.now() - 3 * DAY_MS) });
});
const get = (user: UserDoc, url: string) => request(app).get(url).set(authHeader(user));

describe("pregled dosijea", () => {
  test("vraća samo nazive popunjenih polja (bez vrednosti), oznake, aktivnosti i dokumente tekućeg boravka", async () => {
    await SocialProfile.create({ patient: patient._id, jmbg: "0101940715012", fatherName: "Jovanović Marko", contract: { roomType: "single", categories: [] } });
    await SocialDocument.create({ patient: patient._id, type: "intake", status: "final", date: new Date(), author: social._id });
    await SocialNote.create({ patient: patient._id, author: social._id, text: "Razgovor", date: new Date() });
    await createPatient({ name: "Otpušten", lastName: "Neko", admissionDate: new Date(Date.now() - 90 * DAY_MS), dischargeDate: new Date(Date.now() - DAY_MS) });

    const res = await get(social, "/api/social/overview");
    assert.equal(res.status, 200, res.body.message);
    assert.equal(res.body.overview.length, 1, "samo korisnici na smeštaju");
    const row = res.body.overview[0];
    assert.equal(row.patientId, String(patient._id));
    assert.ok(row.filled.includes("jmbg") && row.filled.includes("ime_roditelja"), "ime roditelja se izvodi iz imena oca");
    assert.ok(!row.filled.includes("broj_licne_karte"));
    assert.ok(!JSON.stringify(row).includes("0101940715012"), "vrednosti ne napuštaju server");
    assert.equal(row.flags.soba_1, true);
    assert.equal(row.activities, 1);
    assert.deepEqual(row.documents.map((d: { type: string; status: string }) => [d.type, d.status]), [["intake", "final"]]);
  });

  test("negovateljica nema pristup", async () => {
    assert.equal((await get(await createUser("caregiver"), "/api/social/overview")).status, 403);
  });
});

describe("pretraga po broju dosijea", () => {
  test("socijalni radnik nalazi korisnika po broju dosijea", async () => {
    await SocialProfile.create({ patient: patient._id, dossierNumber: "112/2026" });
    const res = await get(social, `/api/search?q=${encodeURIComponent("112/")}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.results.map((r: { name: string }) => r.name), ["Milica Jovanović"]);
  });
});
