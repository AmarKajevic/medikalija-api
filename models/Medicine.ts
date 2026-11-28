// models/Medicine.js
import mongoose from "mongoose";

// Vrsta (grupa) leka; u specifikaciji se vode kao posebne grupe, ovim redom:
//  oral        tablete, kapsule            (komadi)
//  parenteral  ampule                      (komadi)
//  ointment    mast                        (zapremina)
//  gel         gel                         (zapremina)
//  syrup       sirup                       (zapremina)
//  solution    rastvor                     (zapremina)
//  suppository supozitorije                (komadi)
export const MEDICINE_FORMS = ["oral", "parenteral", "ointment", "gel", "syrup", "solution", "suppository"] as const;
/** Grupe koje imaju zapreminu pakovanja (potrošnja se može uneti u ml) */
export const VOLUME_FORMS: readonly MedicineForm[] = ["ointment", "gel", "syrup", "solution"];
export type MedicineForm = (typeof MEDICINE_FORMS)[number];
export const isMedicineForm = (v: unknown): v is MedicineForm => MEDICINE_FORMS.includes(v as MedicineForm);

const medicineSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    form: { type: String, enum: MEDICINE_FORMS, default: "oral" },
    pricePerUnit: { type: Number},
    /** Zapremina jednog komada/pakovanja u ml (opciono; npr. sirup 200 ml). Cena važi za ceo komad. */
    volume: { type: Number, default: null, min: 0 },

    quantity: { type: Number, required: true, default: 0 },



    unitsPerPackage: { type: Number, default: 0 },

    packageCount: { type: Number, default: 0 },


    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);


// Dodavanje/porodične zalihe traže lek po nazivu
medicineSchema.index({ name: 1 });

const Medicine = mongoose.model("Medicine", medicineSchema);
export default Medicine;
