// Obrasci postupka smeštaja: podaci iz obrazaca u kartonu, stručni dokumenti po obrascima
// (prijemna procena, anamneza, procena, skala podrške, plan, ponovni pregled) i podaci za popunu.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import SocialProfile from "../../models/SocialProfile.js";
import Patient from "../../models/Patient.js";
import SocialDocument from "../../models/SocialDocument.js";
import { bandLevel, currentScale, scaleSummary, SCALE_ITEMS } from "../../services/social/supportScale.js";
import { genderWords } from "../../services/social/formFields.js";
import { authHeader, createPatient, createUser, DAY_MS, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let social: UserDoc;
let nurse: UserDoc;
let patient: Awaited<ReturnType<typeof createPatient>>;
beforeEach(async () => {
  social = await createUser("social-worker");
  nurse = await createUser("nurse");
  patient = await createPatient({ name: "Milica", lastName: "Jovanović", admissionDate: new Date(Date.now() - 3 * DAY_MS) });
});

const as = (user: UserDoc) => ({
  get: (url: string) => request(app).get(url).set(authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set(authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set(authHeader(user)).send(body),
  put: (url: string, body: object) => request(app).put(url).set(authHeader(user)).send(body),
});

describe("skala podrške", () => {
  test("metodologija: 4 = samostalno, stepen oblasti iz tabele zbira, dominantni = najniži", () => {
    // Tabela 8.7: ADL 6–9 I, 10–15 II, 16–20 III, 21–24 IV; mobilnost 2–3, 4–5, 6–7, 8
    const adl = [9, 15, 20, 24];
    assert.deepEqual([6, 9, 10, 15, 16, 20, 21, 24].map((n) => bandLevel(adl, n)), [1, 1, 2, 2, 3, 3, 4, 4]);
    assert.deepEqual([2, 3, 4, 5, 6, 7, 8].map((n) => bandLevel([3, 5, 7, 8], n)), [1, 1, 2, 2, 3, 3, 4]);
    assert.equal(SCALE_ITEMS.length, 25, "6 + 8 + 9 + 2 indikatora (bez radnog angažovanja)");
    assert.equal(SCALE_ITEMS.includes("work"), false);
    // IADL (8 stavki): granice [13, 20, 27, 32]
    assert.deepEqual([8, 13, 14, 20, 21, 27, 28, 32].map((n) => bandLevel([13, 20, 27, 32], n)), [1, 1, 2, 2, 3, 3, 4, 4]);

    // Primer II stepena iz priloga (K.B.), bez radnog angažovanja: ADL 11, IADL 21, SOC 36, M 4 → stepeni 2, 3, 4, 2 → dominantni II
    const set = (pairs: Record<string, number>) => Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, { now: v, expected: v }]));
    const kb = set({
      toilet: 2, hygiene: 2, dressing: 2, footwear: 1, meals: 2, medication: 2,
      transport: 2, services: 2, money: 4, shopping: 2, housekeeping: 2, cooking: 1, phone: 4, orientationSpace: 4,
      rules: 4, peers: 4, others: 4, family: 4, groups: 4, danger: 4, orientationTime: 4, communication: 4, aggression: 4,
      indoor: 2, outdoor: 2,
    });
    const s = scaleSummary(kb);
    assert.deepEqual(s.groups.map((g) => [g.now, g.levelNow]), [[11, 2], [21, 3], [36, 4], [4, 2]]);
    assert.equal(s.totalNow, 72);
    assert.equal(s.level, 2);

    // R+/R-: napredak i nazadovanje po stavci
    const r = scaleSummary({ ...kb, hygiene: { now: 2, expected: 4 }, toilet: { now: 2, expected: 1 } });
    assert.equal(r.plus, 2);
    assert.equal(r.minus, 1);

    // Nepotpuna oblast nema stepen, pa ni dominantni ne postoji
    assert.equal(scaleSummary({ ...kb, outdoor: { now: null, expected: null } }).level, 0);
    assert.equal(scaleSummary({}).level, 0);

    // Stari dokumenti (1 = samostalno) se čitaju preokrenuto
    assert.deepEqual(currentScale({ toilet: { now: 1, expected: 4 } }, 1), { toilet: { now: 4, expected: 1 } });
    assert.deepEqual(currentScale({ toilet: { now: 1, expected: 4 } }, 2), { toilet: { now: 1, expected: 4 } });
  });

  test("dokument sa starim ocenama (1 = samostalno) stiže u novoj skali", async () => {
    const social = await createUser("social-worker");
    const patient = await createPatient();
    await SocialDocument.create({ patient: patient._id, type: "support_scale", date: new Date("2026-01-10"), author: social._id, scale: { toilet: { now: 1, expected: 2 } } });
    const docs = (await as(social).get(`/api/social/documents?patientId=${patient._id}`)).body.documents;
    assert.deepEqual(docs[0].scale.toilet, { now: 4, expected: 3 });
    assert.equal(docs[0].scaleVersion, 2);
    assert.equal((await as(social).get(`/api/social/merge-data/${patient._id}`)).body.fields.sk_toilet_ts, "4");
  });

  test("rod reči za korisnika i potpisnika", () => {
    assert.equal(genderWords("k", "Ž").k_rodjen, "rođena");
    assert.equal(genderWords("k", "M").K_rodjen, "Rođen");
    assert.equal(genderWords("p", "").p_saglasan, "saglasan-a", "bez pola ostaje kao u obrascu");
  });
});

