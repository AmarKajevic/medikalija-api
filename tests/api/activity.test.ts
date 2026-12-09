// Aktivnosti: šta je ko od osoblja dodao (unosi sestara, fizikalna terapija, učinak, direktni unosi uprave).
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import Medicine from "../../models/Medicine.js";
import Diagnosis from "../../models/Diagnosis.js";
import { authHeader, createPatient, createUser, DAY_MS, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let nurse: UserDoc;
let physio: UserDoc;
let patient: Awaited<ReturnType<typeof createPatient>>;

beforeEach(async () => {
  admin = await createUser("admin");
  nurse = await createUser("nurse");
  physio = await createUser("physiotherapist");
  patient = await createPatient();
});

const post = (user: UserDoc, entries: object[]) =>
  request(app).post("/api/nurse-entries").set(authHeader(user)).send({ patientId: String(patient._id), entries });
const activity = (q = "", user: UserDoc = admin) => request(app).get(`/api/activity${q}`).set(authHeader(user));

describe("aktivnosti osoblja", () => {
  test("prikazuje sve što je osoblje dodalo, sa statusom; prihvaćen unos se ne ponavlja", async () => {
    const med = await Medicine.create({ name: "Andol", pricePerUnit: 50, quantity: 10 });
    const nurseRes = await post(nurse, [{ type: "medicine", itemId: String(med._id), amount: 2, note: "posle ručka" }]);
    await request(app).post(`/api/nurse-entries/${nurseRes.body.entries[0]._id}/accept`).set(authHeader(admin)).expect(200);
    await post(physio, [
      { type: "physio", physioKind: "active" },
      { type: "physio", physioKind: "group", extra: true },
    ]).expect(201);
    await Diagnosis.create({ patient: patient._id, description: "Pritisak 130/80", createdBy: nurse._id });
    await post(admin, [{ type: "medicine", itemId: String(med._id), amount: 1 }]).expect(201);

    // Prihvatanje unosa se upisuje u zapisnik posle odgovora
    const { default: AuditLog } = await import("../../models/AuditLog.js");
    for (let i = 0; i < 50 && (await AuditLog.countDocuments({ action: "activity" })) < 1; i++) await new Promise((r) => setTimeout(r, 20));
    const res = await activity();
    assert.equal(res.status, 200, res.body.message);
    const rows = res.body.activity as Array<{ kind: string; status: string; title: string; detail: string; by: { role: string }; patient: { name: string } }>;
    const summary = rows.map((r) => `${r.by.role}:${r.kind}:${r.status}`).sort();
    assert.deepEqual(summary, [
      "admin:entries:log", // uprava je prihvatila unos sestre (zapisnik radnji)
      "admin:medicine:accepted", // uprava: unos se odmah primenjuje
      "nurse:medicine:accepted",
      "nurse:note:note",
      "physiotherapist:physio:logged", // redovna: samo zabeležena
      "physiotherapist:physio:pending", // vanredna: čeka odobrenje
    ]);
    const nurseRow = rows.find((r) => r.by.role === "nurse" && r.kind === "medicine")!;
    assert.equal(nurseRow.title, "Andol × 2");
    assert.equal(nurseRow.detail, "posle ručka");
    assert.equal(nurseRow.patient.name, "Petar");
  });

  test("filtrira po osobi i periodu", async () => {
    await Diagnosis.create({ patient: patient._id, description: "Danas", createdBy: nurse._id });
    await Diagnosis.create({ patient: patient._id, description: "Fizio", createdBy: physio._id });
    const old = await Diagnosis.create({ patient: patient._id, description: "Staro", createdBy: nurse._id });
    await Diagnosis.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 40 * DAY_MS) } });

    const mine = await activity(`?userId=${nurse._id}`);
    assert.deepEqual(mine.body.activity.map((r: { detail: string }) => r.detail), ["Danas"]); // podrazumevano poslednjih 30 dana

    const from = new Date(Date.now() - 60 * DAY_MS).toISOString();
    const all = await activity(`?userId=${nurse._id}&from=${from}`);
    assert.deepEqual(all.body.activity.map((r: { detail: string }) => r.detail), ["Danas", "Staro"]);
  });

  test("potpisan lekarski izveštaj je u aktivnostima; sestra vidi samo rad doktora", async () => {
    const doctor = await createUser("doctor");
    await Diagnosis.create({ patient: patient._id, description: "Pritisak 130/80", createdBy: nurse._id });
    const create = (body: object) =>
      request(app).post("/api/medical-reports").set(authHeader(doctor)).send({ patientId: String(patient._id), visitDate: new Date().toISOString(), findings: "Uredno", ...body });
    const signed = await create({ visitKinds: ["regular-visit", "lab-order"], diagnoses: [{ code: "I10", name: "Hipertenzija" }] });
    await request(app).post(`/api/medical-reports/${signed.body.report._id}/sign`).set(authHeader(doctor)).expect(200);
    await create({ visitKinds: ["therapy-change"] }); // nacrt se ne prikazuje

    const all = (await activity()).body.activity as Array<{ kind: string; title: string; detail: string }>;
    const medical = all.filter((r) => r.kind === "medical");
    assert.equal(medical.length, 1);
    assert.equal(medical[0]!.title, "Redovna vizita, Nalog za laboratoriju");
    assert.equal(medical[0]!.detail, "I10 Hipertenzija");
    assert.ok(all.some((r) => r.kind === "note"));

    const asNurse = await activity("", nurse);
    assert.equal(asNurse.status, 200);
    assert.deepEqual(asNurse.body.activity.map((r: { kind: string }) => r.kind), ["medical"]);
  });

  test("fizioterapeut nema pristup; neispravni parametri", async () => {
    assert.equal((await activity("", physio)).status, 403);
    assert.equal((await activity("?userId=x")).status, 400);
    assert.equal((await activity(`?from=${new Date().toISOString()}&to=${new Date(Date.now() - DAY_MS).toISOString()}`)).status, 400);
  });
});

