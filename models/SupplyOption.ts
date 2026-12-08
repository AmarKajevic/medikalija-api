import mongoose, { type InferSchemaType } from "mongoose";

// Opcije "Usluge perionice veša", "Higijenski paket" i "Dodatne fizikalne terapije" (npr. "Pranje i peglanje", "Paket — mesečni"):
// naziv i cena u dinarima. Katalog vode admin i socijalni radnik; cena se naplaćuje samo kad je
// usluga/paket od doma (vidi SupplyEntry). Dodatna fizikalna terapija se samo beleži (cena 0).
export const SUPPLY_KINDS = ["laundry", "hygiene", "physio"] as const;
export type SupplyKind = (typeof SUPPLY_KINDS)[number];
export const SUPPLY_KIND_LABEL: Record<SupplyKind, string> = { laundry: "Usluge perionice veša", hygiene: "Higijenski paket", physio: "Dodatne fizikalne terapije" };

const supplyOptionSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: SUPPLY_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    priceRSD: { type: Number, required: true, min: 0 },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

supplyOptionSchema.index({ kind: 1, name: 1 }, { unique: true, collation: { locale: "sr", strength: 2 } });

export type SupplyOptionAttrs = InferSchemaType<typeof supplyOptionSchema>;
export default mongoose.model("SupplyOption", supplyOptionSchema);
