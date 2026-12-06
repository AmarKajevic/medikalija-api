// Plaćanje specifikacija: potvrda provajdera (webhook), probna stranica plaćanja (samo razvoj)
// i ručno označavanje uplate prenosom (uprava).
import type { Request, Response } from "express";
import mongoose from "mongoose";
import Specification from "../models/Specification.js";
import SpecPayment from "../models/SpecPayment.js";
import { appUrl } from "../services/auth/links.js";
import { applyPaymentEvent, markPayment, paymentSummary } from "../services/payments/payments.js";
import { activeProvider, providerById } from "../services/payments/provider.js";
import { mockProvider, mockSessions } from "../services/payments/mockProvider.js";

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
const money = new Intl.NumberFormat("sr-Latn-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Potvrda provajdera: potpis proverava provajder, uplata se menja idempotentno */
export const paymentWebhook = async (req: Request, res: Response) => {
  const provider = providerById(String(req.params.provider));
  if (!provider) return res.status(404).json({ success: false, message: "Nepoznat provajder." });
  let event;
  try {
    event = await provider.parseWebhook(req);
  } catch (err) {
    return res.status(400).json({ success: false, message: errorMessage(err) });
  }
  try {
    const payment = await applyPaymentEvent(provider.id, event);
    res.json({ success: true, status: payment?.status });
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ success: false, message: errorMessage(err) });
  }
};

// ---------- Probni provajder (PAYMENT_PROVIDER=mock, nikad u produkciji) ----------

const mockEnabled = () => activeProvider()?.id === "mock";

export const mockCheckoutPage = (req: Request, res: Response) => {
  const ref = String(req.params.ref);
  const s = mockSessions.get(ref);
  if (!mockEnabled() || !s) return res.status(404).send("Nepoznato plaćanje.");
  res.set("Content-Type", "text/html; charset=utf-8").send(`<!doctype html><html lang="sr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Probno plaćanje</title>
<style>body{font-family:system-ui,sans-serif;background:#f3f4f6;margin:0;padding:24px}main{max-width:420px;margin:auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 2px 8px #0001}
.tag{display:inline-block;background:#fef3c7;color:#92400e;border-radius:99px;padding:2px 10px;font-size:13px}h1{font-size:20px}p.amount{font-size:32px;font-weight:700;margin:8px 0}
button{display:block;width:100%;padding:14px;border-radius:10px;border:0;font-size:17px;margin-top:10px;cursor:pointer}.pay{background:#2c712e;color:#fff}.fail{background:#fee2e2;color:#991b1b}.cancel{background:#e5e7eb}</style></head>
<body><main><span class="tag">PROBNO — nije pravo plaćanje</span><h1>${esc(s.description)}</h1><p class="amount">${money.format(s.amountRSD)} RSD</p>
<form method="post" action="/api/payments/mock/${esc(ref)}"><button class="pay" name="result" value="paid">Plati</button><button class="fail" name="result" value="failed">Kartica odbijena</button><button class="cancel" name="result" value="cancel">Odustani</button></form></main></body></html>`);
};

/** Ishod probnog plaćanja: ista potvrda kao od pravog provajdera, pa povratak na stranicu za pregled */
export const mockCheckoutComplete = async (req: Request, res: Response) => {
  const ref = String(req.params.ref);
  const s = mockSessions.get(ref);
  if (!mockEnabled() || !s) return res.status(404).send("Nepoznato plaćanje.");
  const result = String(req.body?.result ?? "");
  mockSessions.delete(ref);
  // Povratak samo na stranicu za pregled ove aplikacije (bez otvorenog preusmeravanja)
  const safe = (u: string) => (u.startsWith(`${appUrl()}/s/`) ? u : appUrl());
  if (result === "cancel") return res.redirect(303, safe(s.cancelUrl));
  try {
    await applyPaymentEvent(mockProvider.id, { providerRef: ref, status: result === "paid" ? "paid" : "failed", amountRSD: s.amountRSD });
  } catch (err) {
    console.error("mock plaćanje:", errorMessage(err));
  }
  res.redirect(303, safe(result === "paid" ? s.returnUrl : s.cancelUrl));
};

// ---------- Uprava: status i ručno označavanje ----------

async function specOf(req: Request, res: Response) {
  const { id } = req.params;
  if (typeof id !== "string" || !mongoose.isValidObjectId(id)) {
    res.status(400).json({ success: false, message: "Neispravan id specifikacije." });
    return null;
  }
  const spec = await Specification.findById(id).select("patientId").lean();
  if (!spec) res.status(404).json({ success: false, message: "Specifikacija nije pronađena." });
  return spec;
}

export const getSpecPayment = async (req: Request, res: Response) => {
  try {
    const spec = await specOf(req, res);
    if (!spec) return;
    const history = await SpecPayment.find({ specification: spec._id, status: { $in: ["paid", "cancelled", "failed"] } })
      .sort({ createdAt: -1 })
      .limit(10)
      .select("amountRSD method status paidAt createdAt note")
      .lean();
    res.json({ success: true, payment: await paymentSummary(spec._id), history });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};

/** { paid: true, amountRSD } = uplata prenosom primljena; { paid: false } = poništi označenu uplatu */
export const setSpecPayment = async (req: Request, res: Response) => {
  try {
    const spec = await specOf(req, res);
    if (!spec) return;
    const paid = req.body?.paid;
    const amountRSD = Number(req.body?.amountRSD ?? 0);
    if (typeof paid !== "boolean") return res.status(400).json({ success: false, message: "Navedite da li je plaćeno." });
    if (paid && !(Number.isFinite(amountRSD) && amountRSD >= 0 && amountRSD < 1e9)) return res.status(400).json({ success: false, message: "Iznos nije ispravan." });
    await markPayment({ specId: spec._id as mongoose.Types.ObjectId, patientId: spec.patientId, paid, amountRSD: Math.round(amountRSD * 100) / 100, userId: req.user?._id });
    res.json({ success: true, payment: await paymentSummary(spec._id), message: paid ? "Označeno kao plaćeno." : "Uplata je poništena." });
  } catch (err) {
    res.status(500).json({ success: false, message: errorMessage(err) });
  }
};
