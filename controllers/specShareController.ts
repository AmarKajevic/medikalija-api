// Deljenje specifikacije: link za pregled na mreži (QR kod u PDF-u) i slanje PDF-a mejlom.
//
// Token linka se ne čuva: izvodi se iz id-a zapisa i tajnog ključa (HMAC), a u bazi je samo
// njegov SHA-256 heš. Tako isti dokument dobija isti link pri ponovnom preuzimanju PDF-a,
// a curenje baze ne otkriva važeće linkove. Link ističe (trajanje iz šablona) i može da se poništi.
import crypto from "node:crypto";
import type { Request, Response } from "express";
import mongoose from "mongoose";
import SpecShare from "../models/SpecShare.js";
import Specification from "../models/Specification.js";
import Patient from "../models/Patient.js";
import SocialProfile from "../models/SocialProfile.js";
import GlobalSetting, { DEFAULT_FACILITY, FACILITY_FIELDS } from "../models/GlobalSetting.js";
import { normalizeTemplate } from "../services/specTemplate.js";
import SpecPayment from "../models/SpecPayment.js";
import SpecEmailSend from "../models/SpecEmailSend.js";
import { paymentSummary } from "../services/payments/payments.js";
import { activeProvider } from "../services/payments/provider.js";
import { appUrl, hashToken } from "../services/auth/links.js";
import { requireSecret } from "../utils/env.js";
import { isMailEnabled, linkEmail, sendMail } from "../utils/mailer.js";
import { errorMessage } from "../utils/errors.js";

const MAX_SNAPSHOT = 300_000; // znakova JSON-a
const MAX_PDF_BYTES = 3_000_000;
const MAX_RECIPIENTS = 10;
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const DAY_MS = 86_400_000;

const tokenFor = (shareId: string) => crypto.createHmac("sha256", requireSecret("JWT_KEY")).update(`spec-share:${shareId}`).digest("base64url");
export const shareUrl = (token: string) => `${appUrl()}/s/${token}`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bad = (res: Response, message: string, status = 400) => res.status(status).json({ success: false, message });

/** Snimak dokumenta: samo podaci (JSON), bez loga (on se čita iz podešavanja pri pregledu). */
function cleanSnapshot(input: unknown): Record<string, unknown> | string {
  if (!isObj(input)) return "Nedostaje sadržaj specifikacije.";
  let json: string;
  try {
    json = JSON.stringify(input);
  } catch {
    return "Sadržaj specifikacije nije ispravan.";
  }
  if (json.length > MAX_SNAPSHOT) return "Specifikacija je prevelika za deljenje.";
  const snap = JSON.parse(json) as Record<string, unknown>;
  if (typeof snap.patientName !== "string" || !Array.isArray(snap.items) || snap.items.length > 1000) return "Sadržaj specifikacije nije ispravan.";
  delete snap.mode;
  delete snap.shareUrl;
  if (isObj(snap.facility)) {
    const f = snap.facility;
    snap.facility = Object.fromEntries(FACILITY_FIELDS.filter((k) => k !== "logo").map((k) => [k, typeof f[k] === "string" ? f[k] : ""]));
  }
  snap.template = normalizeTemplate(snap.template);
  return snap;
}

const stableHash = (v: unknown) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");

async function loadSpec(req: Request, res: Response) {
  const { id } = req.params;
  if (typeof id !== "string" || !mongoose.isValidObjectId(id)) {
    bad(res, "Neispravan id specifikacije.");
    return null;
  }
  const spec = await Specification.findById(id).select("patientId startDate endDate").lean();
  if (!spec) bad(res, "Specifikacija nije pronađena.", 404);
  return spec;
}