describe("karton: podaci iz obrazaca", () => {
  test("podnosilac, poreklo, ugovor i osnov prestanka se čuvaju i proveravaju", async () => {
    const res = await as(social).patch(`/api/social/profile/${patient._id}`, {
      profile: {
        sex: "Ž",
        fatherName: "Jovanović Marko",
        motherName: "Jovanović Ana",
        motherMaidenName: "Petrović",
        maidenName: "Ilić",
        spouse: { name: "Jovanović Petar", address: "Beograd" },
        requestDate: "2026-09-01",
        payerNote: "svojom penzijom + sin",
        applicant: { kind: "relative", name: "Stevan Jovanović", relation: "sin", sex: "M", idCardNumber: "012345678" },
        contract: { roomType: "double", categories: [1, 7, 7, 99], priceEUR: "900" },
        dischargeReason: 6,
      },
    });
    assert.equal(res.status, 200, res.body.message);
    const p = res.body.profile;
    assert.equal(p.applicant.name, "Stevan Jovanović");
    assert.deepEqual(p.contract.categories, [1, 7], "bez duplikata i nepostojećih kategorija");
    assert.equal(p.contract.priceEUR, 900);
    assert.equal((await as(social).patch(`/api/social/profile/${patient._id}`, { profile: { applicant: { kind: "x" } } })).status, 400);
    assert.equal((await as(social).patch(`/api/social/profile/${patient._id}`, { profile: { dischargeReason: 9 } })).status, 400);
    assert.equal((await as(social).patch(`/api/social/profile/${patient._id}`, { profile: { applicant: { jmbg: "123" } } })).status, 400);
  });

  test("podaci za obrasce: identitet, podnosilac, rod, oznake i stručni dokumenti", async () => {
    await as(social).patch(`/api/social/profile/${patient._id}`, {
      patient: { dateOfBirth: "1947-08-07" },
      profile: {
        sex: "Ž",
        parentName: "Marko",
        requestDate: "2026-09-01",
        applicant: { kind: "relative", name: "Stevan Jovanović", relation: "sin", sex: "M", idCardNumber: "012345678" },
        contract: { roomType: "single", categories: [3] },
        dischargeReason: 2,
      },
    });
    // Sve ocene 3 (ADL 18, IADL 24, SOC 27, M 6) → III stepen u svakoj oblasti → III
    const scale = Object.fromEntries(SCALE_ITEMS.map((k) => [k, { now: 3, expected: 4 }]));
    const created = await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "support_scale", date: "2026-09-05", scale, sections: { observations: "Saradljiva." } });
    assert.equal(created.status, 201, created.body.message);
    assert.equal(created.body.document.supportLevel, 3, "stepen se računa iz ocena");
    const fin = await as(social).post(`/api/social/documents/${created.body.document._id}/finalize`);
    assert.equal(fin.status, 200, fin.body.message);
    assert.equal((await SocialProfile.findOne({ patient: patient._id }))?.supportLevel, 3, "stepen prelazi u karton");
    const docUrl = `/api/social/documents/${created.body.document._id}`;
    assert.equal((await as(social).put(docUrl, { date: "2026-09-05", scale })).status, 409, "zaključen se ne menja direktno");

    // Izmena podataka: zaključen dokument se vraća u nacrt, ispravlja i ponovo zaključuje
    const other = await createUser("social-worker");
    assert.equal((await as(other).post(`${docUrl}/reopen`)).status, 403, "samo autor ili uprava");
    const reopened = await as(social).post(`${docUrl}/reopen`);
    assert.equal(reopened.status, 200, reopened.body.message);
    assert.equal(reopened.body.document.status, "draft");
    assert.equal(reopened.body.document.finalizedAt, null);
    assert.equal((await as(social).post(`${docUrl}/reopen`)).status, 409);
    const fixed = await as(social).put(docUrl, { date: "2026-09-05", scale, sections: { observations: "Saradljiva." } });
    assert.equal(fixed.status, 200, fixed.body.message);
    assert.equal((await as(social).post(`${docUrl}/finalize`)).status, 200);

    await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "intake", date: "2026-09-02", sections: { attitude: "Saglasna.", request: "stari deo" } });

    const data = (await as(social).get(`/api/social/merge-data/${patient._id}`)).body;
    const f = data.fields;
    assert.equal(f.prezime_roditelj_ime, "Jovanović (Marko) Milica");
    assert.equal(f.ime_prezime_akuz, "Milicu Jovanović");
    assert.equal(f.ime_prezime_dat, "Milici Jovanović");
    assert.equal(f.ime_prezime_gen, "Milice Jovanović");
    assert.equal(f.godina_rodjenja, "1947.");
    assert.equal(f.datum_zahteva, "01.09.2026.");
    assert.equal(f.datum_potpisa, f.datum_prijema, "bez datuma ugovora: datum prijema (ne današnji)");
    assert.equal(f.podnosilac, "Stevan Jovanović");
    assert.equal(f.podnosilac_lk, "012345678");
    assert.equal(f.k_rodjen, "rođena");
    assert.equal(f.p_saglasan, "saglasan", "potpisnik je sin");
    assert.equal(f.stepen, "3");
    assert.equal(f.sk_toilet_ts, "3");
    assert.equal(f.sk_work_oi, undefined, "radno angažovanje je izbačeno");
    assert.equal(f.sk_ukupno_ts, "75");
    assert.equal(f.sk_stepen_daily_ts, "3");
    assert.equal(f.sk_rplus, "25");
    assert.equal(f.sk_stepen, "3");
    assert.equal(f.sk_observations, "Saradljiva.");
    assert.equal(f.pp_attitude, "Saglasna.");
    assert.equal(f.pp_request, "stari deo", "raniji deo se ne gubi");
    assert.equal(data.flags.soba_1, true);
    assert.equal(data.flags.kat_3, true);
    assert.equal(data.flags.kat_4, false);
    assert.equal(data.flags.prestanak_2, true);
    assert.equal(data.flags.podnosilac_srodnik, true);
  });

  test("korisnik sam podnosi zahtev: potpisnik su njegovi podaci", async () => {
    await as(social).patch(`/api/social/profile/${patient._id}`, { profile: { sex: "Ž", idCardNumber: "999", applicant: { kind: "self" } } });
    const f = (await as(social).get(`/api/social/merge-data/${patient._id}`)).body.fields;
    assert.equal(f.podnosilac, "Milica Jovanović");
    assert.equal(f.podnosilac_lk, "999");
    assert.equal(f.p_saglasan, "saglasna");
  });

  test("obveznik ugovora: podnosilac, drugo lice ili nema obveznika", async () => {
    const merge = async () => (await as(social).get(`/api/social/merge-data/${patient._id}`)).body;
    const save = (profile: object) => as(social).patch(`/api/social/profile/${patient._id}`, { profile });

    // Podrazumevano: obveznik je podnosilac (srodnik)
    await save({ applicant: { kind: "relative", name: "Stevan Jovanović", idCardNumber: "012" } });
    let d = await merge();
    assert.equal(d.fields.obveznik, "Stevan Jovanović");
    assert.equal(d.fields.obveznik_ime, "Stevan");
    assert.equal(d.fields.obveznik_lk, "012");
    assert.equal(d.flags.obveznik_postoji, true);

    // Korisnik sam podnosi zahtev, a ugovor potpisuje ćerka kao obveznik
    const res = await save({
      applicant: { kind: "self" },
      obligor: { source: "other", name: "Jelena Petrović", relation: "ćerka", address: "Novi Sad", jmbg: "0101980715001", idCardNumber: "555", phone: "064 1" },
    });
    assert.equal(res.status, 200, res.body.message);
    d = await merge();
    assert.equal(d.fields.podnosilac, "Milica Jovanović", "podnosilac ostaje korisnik");
    assert.equal(d.fields.obveznik_prezime, "Petrović");
    assert.equal(d.fields.obveznik_jmbg, "0101980715001");
    assert.equal(d.fields.obveznik_adresa, "Novi Sad");
    assert.equal(d.flags.obveznik_postoji, true);

    // Bez obveznika: kolona u ugovoru ostaje prazna
    await save({ obligor: { source: "none" } });
    d = await merge();
    assert.equal(d.fields.obveznik, "");
    assert.equal(d.flags.obveznik_postoji, false);

    // Korisnik podnosi zahtev, obveznik "isti kao podnosilac" → nema obveznika
    await save({ obligor: { source: "" } });
    assert.equal((await merge()).flags.obveznik_postoji, false);

    assert.equal((await save({ obligor: { source: "x" } })).status, 400);
    assert.equal((await save({ obligor: { source: "other", jmbg: "12" } })).status, 400);
  });

  test("socijalno-zdravstveni podaci (obrazac 4) iz kartona; posle ponovnog prijema važe samo novi dokumenti", async () => {
    const save = (body: object) => as(social).patch(`/api/social/profile/${patient._id}`, body);
    const res = await save({
      profile: {
        guardian: { name: "Petrović Ana", address: "Novi Sad" },
        socialHealth: { date: "2026-09-05", mobility: "polupokretna", reasons: "potrebna nega", commission: "Saglasni." },
      },
    });
    assert.equal(res.status, 200, res.body.message);
    // Raniji list kao dokument dopunjuje samo ono čega nema u kartonu
    await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "anamnesis", date: "2026-09-01", sections: { mobility: "stari unos", family: "Ima sina." } });
    let f = (await as(social).get(`/api/social/merge-data/${patient._id}`)).body.fields;
    assert.equal(f.an_mobility, "polupokretna", "karton ima prednost");
    assert.equal(f.an_family, "Ima sina.");
    assert.equal(f.an_commission, "Saglasni.");
    assert.equal(f.an_datum, "05.09.2026.");
    assert.equal(f.staratelj_tekst, "Petrović Ana, Novi Sad");
    assert.equal((await save({ profile: { socialHealth: { date: "nije datum" } } })).status, 400);

    // Ponovni prijem: dokumenti i beleške ranijeg boravka se ne koriste
    await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "intake", date: "2025-06-01", sections: { attitude: "prošlo leto" } });
    await Patient.updateOne(
      { _id: patient._id },
      { $set: { previousStays: [{ admissionDate: new Date("2025-06-01T00:00:00Z"), dischargeDate: new Date("2025-08-31T00:00:00Z") }] } }
    );
    f = (await as(social).get(`/api/social/merge-data/${patient._id}`)).body.fields;
    assert.equal(f.pp_attitude ?? "", "", "prijemna procena iz ranijeg boravka se ne koristi");
    assert.equal(f.an_family, "Ima sina.", "list iz tekućeg boravka ostaje");
  });

  test("skala: ocene van 1–4 se odbijaju; zaključenje bez ocena nije moguće; sestra nema pristup", async () => {
    const bad = await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "support_scale", scale: { toilet: { now: 7 } } });
    assert.equal(bad.status, 400);
    const empty = await as(social).post("/api/social/documents", { patientId: String(patient._id), type: "support_scale" });
    assert.equal((await as(social).post(`/api/social/documents/${empty.body.document._id}/finalize`)).status, 400);
    assert.equal((await as(nurse).get(`/api/social/merge-data/${patient._id}`)).status, 403);
  });
});
