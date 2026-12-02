import mongoose, { type InferSchemaType } from "mongoose";

// Link za pregled specifikacije na mreži (QR kod u PDF-u i link u mejlu).
// Čuva se snimak onoga što je odštampano (stavke, iznosi, šablon), pa link uvek prikazuje
// isti dokument kao PDF, i kad se specifikacija kasnije promeni. U bazi je samo heš tokena.
const specShareSchema = new mongoose.Schema(
  {
    specification: { type: mongoose.Schema.Types.ObjectId, ref: "Specification", required: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    tokenHash: { type: String, required: true, unique: true },
    /** SHA-256 snimka: isti dokument dobija isti link (ne pravi se novi pri svakom preuzimanju) */
    snapshotHash: { type: String, required: true },
    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    views: { type: Number, default: 0 },
    lastViewedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

specShareSchema.index({ specification: 1, snapshotHash: 1 });
// Istekli linkovi se brišu sami 30 dana posle isteka (do tada link javlja da je istekao)
specShareSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 86_400 });

export type SpecShareAttrs = InferSchemaType<typeof specShareSchema>;

export default mongoose.model("SpecShare", specShareSchema);
