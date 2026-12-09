import mongoose, { type InferSchemaType } from "mongoose";

// "Kombinacije stavki": unapred složena grupa lekova, potrošnog materijala, analiza, stručnih
// usluga i drugih troškova (npr. "Previjanje rane": gaza, rastvor, usluga previjanja). Pravi je
// admin; uprava je jednim klikom dodaje u specifikaciju korisnika (vidi services/bundles.ts).
// Svaka stavka se u specifikaciju upisuje posebno, po istim pravilima kao kad se dodaje ručno
// (lekovi i materijal prvo sa porodičnog stanja, ostatak sa stanja doma).
export const BUNDLE_KINDS = ["medicine", "article", "analysis", "professional", "extra"] as const;
export type BundleKind = (typeof BUNDLE_KINDS)[number];

const itemBundleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    note: { type: String, trim: true, default: "", maxlength: 300 },
    items: [
      {
        _id: false,
        kind: { type: String, enum: BUNDLE_KINDS, required: true },
        ref: { type: mongoose.Schema.Types.ObjectId, required: true },
        /** Naziv u trenutku čuvanja (za prikaz ako stavka kasnije nestane iz cenovnika) */
        name: { type: String, required: true, trim: true, maxlength: 160 },
        amount: { type: Number, required: true, min: 0 },
      },
    ],
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

itemBundleSchema.index({ name: 1 }, { unique: true, collation: { locale: "sr", strength: 2 } });

export type ItemBundleAttrs = InferSchemaType<typeof itemBundleSchema>;
export default mongoose.model("ItemBundle", itemBundleSchema);
