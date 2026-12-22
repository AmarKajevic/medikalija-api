// Šablon specifikacije, link za pregled na mreži (QR) i slanje specifikacije mejlom.
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import nodemailer from "nodemailer";
import app from "../../app.js";
import Specification from "../../models/Specification.js";
import SpecShare from "../../models/SpecShare.js";
import SocialProfile from "../../models/SocialProfile.js";
import AuditLog from "../../models/AuditLog.js";
import { setMailTransport } from "../../utils/mailer.js";
import { settleActivityLog } from "../../services/activityLog.js";
import { DEFAULT_SPEC_TEMPLATE, SECTION_KEYS, normalizeTemplate } from "../../services/specTemplate.js";
import { DAY_MS, authHeader, createPatient, createUser, useTestDatabase, type UserDoc } from "../helpers/setup.js";

useTestDatabase();

let admin: UserDoc;
let nurse: UserDoc;
let specId: string;
let patientId: string;

beforeEach(async () => {
  admin = await createUser("admin");
  nurse = await createUser("nurse");
  const patient = await createPatient();
  patientId = String(patient._id);
  const spec = await Specification.create({ patientId: patient._id, startDate: new Date(Date.now() - 10 * DAY_MS), endDate: new Date(Date.now() + 19 * DAY_MS), items: [], totalPrice: 0 });
  specId = String(spec._id);
});

const snapshot = (extra: Record<string, unknown> = {}) => ({
  patientName: "Petar Petrović",
  startDate: "2026-11-01",
  endDate: "2026-11-30",
  items: [{ formattedName: "Pavlon", amount: 2, price: 500 }],
  totalRSD: 500,
  facility: { name: "Dom", logo: "data:image/png;base64,AAAA" },
  mode: "download",
  ...extra,
});

