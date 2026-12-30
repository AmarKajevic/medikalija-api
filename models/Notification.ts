import mongoose from "mongoose";

const NotificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

  type: {
    type: String,
     enum: ["medicine", "analysis", "combination", "diagnosis", "note", "specification", "calendar","article"],
    required: true
  },

  message: { type: String, required: true },

  isRead: { type: Boolean, default: false },

  // Korisnik na koga se obaveštenje odnosi (link "Otvori profil")
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", default: undefined },

  // Automatska obaveštenja (npr. istek specifikacije): isti ključ se istoj osobi šalje samo jednom
  key: { type: String, default: undefined },

  createdAt: { type: Date, default: Date.now }
});

// Zvonce: nepročitana obaveštenja korisnika, najnovija prva
NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
NotificationSchema.index({ key: 1, userId: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });

export default mongoose.model("Notification", NotificationSchema);
