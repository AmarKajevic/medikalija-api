import mongoose from "mongoose";

// Zaštita od duplog slanja: jedan zapis po (specifikacija, primalac). Isti mejl istoj adresi ne ide
// ponovo u kratkom roku, šta god da ponovi zahtev (dupli klik, ponovljen zahtev mreže/pregledača).
const SpecEmailSendSchema = new mongoose.Schema({
  specification: { type: mongoose.Schema.Types.ObjectId, ref: "Specification", required: true },
  recipient: { type: String, required: true },
  sentAt: { type: Date, required: true },
  // Zapisi se sami brišu posle jednog dana
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 },
});

SpecEmailSendSchema.index({ specification: 1, recipient: 1 }, { unique: true });

export default mongoose.model("SpecEmailSend", SpecEmailSendSchema);