describe("šablon specifikacije", () => {
  test("podrazumevani šablon sadrži sve delove", async () => {
    const res = await request(app).get("/api/settings/spec-template").set(authHeader(nurse));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.template.sections.map((s: { key: string }) => s.key), [...SECTION_KEYS]);
    assert.equal(res.body.template.accentColor, DEFAULT_SPEC_TEMPLATE.accentColor);
  });

  test("admin menja redosled, uključenost, naslove i boju; nedostajući delovi idu na kraj isključeni", async () => {
    const res = await request(app)
      .put("/api/settings/spec-template")
      .set(authHeader(admin))
      .send({
        sections: [
          { key: "totals", enabled: true, title: "  Ukupno za uplatu  " },
          { key: "header", enabled: true, title: "" },
          { key: "items", enabled: false, title: "Stavke" },
        ],
        accentColor: "#0072B2",
        fontSize: 10,
        texts: { legalNote: "Ustanova nije u sistemu PDV-a." },
      });
    assert.equal(res.status, 200);
    const t = res.body.template;
    assert.deepEqual(
      t.sections.slice(0, 3).map(({ parts: _p, ...rest }: { parts: unknown }) => rest),
      [
        { key: "totals", enabled: true, title: "Ukupno za uplatu", width: "full", align: "left" },
        { key: "header", enabled: true, title: "", width: "full", align: "left" },
        { key: "items", enabled: false, title: "Stavke", width: "full", align: "left" },
      ]
    );
    assert.equal(t.sections.length, SECTION_KEYS.length);
    assert.ok(t.sections.slice(3).every((s: { enabled: boolean }) => !s.enabled));
    assert.equal(t.accentColor, "#0072b2");
    assert.equal(t.texts.legalNote, "Ustanova nije u sistemu PDV-a.");
    assert.equal(t.texts.signatureLeft, DEFAULT_SPEC_TEMPLATE.texts.signatureLeft);

    const again = await request(app).get("/api/settings/spec-template").set(authHeader(nurse));
    assert.deepEqual(again.body.template, t);

    const reset = await request(app).delete("/api/settings/spec-template").set(authHeader(admin));
    assert.deepEqual(reset.body.template, DEFAULT_SPEC_TEMPLATE);
  });

  test("dodatna polja, širina, poravnanje i stil; stari šablon zadržava poravnanje zaglavlja", async () => {
    const res = await request(app)
      .put("/api/settings/spec-template")
      .set(authHeader(admin))
      .send({
        sections: [
          { key: "header", enabled: true, width: "half" },
          { key: "custom-a1", kind: "text", title: "Broj", text: "  Datum: {datum}  ", width: "half", align: "right", boxed: true },
          { key: "custom-b2", kind: "space", width: "third" },
          { key: "qr", width: "twoThirds" },
        ],
        style: { header: "band", table: "striped", total: "highlight", titles: "caps" },
      });
    assert.equal(res.status, 200);
    const t = res.body.template;
    assert.deepEqual(t.sections[1], { key: "custom-a1", enabled: true, title: "Broj", width: "half", align: "right", kind: "text", text: "Datum: {datum}", boxed: true });
    assert.equal(t.sections[0].width, "half");
    assert.equal(t.sections[2].kind, "space");
    assert.equal(t.sections[3].width, "twoThirds");
    assert.equal(t.sections.length, SECTION_KEYS.length + 2);
    assert.deepEqual(t.style, { header: "band", table: "striped", total: "highlight", titles: "caps", stripe: false });

    const legacy = await request(app).put("/api/settings/spec-template").set(authHeader(admin)).send({ headerAlign: "center" });
    assert.equal(legacy.body.template.sections.find((s: { key: string }) => s.key === "header").align, "center");
    assert.equal(legacy.body.template.headerAlign, undefined);
  });

  test("elementi delova: redosled, tekst, dodatni red; stari tekstovi postaju elementi", async () => {
    const res = await request(app)
      .put("/api/settings/spec-template")
      .set(authHeader(admin))
      .send({
        sections: [
          {
            key: "header",
            parts: [
              { key: "name", text: "  DOM {ustanova} ", size: "large", bold: true },
              { key: "line-x1", text: "Žiro: {racun}", color: "accent" },
              { key: "logo", enabled: false, text: "ignorisano" },
            ],
          },
          { key: "totals", parts: [{ key: "grand", enabled: false, text: "ZA UPLATU" }] },
        ],
        texts: { paymentInstructions: "Uplata do 10. u mesecu", signatureRight: "Direktor", responsiblePerson: "Petar Petrović" },
      });
    assert.equal(res.status, 200);
    const t = res.body.template;
    const header = t.sections[0].parts;
    assert.deepEqual(header.slice(0, 3).map((p: { key: string }) => p.key), ["name", "line-x1", "logo"]);
    assert.equal(header[0].text, "DOM {ustanova}");
    assert.equal(header[1].color, "accent");
    assert.equal(header[2].enabled, false);
    assert.equal(header[2].text, "");
    assert.ok(header.some((p: { key: string }) => p.key === "subtitle"), "nedostajući elementi se dopunjuju");
    const grand = t.sections[1].parts.find((p: { key: string }) => p.key === "grand");
    assert.equal(grand.enabled, true, "ukupno za uplatu se ne može isključiti");
    assert.equal(grand.text, "ZA UPLATU");
    // Stari tekstovi (uputstvo, potpisi) kao početni tekst elemenata
    const payment = t.sections.find((s: { key: string }) => s.key === "payment").parts;
    assert.equal(payment.find((p: { key: string }) => p.key === "instructions").text, "Uplata do 10. u mesecu");
    const sigs = t.sections.find((s: { key: string }) => s.key === "signatures").parts;
    assert.equal(sigs.find((p: { key: string }) => p.key === "right").text, "Direktor\nPetar Petrović");

    const put = (body: object) => request(app).put("/api/settings/spec-template").set(authHeader(admin)).send(body);
    assert.equal((await put({ sections: [{ key: "header", parts: [{ key: "hack" }] }] })).status, 400);
    assert.equal((await put({ sections: [{ key: "items", parts: [{ key: "line-a1" }] }] })).status, 400, "tabele nemaju dodatne redove");
    assert.equal((await put({ sections: [{ key: "header", parts: [{ key: "name", size: "huge" }] }] })).status, 400);
    assert.equal((await put({ sections: [{ key: "header", parts: [{ key: "name", text: "x".repeat(600) }] }] })).status, 400);
  });

  test("dugme Plati uz QR kod i novi stilovi; stari oblik QR podešavanja se prevodi", async () => {
    const put = (body: object) => request(app).put("/api/settings/spec-template").set(authHeader(admin)).send(body);
    const res = await put({ qr: { pay: false, paymentCode: " 289 ", purpose: "Smeštaj {korisnik}" }, style: { header: "card", table: "soft", total: "callout", titles: "bar", stripe: true } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.template.qr, { pay: false, paymentCode: "289", purpose: "Smeštaj {korisnik}" });
    assert.deepEqual(res.body.template.style, { header: "card", table: "soft", total: "callout", titles: "bar", stripe: true });
    assert.deepEqual(normalizeTemplate(null).qr, DEFAULT_SPEC_TEMPLATE.qr);
    assert.equal(normalizeTemplate({ qr: { mode: "link" } }).qr.pay, false);
    assert.equal(normalizeTemplate({ qr: { mode: "both" } }).qr.pay, true);
    // Stari elementi drugog QR koda se pri čitanju odbacuju
    const old = normalizeTemplate({ sections: [{ key: "qr", parts: [{ key: "code" }, { key: "pay" }, { key: "payCaption" }] }] });
    assert.deepEqual(old.sections[0]!.parts!.map((p) => p.key), ["code", "caption", "url"]);
    assert.equal((await put({ qr: { pay: "da" } })).status, 400);
    assert.equal((await put({ qr: { paymentCode: "22" } })).status, 400);
    assert.equal((await put({ qr: { purpose: "a|b" } })).status, 400);
    assert.equal((await put({ style: { stripe: "da" } })).status, 400);
  });

  test("odbija neispravne vrednosti i ne-administratore", async () => {
    const put = (body: object, user = admin) => request(app).put("/api/settings/spec-template").set(authHeader(user)).send(body);
    assert.equal((await put({ accentColor: "red" })).status, 400);
    assert.equal((await put({ fontSize: 30 })).status, 400);
    assert.equal((await put({ sections: [{ key: "hack" }] })).status, 400);
    assert.equal((await put({ sections: [{ key: "qr" }, { key: "qr" }] })).status, 400);
    assert.equal((await put({ texts: { footer: "x".repeat(500) } })).status, 400);
    assert.equal((await put({ shareDays: 0 })).status, 400);
    assert.equal((await put({ sections: [{ key: "items", width: "wide" }] })).status, 400);
    assert.equal((await put({ sections: [{ key: "custom-X!" }] })).status, 400);
    assert.equal((await put({ sections: [{ key: "custom-a", kind: "image" }] })).status, 400);
    assert.equal((await put({ sections: Array.from({ length: 13 }, (_, i) => ({ key: `custom-c${i}` })) })).status, 400);
    assert.equal((await put({ style: { table: "neon" } })).status, 400);
    assert.equal((await put({ fontSize: 10 }, nurse)).status, 403);
  });
});

