import mongoose, { type InferSchemaType } from "mongoose";

// Uplata za specifikaciju. Jedna specifikacija može imati više zapisa: pokušaji onlajn plaćanja
// (karticom preko provajdera) i uplate prenosom koje uprava označi ručno. Specifikacija je
// plaćena kad postoji zapis sa statusom "paid".
//  - pending   = pokrenuto onlajn plaćanje, čeka se potvrda provajdera (webhook)
//  - paid      = plaćeno (potvrda provajdera ili ručno označeno)
//  - failed    = provajder javio neuspeh ili se iznos ne slaže
//  - cancelled = uprava poništila uplatu (greškom označeno)
export const PAYMENT_STATUSES = ["pending", "paid", "failed", "cancelled"] as const;
export const PAYMENT_METHODS = ["card", "transfer"] as const;

const specPaymentSchema = new mongoose.Schema(
  {
    specification: { type: mongoose.Schema.Types.ObjectId, ref: "Specification", required: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    /** Link za pregled sa kog je pokrenuto plaćanje (onlajn) */
    share: { type: mongoose.Schema.Types.ObjectId, ref: "SpecShare", default: null },
    amountRSD: { type: Number, required: true, min: 0 },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true },
    /** "manual" za ručno označene; inače naziv provajdera (npr. "mock") */
    provider: { type: String, required: true },
    /** Oznaka plaćanja kod provajdera (checkout/session id); jedinstvena po provajderu */
    providerRef: { type: String, default: null },
    paidAt: { type: Date, default: null },
    /** Ko je ručno označio ili poništio uplatu */
    markedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    note: { type: String, default: "" },
  },
  { timestamps: true }
);

specPaymentSchema.index({ specification: 1, status: 1 });
specPaymentSchema.index({ provider: 1, providerRef: 1 }, { unique: true, partialFilterExpression: { providerRef: { $type: "string" } } });

export type SpecPaymentAttrs = InferSchemaType<typeof specPaymentSchema>;

export default mongoose.model("SpecPayment", specPaymentSchema);
