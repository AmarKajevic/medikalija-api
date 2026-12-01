import mongoose from "mongoose";

const medicineReserveSchema = new mongoose.Schema(
  {
    medicine: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Medicine",
      required: true,
    },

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
medicineReserveSchema.index({ patient: 1, createdAt: -1 });
medicineReserveSchema.index({ createdAt: -1 });

const MedicineReserve = mongoose.model(
  "MedicineReserve",
  medicineReserveSchema
);

export default MedicineReserve;