/** POST /api/specification/:id/share — link za pregled (isti dokument → isti link) */
export const createShare = async (req: Request, res: Response) => {
  try {
    const spec = await loadSpec(req, res);
    if (!spec) return;
    const snapshot = cleanSnapshot(req.body?.snapshot);
    if (typeof snapshot === "string") return bad(res, snapshot);
    const snapshotHash = stableHash(snapshot);
    const days = (snapshot.template as { shareDays: number }).shareDays;

    // Postojeći važeći link za isti dokument (bar još dan važenja)
    const existing = await SpecShare.findOne({
      specification: spec._id,
      snapshotHash,
      revokedAt: null,
      expiresAt: { $gt: new Date(Date.now() + DAY_MS) },
    })
      .sort({ expiresAt: -1 })
      .lean();
    if (existing) {
      const token = tokenFor(String(existing._id));
      // Ključ je u međuvremenu promenjen: stari link i dalje radi, ali novi se pravi ispod
      if (hashToken(token) === existing.tokenHash) {
        return res.json({ success: true, share: { id: existing._id, url: shareUrl(token), expiresAt: existing.expiresAt } });
      }
    }

    const _id = new mongoose.Types.ObjectId();
    const token = tokenFor(String(_id));
    const share = await SpecShare.create({
      _id,
      specification: spec._id,
      patient: spec.patientId,
      tokenHash: hashToken(token),
      snapshotHash,
      snapshot,
      expiresAt: new Date(Date.now() + days * DAY_MS),
      createdBy: req.user._id,
    });
    res.status(201).json({ success: true, share: { id: share._id, url: shareUrl(token), expiresAt: share.expiresAt } });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** DELETE /api/specification/:id/shares — poništava sve linkove za ovu specifikaciju */
export const revokeShares = async (req: Request, res: Response) => {
  try {
    const spec = await loadSpec(req, res);
    if (!spec) return;
    const r = await SpecShare.updateMany({ specification: spec._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    res.json({ success: true, revoked: r.modifiedCount, message: r.modifiedCount ? "Linkovi su poništeni." : "Nema aktivnih linkova." });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** GET /api/specification/:id/recipients — adrese iz kartona: korisnik, podnosilac, obveznik, kontakti */
export const getRecipients = async (req: Request, res: Response) => {
  try {
    const spec = await loadSpec(req, res);
    if (!spec) return;
    const [patient, profile] = await Promise.all([
      Patient.findById(spec.patientId).select("name lastName").lean(),
      SocialProfile.findOne({ patient: spec.patientId }).select("email applicant obligor contacts").lean(),
    ]);
    const list: { email: string; name: string; role: string }[] = [];
    const add = (email: unknown, name: unknown, role: string) => {
      const e = typeof email === "string" ? email.trim() : "";
      if (!e || !EMAIL.test(e) || list.some((r) => r.email.toLowerCase() === e.toLowerCase())) return;
      list.push({ email: e, name: typeof name === "string" ? name : "", role });
    };
    if (profile) {
      add(profile.obligor?.email, profile.obligor?.name, profile.obligor?.relation ? `Obveznik ugovora (${profile.obligor.relation})` : "Obveznik ugovora");
      add(profile.applicant?.email, profile.applicant?.name, profile.applicant?.relation ? `Podnosilac zahteva (${profile.applicant.relation})` : "Podnosilac zahteva");
      for (const c of profile.contacts ?? []) add(c.email, c.name, c.relation || "Kontakt");
      add(profile.email, patient ? `${patient.name} ${patient.lastName}` : "", "Korisnik");
    }
    res.json({ success: true, recipients: list, mailEnabled: isMailEnabled() });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** Isti mejl istoj adresi ne ide ponovo u ovom roku */
const RESEND_GUARD_MS = 60_000;

/** Gmail ne razlikuje tačke i "+oznaku" u adresi: ana.anic+dom@gmail.com i anaanic@gmail.com su isto sanduče */
export function mailboxKey(address: string) {
  const [local = "", domain = ""] = address.trim().toLowerCase().split("@");
  if (domain === "gmail.com" || domain === "googlemail.com") return `${local.split("+")[0]!.replace(/\./g, "")}@gmail.com`;
  return `${local}@${domain}`;
}

/**
 * Atomski "rezerviše" slanje: true ako sme da se pošalje (nije poslato u poslednjem minutu).
 * Dva istovremena zahteva ne mogu oba da prođu (jedinstven indeks).
 */
async function claimSend(specification: mongoose.Types.ObjectId, recipient: string) {
  const now = new Date();
  try {
    await SpecEmailSend.init();
    await SpecEmailSend.findOneAndUpdate(
      { specification, recipient, sentAt: { $lt: new Date(now.getTime() - RESEND_GUARD_MS) } },
      { $set: { sentAt: now, createdAt: now } },
      { upsert: true },
    );
    return now;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return null; // već poslato maločas
    throw err;
  }
}

/** POST /api/specification/:id/email — PDF u prilogu + link za pregled, svakom primaocu posebno */
export const emailSpecification = async (req: Request, res: Response) => {
  try {
    const spec = await loadSpec(req, res);
    if (!spec) return;
    if (!isMailEnabled()) return bad(res, "Slanje mejlova nije podešeno na serveru.", 503);

    const body: Record<string, unknown> = isObj(req.body) ? req.body : {};
    const rawTo: unknown[] = Array.isArray(body.to) ? body.to : [];
    // Bez duplikata, i kad je ista Gmail adresa upisana sa tačkom ili bez nje
    const seen = new Set<string>();
    const to = rawTo
      .filter((t): t is string => typeof t === "string")
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t && !seen.has(mailboxKey(t)) && !!seen.add(mailboxKey(t)));
    if (!to.length) return bad(res, "Izaberite ili unesite bar jednu adresu.");
    if (to.length > MAX_RECIPIENTS) return bad(res, `Najviše ${MAX_RECIPIENTS} primalaca odjednom.`);
    const invalid = to.find((t) => !EMAIL.test(t) || t.length > 120);
    if (invalid) return bad(res, `Adresa „${invalid}” nije ispravna.`);

    const note = typeof body.message === "string" ? body.message.trim() : "";
    if (note.length > 1000) return bad(res, "Poruka je predugačka (najviše 1000 znakova).");

    if (typeof body.pdf !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(body.pdf)) return bad(res, "Nedostaje PDF specifikacije.");
    const pdf = Buffer.from(body.pdf, "base64");
    if (pdf.length > MAX_PDF_BYTES) return bad(res, "PDF je prevelik za slanje mejlom.");
    if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return bad(res, "Prilog nije PDF.");

    if (typeof body.shareId !== "string" || !mongoose.isValidObjectId(body.shareId)) return bad(res, "Nedostaje link za pregled.");
    const share = await SpecShare.findOne({ _id: body.shareId, specification: spec._id, revokedAt: null, expiresAt: { $gt: new Date() } }).lean();
    if (!share) return bad(res, "Link za pregled nije važeći. Pokušajte ponovo.");
    const token = tokenFor(String(share._id));
    if (hashToken(token) !== share.tokenHash) return bad(res, "Link za pregled nije važeći. Pokušajte ponovo.");
    const url = shareUrl(token);

    const [settings, patient] = await Promise.all([
      GlobalSetting.findOne().select("facility").lean(),
      Patient.findById(spec.patientId).select("name lastName").lean(),
    ]);
    const facility = settings?.facility?.name || DEFAULT_FACILITY.name;
    // 23.11.2026. (kao u aplikaciji); datum se završava tačkom, pa rečenica posle njega ne dobija još jednu
    const fmt = (d: Date) => {
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Belgrade", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(new Date(d));
      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
      return `${get("day")}.${get("month")}.${get("year")}.`;
    };
    const period = `${fmt(spec.startDate)} – ${fmt(spec.endDate)}`;
    const who = patient ? `${patient.name} ${patient.lastName}` : "";
    const rawName = typeof body.fileName === "string" ? body.fileName : "";
    const filename = (rawName.replace(/[^\p{L}\p{N}._ -]/gu, "").trim().slice(0, 100) || "specifikacija").replace(/(\.pdf)?$/i, ".pdf");

    const expires = fmt(share.expiresAt);
    const { html, text } = linkEmail({
      facility,
      greeting: "Poštovani,",
      body: `U prilogu je specifikacija troškova${who ? ` za korisnika ${who}` : ""} za period ${period} Specifikaciju možete pogledati i na mreži, preko dugmeta ispod.`,
      note,
      action: "Pogledaj specifikaciju",
      url,
      footer: `Link važi do ${expires} Ako niste očekivali ovaj mejl, slobodno ga zanemarite.`,
    });

    const failed: string[] = [];
    const skipped: string[] = [];
    for (const recipient of to) {
      const claimed = await claimSend(spec._id as mongoose.Types.ObjectId, mailboxKey(recipient));
      if (!claimed) {
        skipped.push(recipient);
        continue;
      }
      const ok = await sendMail({
        to: recipient,
        subject: `Specifikacija troškova${who ? ` – ${who}` : ""} – ${period}`,
        html,
        text,
        attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
      });
      if (!ok) {
        failed.push(recipient);
        // Neuspelo slanje ne blokira novi pokušaj
        await SpecEmailSend.deleteOne({ specification: spec._id, recipient: mailboxKey(recipient), sentAt: claimed });
      }
    }
    const sent = to.length - failed.length - skipped.length;
    if (!sent && failed.length) return bad(res, "Mejl nije poslat. Pokušajte ponovo kasnije.", 502);
    const already = skipped.length ? `Na ${skipped.join(", ")} je specifikacija već poslata pre manje od minut, pa nije poslata ponovo.` : "";
    const message = failed.length
      ? `Poslato: ${sent}, nije poslato: ${failed.join(", ")}`
      : !sent
        ? already
        : `${sent === 1 ? "Specifikacija je poslata." : `Specifikacija je poslata na ${sent} adrese.`}${already ? ` ${already}` : ""}`;
    res.json({ success: true, sent, failed, skipped, message });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** GET /api/public/spec/:token — javni pregled (bez prijave), samo snimak dokumenta */
/** Važeći link po tokenu, ili poruka (404 nepoznat, 410 poništen/istekao) */
async function shareByToken(raw: unknown) {
  if (typeof raw !== "string" || raw.length < 20 || raw.length > 100) return { error: "Link nije ispravan.", status: 404 } as const;
  const share = await SpecShare.findOne({ tokenHash: hashToken(raw) }).select("specification patient snapshot expiresAt revokedAt").lean();
  if (!share) return { error: "Link nije ispravan ili je uklonjen.", status: 404 } as const;
  if (share.revokedAt) return { error: "Link je poništen. Zatražite novu specifikaciju od doma.", status: 410 } as const;
  if (share.expiresAt <= new Date()) return { error: "Link je istekao. Zatražite novu specifikaciju od doma.", status: 410 } as const;
  return { share } as const;
}

export const viewShare = async (req: Request, res: Response) => {
  try {
    const found = await shareByToken(req.params.token);
    if ("error" in found) return bad(res, found.error!, found.status);
    const { share } = found;
    await SpecShare.updateOne({ _id: share._id }, { $inc: { views: 1 }, $set: { lastViewedAt: new Date() } });
    res.set("X-Robots-Tag", "noindex, nofollow");
    // Linkovi napravljeni pre novih mogućnosti šablona dobijaju podrazumevane širine i stil
    const snapshot = isObj(share.snapshot) ? { ...share.snapshot, template: normalizeTemplate(share.snapshot.template) } : share.snapshot;
    const payment = await paymentSummary(share.specification);
    res.json({ success: true, snapshot, expiresAt: share.expiresAt, payment, cardPayments: activeProvider()?.label ?? null });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** Status uplate (stranica za pregled ga proverava posle povratka sa plaćanja) */
export const shareStatus = async (req: Request, res: Response) => {
  try {
    const found = await shareByToken(req.params.token);
    if ("error" in found) return bad(res, found.error!, found.status);
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.json({ success: true, payment: await paymentSummary(found.share.specification) });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/**
 * Onlajn plaćanje sa stranice za pregled: iznos je iz snimka na serveru (nikad iz zahteva),
 * zapis uplate "pending", pa preusmeravanje na stranicu provajdera.
 */
export const startCheckout = async (req: Request, res: Response) => {
  try {
    const provider = activeProvider();
    if (!provider) return bad(res, "Plaćanje karticom nije uključeno. Platite uplatom na račun.", 503);
    const token = req.params.token as string;
    const found = await shareByToken(token);
    if ("error" in found) return bad(res, found.error!, found.status);
    const { share } = found;
    const snap = (isObj(share.snapshot) ? share.snapshot : {}) as Record<string, unknown>;
    const amountRSD = Math.round(Number(snap.totalRSD) * 100) / 100;
    if (!(amountRSD > 0)) return bad(res, "Nema iznosa za uplatu.");
    const summary = await paymentSummary(share.specification);
    if (summary.status === "paid") return bad(res, "Specifikacija je već plaćena.", 409);

    const payment = await SpecPayment.create({ specification: share.specification, patient: share.patient, share: share._id, amountRSD, method: "card", status: "pending", provider: provider.id });
    const back = shareUrl(token);
    try {
      const session = await provider.createCheckout({
        paymentId: String(payment._id),
        amountRSD,
        description: `Smeštaj — ${String(snap.patientName ?? "").slice(0, 60)}`,
        returnUrl: `${back}?placanje=uspeh`,
        cancelUrl: `${back}?placanje=otkazano`,
      });
      await SpecPayment.updateOne({ _id: payment._id }, { $set: { providerRef: session.providerRef } });
      res.json({ success: true, redirectUrl: session.redirectUrl });
    } catch (err) {
      await SpecPayment.updateOne({ _id: payment._id }, { $set: { status: "failed", note: "Provajder nije otvorio plaćanje" } });
      throw err;
    }
  } catch (err) {
    res.status(502).json({ success: false, message: "Plaćanje trenutno nije dostupno. Pokušajte ponovo ili platite uplatom na račun." });
    console.error("checkout:", errorMessage(err));
  }
};
