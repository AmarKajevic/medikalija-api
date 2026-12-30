import mongoose from "mongoose";

const medicineReserveSchema = new mongoose.Schema(
  {
    // Lek ili potrošni materijal (rezerva prima oba; stari zapisi su lekovi)
    kind: { type: String, enum: ["medicine", "article"], default: "medicine" },
    medicine: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Medicine",
      required: function (this: { kind?: string }) {
        return this.kind !== "article";
      },
    },
    article: { type: mongoose.Schema.Types.ObjectId, ref: "Article", default: null },

    patient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Patient",
      required: false, // obavezno samo ako je source = family
    },

    name: { type: String, required: true },

    amount: { type: Number, required: true },

    source: {
      type: String,
      enum: ["home", "family"],
      required: true,
    },

    pricePerUnit: { type: Number },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { timestamps: true }
);


// Rezerva: isti lek/izvor/korisnik se sabira; lista po korisniku i po vremenu
medicineReserveSchema.index({ medicine: 1, source: 1, patient: 1 });
medicineReserveSchema.index({ article: 1, source: 1, patient: 1 });
medicineReserveSchema.index({ patient: 1, createdAt: -1 });
medicineReserveSchema.index({ createdAt: -1 });

const MedicineReserve = mongoose.model(
  "MedicineReserve",
  medicineReserveSchema
);

export default MedicineReserve;
