import mongoose, { type HydratedDocumentFromSchema, type InferSchemaType } from "mongoose";

// Izveštaj fizioterapeuta. Kao lekarski izveštaj:
//  - nacrt (draft): menja ga i vidi samo autor
//  - potpisan (signed): zaključan; vide ga uprava, doktor, sestre i fizioterapeuti
export const PHYSIO_REPORT_TYPES = ["initial", "control", "final"] as const;
export type PhysioReportType = (typeof PHYSIO_REPORT_TYPES)[number];
export const PHYSIO_REPORT_TYPE_LABEL: Record<PhysioReportType, string> = {
  initial: "Prijemni izveštaj fizioterapeuta",
  control: "Kontrolni izveštaj fizioterapeuta",
  final: "Završni izveštaj fizioterapeuta",
};

// Pokretljivost korisnika (procena fizioterapeuta)
export const MOBILITY_LEVELS = ["independent", "aid", "assisted", "wheelchair", "bedridden"] as const;
export type MobilityLevel = (typeof MOBILITY_LEVELS)[number];

const physioReportSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: PHYSIO_REPORT_TYPES, default: "control" },
    visitDate: { type: Date, required: true },
    /** Uputna dijagnoza / razlog terapije */
    diagnosis: { type: String, trim: true, default: "", maxlength: 2000 },
    /** Tegobe i tok (šta navodi korisnik ili osoblje) */
    anamnesis: { type: String, trim: true, default: "", maxlength: 10000 },
    /** Funkcionalni status: obim pokreta, snaga, ravnoteža, hod... */
    findings: { type: String, trim: true, default: "", maxlength: 10000 },
    mobility: { type: String, enum: [...MOBILITY_LEVELS, null], default: null },
    /** Bol 0–10 (VAS) */
    pain: { type: Number, default: null, min: 0, max: 10 },
    goals: { type: String, trim: true, default: "", maxlength: 5000 },
    /** Sprovedena terapija: procedure, broj tretmana, učestalost */
    therapy: { type: String, trim: true, default: "", maxlength: 10000 },
    /** Tok i rezultat terapije */
    progress: { type: String, trim: true, default: "", maxlength: 10000 },
    recommendation: { type: String, trim: true, default: "", maxlength: 5000 },
    /** Ko potpisuje (prazno = autor) */
    therapistName: { type: String, trim: true, default: "", maxlength: 120 },
    status: { type: String, enum: ["draft", "signed"], default: "draft" },
    signedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

physioReportSchema.index({ patient: 1, visitDate: -1 });
physioReportSchema.index({ author: 1, status: 1, updatedAt: -1 });
physioReportSchema.index({ status: 1, signedAt: -1 });

export type PhysioReportAttrs = InferSchemaType<typeof physioReportSchema>;
export type PhysioReportDoc = HydratedDocumentFromSchema<typeof physioReportSchema>;

export default mongoose.model("PhysioReport", physioReportSchema);
