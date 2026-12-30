// services/specExpiry.ts
//
// Specifikacije koje ističu: korisnici na smeštaju čiji se tekući period (30 dana od prijema,
// uz ručno izmenjene periode — isti lanac kao u rasporedu perioda) završava za najviše
// EXPIRY_WARNING_DAYS dana.
//  - početna strana uprave: lista "Prioritetni korisnici"
//  - obaveštenje upravi: jedno po periodu i osobi (ključ sprečava duplikate)
//
// Rok se računa po kalendaru (period u kome je današnji dan), ne po oznaci "aktivan" u bazi:
// ta oznaka se menja ručno i ume da zaostane. Ništa se ne upisuje u specifikacije.
import type { Types } from "mongoose";
import Patient from "../models/Patient.js";
import Specification, { type SpecificationDoc } from "../models/Specification.js";
import SocialProfile from "../models/SocialProfile.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { MANAGER_ROLES } from "../middleware/requireRole.js";
import { buildPeriodChain } from "./getOrCreateActiveSpecification.js";
import { readmissionStart } from "./patientStay.js";
import { diffInDays, normalizeStoredDay, today, toDateKey } from "../utils/dateUtils.js";

/** Koliko dana pre isteka perioda korisnik postaje prioritet i stiže obaveštenje */
export const EXPIRY_WARNING_DAYS = 5;

export interface ExpiringSpecification {
  patientId: Types.ObjectId;
  name: string;
  lastName: string;
  dossierNumber: string;
  /** null: period još nema zapis (nije ništa dodato) */
  specificationId: Types.ObjectId | null;
  startDate: Date;
  endDate: Date;
  /** 0 = ističe danas */
  daysLeft: number;
  totalPrice: number;
  itemsCount: number;
}

const formatDay = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}.`;

export async function listExpiringSpecifications(day: Date = today()): Promise<ExpiringSpecification[]> {
  const patients = await Patient.find({ dischargeDate: null }).select("name lastName admissionDate previousStays").lean();
  if (patients.length === 0) return [];
  const ids = patients.map((p) => p._id);
  const [specs, profiles] = await Promise.all([
    Specification.find({ patientId: { $in: ids }, nonStandard: { $ne: true } }).select("patientId startDate endDate totalPrice items._id"),
    SocialProfile.find({ patient: { $in: ids } }).select("patient dossierNumber").lean(),
  ]);
  const dossierOf = new Map(profiles.map((p) => [String(p.patient), String(p.dossierNumber ?? "")]));
  const specsOf = new Map<string, SpecificationDoc[]>();
  for (const s of specs) specsOf.set(String(s.patientId), [...(specsOf.get(String(s.patientId)) ?? []), s]);

  const result: ExpiringSpecification[] = [];
  for (const p of patients) {
    const key = String(p._id);
    // Lanac do danas: poslednji period je onaj u kome je današnji dan
    const { periods } = buildPeriodChain(normalizeStoredDay(p.admissionDate), specsOf.get(key) ?? [], day, readmissionStart(p));
    const period = periods[periods.length - 1];
    if (!period) continue;
    const daysLeft = diffInDays(day, period.endDate);
    if (daysLeft < 0 || daysLeft > EXPIRY_WARNING_DAYS) continue;
    result.push({
      patientId: p._id,
      name: p.name,
      lastName: p.lastName,
      dossierNumber: dossierOf.get(key) ?? "",
      specificationId: period.spec?._id ?? null,
      startDate: period.startDate,
      endDate: period.endDate,
      daysLeft,
      totalPrice: period.spec?.totalPrice ?? 0,
      itemsCount: period.spec?.items?.length ?? 0,
    });
  }
  return result.sort((a, b) => a.daysLeft - b.daysLeft || a.lastName.localeCompare(b.lastName, "sr"));
}

export function expiryMessage(e: Pick<ExpiringSpecification, "name" | "lastName" | "endDate" | "daysLeft">): string {
  const who = `${e.name} ${e.lastName}`.trim();
  const end = formatDay(e.endDate);
  if (e.daysLeft === 0) return `Specifikacija za ${who} ističe danas (${end}) — pripremite obračun.`;
  return `Specifikacija za ${who} ističe za ${e.daysLeft} ${e.daysLeft === 1 ? "dan" : "dana"} (${end}) — pripremite obračun.`;
}

/**
 * Automatska obaveštenja šalje samo produkcijski server (Vercel) i testovi. Lokalni server
 * (razvoj, često povezan na pravu bazu) ih ne upisuje, osim uz SPEC_EXPIRY_NOTIFICATIONS=on.
 */
export const notificationsEnabled = () => {
  const flag = process.env.SPEC_EXPIRY_NOTIFICATIONS;
  if (flag === "off") return false;
  return flag === "on" || !!process.env.VERCEL || process.env.NODE_ENV === "test";
};

// Isti proces ne proverava češće od ovoga (početna i zvonce se osvežavaju svakog minuta)
const CHECK_EVERY_MS = 10 * 60_000;
let lastCheck = 0;
let running: Promise<number> | null = null;

/**
 * Obaveštenje svakoj osobi iz uprave za svaki period koji ističe — samo jednom po periodu
 * (ključ = korisnik + kraj perioda). Vraća broj novih obaveštenja.
 */
export async function notifyExpiringSpecifications({ force = false, day }: { force?: boolean; day?: Date } = {}): Promise<number> {
  if (!notificationsEnabled()) return 0;
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return 0;
  if (running) return running;
  lastCheck = Date.now();
  running = (async () => {
    const expiring = await listExpiringSpecifications(day);
    if (expiring.length === 0) return 0;
    const managers = await User.find({ role: { $in: [...MANAGER_ROLES] }, status: { $ne: "suspended" }, loginAllowed: { $ne: false } }).select("_id").lean();
    if (managers.length === 0) return 0;
    const wanted = expiring.map((e) => ({ e, key: `spec-expiry:${e.patientId}:${toDateKey(e.endDate)}` }));
    const existing = await Notification.find({ key: { $in: wanted.map((w) => w.key) } }).select("userId key").lean();
    const sent = new Set(existing.map((n) => `${n.userId}|${n.key}`));
    const docs = wanted.flatMap(({ e, key }) =>
      managers
        .filter((m) => !sent.has(`${m._id}|${key}`))
        .map((m) => ({ userId: m._id, type: "specification", message: expiryMessage(e), key, patientId: e.patientId }))
    );
    if (docs.length === 0) return 0;
    try {
      await Notification.insertMany(docs, { ordered: false });
    } catch (err) {
      // Paralelna provera je već upisala isto obaveštenje (jedinstven ključ) — to je u redu
      if ((err as { code?: number }).code !== 11000 && !(err as { writeErrors?: unknown[] }).writeErrors) throw err;
    }
    return docs.length;
  })();
  try {
    return await running;
  } catch (err) {
    console.error("Obaveštenja o isteku specifikacija:", err);
    lastCheck = 0;
    return 0;
  } finally {
    running = null;
  }
}

/** Za testove: sledeći poziv odmah proverava */
export const resetExpiryCheck = () => {
  lastCheck = 0;
};
