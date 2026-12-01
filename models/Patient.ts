import mongoose from "mongoose";

const PatientSchema = new mongoose.Schema({
    name: { type: String, required: true },
    lastName: { type: String, required: true },
    // Obavezni su samo ime, prezime i datum prijema (od njega se računaju periodi); ostalo se
    // može dopuniti kasnije (npr. socijalni radnik unosi korisnika pre nego što ima sva dokumenta)
    dateOfBirth: { type: Date, default: null },
    address: { type: String, default: "" },
    admissionDate: { type: Date, required: true },
     contactPerson: {
    type: String,
    default: "",
    },
    dischargeDate: {
        type: Date,
        default: null
        },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    // Raniji boravci (korisnik otpušten pa ponovo primljen, npr. svako leto). Tekući boravak je
    // admissionDate–dischargeDate; dokumentacija i periodi se vode za tekući boravak.
    previousStays: {
        type: [
            {
                _id: false,
                admissionDate: { type: Date, required: true },
                dischargeDate: { type: Date, required: true },
                readmittedAt: { type: Date, default: null },
            },
        ],
        default: [],
    },


},
{
    timestamps: true,
});

// Lista korisnika: poslednji dodati prvi (GET /api/patient sortira po createdAt, pa _id)
PatientSchema.index({ createdAt: -1, _id: -1 });
// Na smeštaju / otpušteni (rokovi, raspored, socijalni rad)
PatientSchema.index({ dischargeDate: 1 });

const Patient = mongoose.model("Patient", PatientSchema);
export default Patient;
