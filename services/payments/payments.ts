// Uplate za specifikacije: status, potvrda provajdera (idempotentno, uz proveru iznosa),
// ručno označavanje uplate prenosom i obaveštenje upravi.
import mongoose from "mongoose";
import SpecPayment from "../../models/SpecPayment.js";
import User from "../../models/User.js";
import Patient from "../../models/Patient.js";
import { MANAGER_ROLES } from "../../middleware/requireRole.js";
import { createNotification } from "../notificationService.js";
import type { PaymentEvent } from "./provider.js";

export type PaymentStatus = "unpaid" | "pending" | "paid";

export interface PaymentSummary {
  status: PaymentStatus;
  paidAt: Date | null;
  method: "card" | "transfer" | null;
  amountRSD: number | null;
}

/** Pokušaj onlajn plaćanja se smatra "u toku" najviše ovoliko (posle toga može ponovo) */
const PENDING_MS = 30 * 60_000;

const money = new Intl.NumberFormat("sr-Latn-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (v: number) => Math.round(v * 100);

export async function paymentSummary(specId: unknown): Promise<PaymentSummary> {
  const paid = await SpecPayment.findOne({ specification: specId, status: "paid" }).sort({ paidAt: -1 }).lean();
  if (paid) return { status: "paid", paidAt: paid.paidAt ?? null, method: paid.method as PaymentSummary["method"], amountRSD: paid.amountRSD };
  const pending = await SpecPayment.exists({ specification: specId, status: "pending", createdAt: { $gt: new Date(Date.now() - PENDING_MS) } });
  return { status: pending ? "pending" : "unpaid", paidAt: null, method: null, amountRSD: null };
}

/** Obaveštenje svima iz uprave (aktivni nalozi) */
async function notifyManagers(message: string) {
  const users = await User.find({ role: { $in: [...MANAGER_ROLES] }, status: { $ne: "suspended" }, loginAllowed: { $ne: false } }).select("_id").lean();
  await Promise.all(users.map((u) => createNotification(u._id, "specification", message)));
}

async function patientName(id: unknown) {
  const p = await Patient.findById(id).select("name lastName").lean<{ name?: string; lastName?: string }>();
  return p ? `${p.name ?? ""} ${p.lastName ?? ""}`.trim() : "korisnik";
}

/**
 * Potvrda provajdera. Idempotentno: ponovljena potvrda za već plaćenu uplatu ne menja ništa i
 * ne šalje novo obaveštenje. Iznos mora tačno da odgovara iznosu sa kojim je plaćanje pokrenuto.
 */
export async function applyPaymentEvent(provider: string, event: PaymentEvent) {
  const payment = await SpecPayment.findOne({ provider, providerRef: event.providerRef });
  if (!payment) throw Object.assign(new Error("Nepoznata uplata."), { status: 404 });
  if (payment.status !== "pending") return payment;

  if (event.status === "paid" && cents(event.amountRSD) !== cents(payment.amountRSD)) {
    await SpecPayment.updateOne({ _id: payment._id, status: "pending" }, { $set: { status: "failed", note: `Iznos se ne slaže (${money.format(event.amountRSD)} RSD)` } });
    await notifyManagers(`Uplata za ${await patientName(payment.patient)} nije prihvaćena: iznos se ne slaže sa specifikacijom. Proverite izvod.`);
    return SpecPayment.findById(payment._id);
  }
  // Samo iz "pending": dve istovremene potvrde ne mogu obe da prođu
  const updated = await SpecPayment.findOneAndUpdate(
    { _id: payment._id, status: "pending" },
    { $set: event.status === "paid" ? { status: "paid", paidAt: new Date() } : { status: "failed" } },
    { new: true }
  );
  if (updated?.status === "paid") {
    await notifyManagers(`Plaćeno ${money.format(updated.amountRSD)} RSD karticom — ${await patientName(updated.patient)}.`);
  }
  return updated ?? payment;
}

/** Uprava označava uplatu prenosom (ili poništava pogrešno označenu) */
export async function markPayment(opts: { specId: mongoose.Types.ObjectId; patientId: unknown; paid: boolean; amountRSD: number; userId: unknown }) {
  if (opts.paid) {
    if (await SpecPayment.exists({ specification: opts.specId, status: "paid" })) return;
    await SpecPayment.create({ specification: opts.specId, patient: opts.patientId, amountRSD: opts.amountRSD, method: "transfer", status: "paid", provider: "manual", paidAt: new Date(), markedBy: opts.userId });
  } else {
    await SpecPayment.updateMany({ specification: opts.specId, status: "paid" }, { $set: { status: "cancelled", markedBy: opts.userId, note: "Poništeno ručno" } });
  }
}
