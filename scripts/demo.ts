// Lokalno pokretanje za probu, BEZ prave baze: MongoDB u memoriji + izmišljeni podaci.
// Sve nestaje kad se server ugasi; ništa ne dira bazu iz .env (.env se ovde ne učitava).
//
//   API:       npm run demo           (port 5055)
//   Frontend:  npm run dev:demo       (u medikalija-frontend, http://localhost:5173)
//
// Prijava: admin@demo.local, nurse@demo.local, doctor@demo.local, cg@demo.local,
// physio@demo.local, sw@demo.local — lozinka za sve: Demo-lozinka-123!
// Mejlovi se ne šalju, samo se ispisuju ovde. Pomoćnik "Pomoć" radi samo ako pokrenete sa
// GEMINI_API_KEY u okruženju (npr. PowerShell: $env:GEMINI_API_KEY="..."; npm run demo).
import { MongoMemoryServer } from "mongodb-memory-server";
import bcrypt from "bcrypt";
import nodemailer from "nodemailer";

const PORT = 5055;
const mongo = await MongoMemoryServer.create();
process.env.MONGODB_URL = mongo.getUri();
process.env.JWT_KEY = "demo-jwt-key-demo-jwt-key-demo-jwt-key";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.NODE_ENV = "development";
process.env.APP_URL = "http://localhost:5173";
process.env.GMAIL_USER = "demo@demo.local";
process.env.GMAIL_APP_PASSWORD = "demo demo demo demo";

// Moduli se učitavaju tek posle podešavanja okruženja iznad
const { default: app } = await import("../app.js");
const { default: connect } = await import("../db/db.js");
const { default: User } = await import("../models/User.js");
const { default: Patient } = await import("../models/Patient.js");
const { default: Medicine } = await import("../models/Medicine.js");
const { default: Article } = await import("../models/Articles.js");
const { default: CareTask } = await import("../models/CareTask.js");
const { default: EventTitle } = await import("../models/EventTitle.js");
const { default: GlobalSetting } = await import("../models/GlobalSetting.js");
const { default: SocialProfile } = await import("../models/SocialProfile.js");
const { setMailTransport } = await import("../utils/mailer.js");

await connect();

const hash = await bcrypt.hash("Demo-lozinka-123!", 10);
const mk = (name: string, lastName: string, role: string, email: string) => User.create({ name, lastName, role, email, passwordHash: hash, status: "active" });
const admin = await mk("Ana", "Admin", "admin", "admin@demo.local");
await mk("Glavna", "Sestra", "main-nurse", "main@demo.local");
await mk("Sanja", "Sestra", "nurse", "nurse@demo.local");
await mk("Petar", "Lekić", "doctor", "doctor@demo.local");
await mk("Gordana", "Negovateljica", "caregiver", "cg@demo.local");
await mk("Fica", "Fizio", "physiotherapist", "physio@demo.local");
await mk("Jelena", "Socijalna", "social-worker", "sw@demo.local");
await GlobalSetting.create({ lowerExchangeRate: 116.5, middleExchangeRate: 117.2 });

const day = 86_400_000;
const p1 = await Patient.create({ name: "Milica", lastName: "Jovanović", dateOfBirth: new Date("1938-04-12"), address: "Beograd", admissionDate: new Date(Date.now() - 10 * day) });
await Patient.create({ name: "Dragan", lastName: "Marković", dateOfBirth: new Date("1941-09-02"), address: "Novi Sad", admissionDate: new Date(Date.now() - 40 * day) });

await Medicine.create({ name: "Andol 100mg", form: "oral", pricePerUnit: 12.5, quantity: 120, unitsPerPackage: 30, createdBy: admin._id });
await Medicine.create({ name: "Ceftriakson 1g", form: "parenteral", pricePerUnit: 350, quantity: 20, createdBy: admin._id });
await Medicine.create({ name: "Prospan sirup", form: "syrup", volume: 200, pricePerUnit: 900, quantity: 3, createdBy: admin._id });
await Medicine.create({ name: "Voltaren gel", form: "gel", volume: 100, pricePerUnit: 1100, quantity: 2, createdBy: admin._id });
await Article.create({ name: "Fiziološki rastvor", volume: 1000, price: 200, quantity: 6, createdBy: admin._id });
await Article.create({ name: "Pelene XL", price: 45, quantity: 200, unitsPerPackage: 30, createdBy: admin._id });
await CareTask.create({ name: "Kupanje", category: "Higijena", price: 0, active: true });
await CareTask.create({ name: "Promenjene pelene", category: "Higijena", price: 0, active: true });
await EventTitle.create({ name: "Pregled kardiologa", calendar: "plava" });
await EventTitle.create({ name: "Poseta porodice", calendar: null });
await SocialProfile.create({ patient: p1._id, obligor: { name: "Jovana Jovanović", relation: "ćerka" } });

// Mejlovi se ne šalju: samo se ispisuje kome bi otišli
const fake = nodemailer.createTransport({ jsonTransport: true });
const send = fake.sendMail.bind(fake);
fake.sendMail = (async (m: { to?: unknown; subject?: unknown }) => {
  console.log(`[mejl nije poslat — demo] za: ${String(m.to)} | ${String(m.subject)}`);
  return send(m as never);
}) as typeof fake.sendMail;
setMailTransport(fake);

app.listen(PORT, () => {
  console.log(`\nDEMO API radi na http://localhost:${PORT} (baza u memoriji, izmišljeni podaci)`);
  console.log("Frontend: u medikalija-frontend pokrenite  npm run dev:demo  pa otvorite http://localhost:5173");
  console.log("Prijava: admin@demo.local / Demo-lozinka-123!  (ostali: main, nurse, doctor, cg, physio, sw @demo.local)\n");
});