describe("link za pregled na mreži", () => {
  test("isti dokument dobija isti link; javni pregled radi bez prijave i bez loga", async () => {
    const a = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    assert.equal(a.status, 201);
    assert.match(a.body.share.url, /\/s\/[A-Za-z0-9_-]{40,}$/);
    const b = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    assert.equal(b.body.share.url, a.body.share.url);
    const c = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot({ totalRSD: 600 }) });
    assert.notEqual(c.body.share.url, a.body.share.url);

    const token = a.body.share.url.split("/s/")[1];
    const stored = await SpecShare.findById(a.body.share.id).lean();
    assert.ok(stored && !JSON.stringify(stored).includes(token), "token se ne čuva u bazi");

    const view = await request(app).get(`/api/public/spec/${token}`);
    assert.equal(view.status, 200);
    assert.equal(view.body.snapshot.patientName, "Petar Petrović");
    assert.equal(view.body.snapshot.facility.logo, undefined);
    assert.equal(view.body.snapshot.mode, undefined);
    assert.equal(view.body.snapshot.template.accentColor, DEFAULT_SPEC_TEMPLATE.accentColor);
    assert.equal((await SpecShare.findById(a.body.share.id).lean())?.views, 1);

    assert.equal((await request(app).get(`/api/public/spec/${token.slice(0, -2)}xx`)).status, 404);
  });

  test("istekao i poništen link vraća 410", async () => {
    const a = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const token = a.body.share.url.split("/s/")[1];
    await SpecShare.updateOne({ _id: a.body.share.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await request(app).get(`/api/public/spec/${token}`)).status, 410);

    const b = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot({ totalRSD: 1 }) });
    const del = await request(app).delete(`/api/specification/${specId}/shares`).set(authHeader(admin));
    assert.equal(del.status, 200);
    assert.equal((await request(app).get(`/api/public/spec/${b.body.share.url.split("/s/")[1]}`)).status, 410);
  });

  test("traži prijavu, rukovodioca i ispravan sadržaj", async () => {
    assert.equal((await request(app).post(`/api/specification/${specId}/share`).send({ snapshot: snapshot() })).status, 401);
    assert.equal((await request(app).post(`/api/specification/${specId}/share`).set(authHeader(nurse)).send({ snapshot: snapshot() })).status, 403);
    assert.equal((await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: { items: [] } })).status, 400);
    assert.equal((await request(app).post(`/api/specification/507f1f77bcf86cd799439011/share`).set(authHeader(admin)).send({ snapshot: snapshot() })).status, 404);
  });
});