describe("zapisnik svih radnji osoblja", () => {
  // Radnja se upisuje posle odgovora (ne usporava zahtev) — test sačeka upis
  const waitForLogs = async (n: number) => {
    const { default: AuditLog } = await import("../../models/AuditLog.js");
    for (let i = 0; i < 50 && (await AuditLog.countDocuments({ action: "activity" })) < n; i++) await new Promise((r) => setTimeout(r, 20));
  };

  test("novi korisnik, otpust, lek na stanju i kurs se vide u aktivnostima; sestra ih ne vidi", async () => {
    const created = await request(app).post("/api/patient/addPatient").set(authHeader(admin)).send({ name: "Zorka", lastName: "Zorić", admissionDate: "2026-11-01" });
    assert.equal(created.status, 201, created.body.message);
    const pid = created.body.patient._id;
    await request(app).patch(`/api/patient/${pid}/discharge`).set(authHeader(admin)).send({ dischargeDate: "2026-11-20" }).expect(200);
    await request(app).post("/api/medicine/add").set(authHeader(admin)).send({ name: "Brufen", pricePerUnit: 20, quantity: 10 }).expect(201);
    await request(app).put("/api/exchange-rates").set(authHeader(admin)).send({ lowerExchangeRate: 116, middleExchangeRate: 117 });
    await request(app).post("/api/medicine/add").set(authHeader(admin)).send({ name: "" }).expect(400); // neuspelo se ne beleži
    await waitForLogs(4);

    const rows = (await activity()).body.activity as Array<{ kind: string; title: string; detail: string; patient: { name: string } | null; by: { role: string } }>;
    const logs = rows.filter((r) => ["patients", "inventory", "settings"].includes(r.kind)).map((r) => `${r.kind}:${r.title}:${r.patient?.name ?? ""}:${r.detail}`).sort();
    assert.deepEqual(logs, [
      "inventory:Lek dodat na stanje::Brufen",
      "patients:Novi korisnik:Zorka:",
      "patients:Otpust korisnika:Zorka:",
      "settings:Izmenjen kurs evra::",
    ]);
    assert.ok(rows.every((r) => r.by.role === "admin" || r.kind === "medical"));

    const asNurse = await activity("", nurse);
    assert.equal(asNurse.body.activity.length, 0, "sestra vidi samo lekarske izveštaje");
  });

  test("opis radnje: poznate rute, preskočene i nove bez pravila", async () => {
    const { describeRequest } = await import("../../services/activityLog.js");
    const id = "64b000000000000000000000";
    assert.deepEqual(describeRequest("DELETE", `/api/specification/${id}/item/${id}`), { label: "Obrisana stavka specifikacije", category: "billing", ref: "spec", id });
    assert.equal(describeRequest("PUT", `/api/medical-reports/${id}`).label, null, "automatsko čuvanje nacrta se ne beleži");
    assert.equal(describeRequest("POST", "/api/auth/login").label, null);
    assert.equal(describeRequest("PUT", `/api/care-tasks/${id}`).label, "Izmenjena usluga nege u cenovniku");
    assert.equal(describeRequest("POST", "/api/analysis").label, "Nova analiza u cenovniku");
    assert.equal(describeRequest("POST", `/api/analysis/combination/addToPatient/${id}`).label, null, "analiza za korisnika se prikazuje iz svog zapisa");
    assert.equal(describeRequest("POST", `/api/social/documents/${id}/reopen`).label, "Otvoren zaključen dokument radi izmene");
    assert.equal(describeRequest("POST", `/api/nesto-novo/${id}`).label, "Izmena (POST /nesto-novo/…)");
  });

  test("cenovnik analiza: vrsta je Analize, naslov kaže da je menjan cenovnik; i stari zapisi", async () => {
    const { default: AuditLog } = await import("../../models/AuditLog.js");
    const added = await request(app).post("/api/analysis").set(authHeader(admin)).send({ name: "CRP", price: 900 });
    assert.ok(added.status < 300, added.body.message);
    const analysisId = added.body.analysis?._id ?? added.body._id ?? added.body.data?._id;
    assert.ok(analysisId, JSON.stringify(added.body).slice(0, 200));
    await request(app).delete(`/api/analysis/${analysisId}`).set(authHeader(admin)).expect(200);
    // Zapis iz ranije verzije (pre oblasti)
    await AuditLog.create({ action: "activity", user: admin._id, summary: "Dodata stavka: analiza", fields: ["catalog"], detail: "Glukoza" });
    await waitForLogs(3);

    const rows = (await activity()).body.activity as Array<{ kind: string; title: string; detail: string; area?: string }>;
    const catalog = rows.filter((r) => r.kind === "catalog").map((r) => `${r.area}:${r.title}:${r.detail}`).sort();
    assert.deepEqual(catalog, ["Analize:Nova analiza u cenovniku:CRP", "Analize:Nova analiza u cenovniku:Glukoza", "Analize:Obrisana analiza iz cenovnika:CRP"]);
  });

  test("usluge: tačan opis po vrsti, korisnik i kod odobravanja i obustave; obrisana stavka specifikacije ima naziv", async () => {
    const pid = String(patient._id);
    const opt = await request(app).post("/api/supplies/options").set(authHeader(admin)).send({ kind: "laundry", name: "Pranje", priceRSD: 2000 }).expect(201);
    const first = (await request(app).get(`/api/specification/${pid}`).set(authHeader(admin))).body.specification;
    const entry = await request(app)
      .post("/api/supplies/entries")
      .set(authHeader(admin))
      .send({ kind: "laundry", patientId: pid, optionId: opt.body.option._id, provider: "home", recurring: true, date: String(first.startDate).slice(0, 10) })
      .expect(201);
    await request(app).post(`/api/supplies/entries/${entry.body.entry._id}/stop`).set(authHeader(admin)).send({ endDate: String(first.endDate).slice(0, 10) }).expect(200);
    const spec = (await request(app).get(`/api/specification/${pid}`).set(authHeader(admin))).body.specification;
    const item = spec.items.find((i: { category: string }) => i.category === "laundry");
    await request(app).delete(`/api/specification/${spec._id}/item/${item._id}`).set(authHeader(admin)).expect(200);
    await waitForLogs(4);

    const rows = (await activity()).body.activity as Array<{ kind: string; title: string; detail: string; area?: string; patient: { name: string } | null }>;
    const show = (r: (typeof rows)[number]) => `${r.area ?? ""}|${r.title}|${r.detail}|${r.patient?.name ?? ""}`;
    const logs = rows.filter((r) => r.kind === "catalog" || r.kind === "billing").map(show);
    assert.ok(logs.includes("Perionica veša|Nova opcija u cenovniku|Pranje|"), logs.join(" | "));
    assert.ok(logs.includes("Perionica veša|Nova mesečna usluga — naplaćuje se svakog meseca|Pranje|Petar"), logs.join(" | "));
    assert.ok(logs.some((l) => /^Perionica veša\|Obustavljena mesečna usluga \(prestala \d{2}\.\d{2}\.\d{4}\.\)\|Pranje\|Petar$/.test(l)), logs.join(" | "));
    assert.ok(logs.includes("|Obrisana stavka specifikacije|Perionica veša — Pranje|Petar"), logs.join(" | "));
  });
});
