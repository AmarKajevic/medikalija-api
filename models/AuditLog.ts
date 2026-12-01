import mongoose, { type InferSchemaType } from "mongoose";

// Zapisnik izmena osetljivih podataka (lični podaci korisnika, socijalni dokumenti, trajna brisanja):
// ko je, kada i šta menjao. Čuvaju se nazivi polja, ne i vrednosti — zapisnik ne umnožava JMBG i slično.
const auditLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true, maxlength: 60 },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", default: null },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    fields: { type: [String], default: [] },
    summary: { type: String, default: "", maxlength: 300 },
    /** Naziv stavke na koju se radnja odnosi (npr. naziv leka) — za "Aktivnosti osoblja" */
    detail: { type: String, default: "", maxlength: 120 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ patient: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export type AuditLogAttrs = InferSchemaType<typeof auditLogSchema>;

// Aktivnosti osoblja: radnje jedne osobe
auditLogSchema.index({ action: 1, user: 1, createdAt: -1 });

export default mongoose.model("AuditLog", auditLogSchema);