describe("slanje mejlom", () => {
  const sent: { to: string; subject: string; text: string; attachments?: { filename: string }[] }[] = [];
  beforeEach(() => {
    sent.length = 0;
    process.env.GMAIL_USER = "dom@example.com";
    process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const original = transport.sendMail.bind(transport);
    transport.sendMail = (async (mail: (typeof sent)[number]) => {
      sent.push(mail);
      return original(mail as never);
    }) as typeof transport.sendMail;
    setMailTransport(transport);
  });
  afterEach(() => {
    setMailTransport(null);
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
  });

  const PDF = Buffer.from("%PDF-1.4 test").toString("base64");

  test("adrese iz kartona: obveznik, podnosilac, kontakti i korisnik, bez duplikata", async () => {
    await SocialProfile.create({
      patient: patientId,
      email: "petar@example.com",
      obligor: { name: "Ana", relation: "ćerka", email: "ana@example.com" },
      applicant: { name: "Ana", email: "ANA@example.com" },
      contacts: [{ name: "Marko", relation: "sin", email: "marko@example.com" }, { name: "Bez mejla" }],
    });
    const res = await request(app).get(`/api/specification/${specId}/recipients`).set(authHeader(admin));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.recipients.map((r: { email: string }) => r.email), ["ana@example.com", "marko@example.com", "petar@example.com"]);
    assert.equal(res.body.recipients[0].role, "Obveznik ugovora (ćerka)");
    assert.equal(res.body.mailEnabled, true);
  });

  test("šalje PDF u prilogu i link svakom primaocu posebno, beleži u aktivnostima", async () => {
    const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const res = await request(app)
      .post(`/api/specification/${specId}/email`)
      .set(authHeader(admin))
      .send({ to: ["ana@example.com", "Marko@Example.com", "ana@example.com"], message: "Pozdrav iz doma", pdf: PDF, fileName: "specifikacija-Petar.pdf", shareId: share.body.share.id });
    assert.equal(res.status, 200, res.body.message);
    assert.equal(res.body.sent, 2);
    assert.deepEqual(sent.map((m) => m.to), ["ana@example.com", "marko@example.com"]);
    assert.equal(sent[0]!.attachments?.[0]?.filename, "specifikacija-Petar.pdf");
    assert.ok(sent[0]!.text.includes(share.body.share.url));
    assert.ok(sent[0]!.text.includes("Pozdrav iz doma"));

    await settleActivityLog();
    const log = await AuditLog.findOne({ action: "activity", summary: "Specifikacija poslata mejlom", patient: patientId }).lean();
    assert.ok(log, "radnja je u zapisniku");
  });

  test("isti mejl istoj adresi ne ide dva puta (dupli klik, ponovljen ili istovremen zahtev)", async () => {
    const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const send = (to: string[]) =>
      request(app).post(`/api/specification/${specId}/email`).set(authHeader(admin)).send({ to, pdf: PDF, fileName: "s.pdf", shareId: share.body.share.id });
    // Dva istovremena zahteva; Gmail adresa sa tačkom je isto sanduče
    const [a, b] = await Promise.all([send(["mila.milic@gmail.com", "milamilic@gmail.com"]), send(["MilaMilic@gmail.com"])]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(sent.length, 1, "samo jedan mejl");
    assert.equal(a.body.sent + b.body.sent, 1);
    assert.match((a.body.sent ? b : a).body.message, /već poslata pre manje od minut/);
    // Druga adresa i dalje prolazi
    const c = await send(["milamilic@gmail.com", "jova@example.com"]);
    assert.deepEqual([c.body.sent, c.body.skipped], [1, ["milamilic@gmail.com"]]);
    assert.equal(sent.length, 2);
  });

  test("neuspelo slanje ne blokira novi pokušaj", async () => {
    const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const send = () => request(app).post(`/api/specification/${specId}/email`).set(authHeader(admin)).send({ to: ["neuspeh@example.com"], pdf: PDF, shareId: share.body.share.id });
    const broken = nodemailer.createTransport({ jsonTransport: true });
    broken.sendMail = (async () => {
      throw new Error("server ne odgovara");
    }) as typeof broken.sendMail;
    setMailTransport(broken);
    assert.equal((await send()).status, 502);
    setMailTransport(null);
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const original = transport.sendMail.bind(transport);
    transport.sendMail = (async (mail: (typeof sent)[number]) => (sent.push(mail), original(mail as never))) as typeof transport.sendMail;
    setMailTransport(transport);
    const ok = await send();
    assert.equal(ok.status, 200);
    assert.equal(ok.body.sent, 1);
  });

  test("odbija neispravne adrese, prilog koji nije PDF i tuđ link", async () => {
    const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const send = (body: object) => request(app).post(`/api/specification/${specId}/email`).set(authHeader(admin)).send({ to: ["a@example.com"], pdf: PDF, shareId: share.body.share.id, ...body });
    assert.equal((await send({ to: [] })).status, 400);
    assert.equal((await send({ to: ["nije mejl"] })).status, 400);
    assert.equal((await send({ to: Array.from({ length: 11 }, (_, i) => `a${i}@example.com`) })).status, 400);
    assert.equal((await send({ pdf: Buffer.from("<html>").toString("base64") })).status, 400);
    assert.equal((await send({ shareId: "507f1f77bcf86cd799439011" })).status, 400);
    assert.equal(sent.length, 0);
  });

  test("bez podešenog mejla javlja da slanje nije moguće", async () => {
    delete process.env.GMAIL_USER;
    const share = await request(app).post(`/api/specification/${specId}/share`).set(authHeader(admin)).send({ snapshot: snapshot() });
    const res = await request(app).post(`/api/specification/${specId}/email`).set(authHeader(admin)).send({ to: ["a@example.com"], pdf: PDF, shareId: share.body.share.id });
    assert.equal(res.status, 503);
  });
});
