import mongoose, { type HydratedDocumentFromSchema } from "mongoose";
import { SUPPLY_KINDS } from "./SupplyOption.js";

// Usluga perionice veša, higijenski paket ili dodatna fizikalna terapija za korisnika, i od koga je:
//  - od doma: naplaćuje se u specifikaciji (stavka na poslednjem mestu). Kad unese uprava, ide
//    odmah; kad unese socijalni radnik, čeka odobrenje uprave ("Za odobrenje").
//  - od srodnika, staratelja, korisnika...: samo se beleži (ne naplaćuje se).
//
//  pending    čeka odobrenje (od doma, uneo socijalni radnik)
//  processing upravo se prihvata (zaključano da dva klika ne naplate dvaput)
//  accepted   ušlo u specifikaciju
//  rejected   odbijeno, ništa nije naplaćeno
//  logged     nije od doma, samo zabeleženo
export const SUPPLY_PROVIDERS = ["home", "relative", "guardian", "self", "other"] as const;
export type SupplyProvider = (typeof SUPPLY_PROVIDERS)[number];
export const SUPPLY_STATUSES = ["pending", "processing", "accepted", "rejected", "logged"] as const;

const supplyEntrySchema = new mongoose.Schema(
  {
    kind: { type: String, enum: SUPPLY_KINDS, required: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    option: { type: mongoose.Schema.Types.ObjectId, ref: "SupplyOption", default: null },
    /** Naziv i cena u trenutku unosa (ostaju i ako se opcija kasnije promeni ili obriše) */
    name: { type: String, required: true, trim: true, maxlength: 160 },
    unitPriceRSD: { type: Number, required: true, min: 0 },
    amount: { type: Number, required: true, min: 0 },
    provider: { type: String, enum: SUPPLY_PROVIDERS, required: true },
    /** Ko tačno (npr. "ćerka Jovana"), nije obavezno */
    providerName: { type: String, trim: true, default: "", maxlength: 120 },
    date: { type: Date, default: Date.now },
    note: { type: String, trim: true, default: "", maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

    status: { type: String, enum: SUPPLY_STATUSES, required: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    rejectReason: { type: String, trim: true, default: "", maxlength: 300 },
    /** Naplata: specifikacija, stavka u njoj i iznos (RSD) */
    specification: { type: mongoose.Schema.Types.ObjectId, ref: "Specification", default: null },
    specItem: { type: mongoose.Schema.Types.ObjectId, default: null },
    chargedPrice: { type: Number, default: 0 },

    /**
     * Mesečna usluga (od doma): posle odobrenja se sama naplaćuje u svakom redovnom periodu
     * specifikacije od `date` do `endDate` (null = u toku). Period se naplaćuje ako se bar
     * jednim danom preklapa sa uslugom. Vidi services/supplies.ts (syncRecurringForSpec).
     */
    recurring: { type: Boolean, default: false },
    endDate: { type: Date, default: null },
    /** Periodi u kojima je mesečna usluga naplaćena; skipped = uprava je ručno obrisala stavku */
    charges: [
      {
        _id: false,
        specification: { type: mongoose.Schema.Types.ObjectId, ref: "Specification", required: true },
        specItem: { type: mongoose.Schema.Types.ObjectId, default: null },
        price: { type: Number, default: 0 },
        skipped: { type: Boolean, default: false },
      },
    ],
  },
  { timestamps: true }
);

supplyEntrySchema.index({ patient: 1, kind: 1, date: -1 });
supplyEntrySchema.index({ status: 1, date: 1 });
supplyEntrySchema.index({ specItem: 1 });
supplyEntrySchema.index({ patient: 1, recurring: 1, status: 1 });
supplyEntrySchema.index({ "charges.specItem": 1 });

export type SupplyEntryDoc = HydratedDocumentFromSchema<typeof supplyEntrySchema>;
export default mongoose.model("SupplyEntry", supplyEntrySchema);
