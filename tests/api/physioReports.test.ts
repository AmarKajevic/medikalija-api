// Izveštaj fizioterapeuta: nacrt vidi samo autor, potpis zaključava, prava pristupa, aktivnosti.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";
import { authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let physio: UserDoc;
let physio2: UserDoc;
let nurse: UserDoc;
let social: UserDoc;
let caregiver: UserDoc;
let patient: Awaited<ReturnType<typeof createPatient>>;

beforeEach(async () => {
  admin = await createUser("admin");
  physio = await createUser("physiotherapist");
  physio2 = await createUser("physiotherapist");
  nurse = await createUser("nurse");
  social = await createUser("social-worker");
  caregiver = await createUser("caregiver");
  patient = await createPatient();
});

const as = (u: UserDoc) => ({
  get: (url: string) => request(app).get(url).set(authHeader(u)),
  post: (url: string, body: object = {}) => request(app).post(url).set(authHeader(u)).send(body),
  put: (url: string, body: object = {}) => request(app).put(url).set(authHeader(u)).send(body),
  del: (url: string) => request(app).delete(url).set(authHeader(u)),
});
const report = { type: "initial", visitDate: "2026-11-20T09:00:00Z", diagnosis: "St. post fracturam colli femoris", findings: "Hod uz hodalicu, ograničena fleksija kuka.", mobility: "aid", pain: "6", goals: "Samostalan hod u sobi", therapy: "Kineziterapija 5x nedeljno" };

describe("izveštaj fizioterapeuta", () => {
  test("piše fizioterapeut; nacrt vidi samo autor; potpisan vide uprava, sestra i doktor", async () => {
    const created = await as(physio).post("/api/physio-reports", { ...report, patientId: String(patient._id) });
    assert.equal(created.status, 201, created.body.message);
    assert.equal(created.body.report.pain, 6);
    assert.equal(created.body.report.mobility, "aid");
    const id = created.body.report._id;

    assert.equal((await as(physio2).get(`/api/physio-reports/${id}`)).status, 404);
    assert.equal((await as(nurse).get(`/api/physio-reports?patientId=${patient._id}`)).body.reports.length, 0);
    assert.equal((await as(physio2).put(`/api/physio-reports/${id}`, report)).status, 403);

    assert.equal((await as(physio).post(`/api/physio-reports/${id}/sign`)).status, 200);
    assert.equal((await as(nurse).get(`/api/physio-reports?patientId=${patient._id}`)).body.reports.length, 1);
    assert.equal((await as(admin).get(`/api/physio-reports/${id}`)).status, 200);
    assert.equal((await as(physio).put(`/api/physio-reports/${id}`, report)).status, 409, "potpisan se ne menja");
    assert.equal((await as(physio).del(`/api/physio-reports/${id}`)).status, 409);

    const activity = (await as(admin).get("/api/activity?from=2026-01-01T00:00:00Z")).body.activity as Array<{ kind: string; title: string }>;
    assert.ok(activity.some((a) => a.kind === "physioReport" && a.title === "Prijemni izveštaj fizioterapeuta"));
  });

  test("socijalni radnik i negovateljica nemaju pristup; sestra ne piše; provera unosa", async () => {
    assert.equal((await as(social).get("/api/physio-reports")).status, 403);
    assert.equal((await as(caregiver).get("/api/physio-reports")).status, 403);
    assert.equal((await as(nurse).post("/api/physio-reports", { ...report, patientId: String(patient._id) })).status, 403);
    assert.equal((await as(physio).post("/api/physio-reports", { ...report, patientId: String(patient._id), pain: 11 })).status, 400);
    assert.equal((await as(physio).post("/api/physio-reports", { ...report, patientId: String(patient._id), mobility: "leti" })).status, 400);
    const empty = await as(physio).post("/api/physio-reports", { type: "control", visitDate: "2026-11-20T09:00:00Z", patientId: String(patient._id) });
    assert.equal((await as(physio).post(`/api/physio-reports/${empty.body.report._id}/sign`)).status, 400, "prazan se ne potpisuje");
    assert.equal((await as(physio).del(`/api/physio-reports/${empty.body.report._id}`)).status, 200);
  });
});
