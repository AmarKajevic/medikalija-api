// Usluge perionice veša i higijenski paketi (vidi models/SupplyEntry.ts):
//  - od doma + uneo admin/glavna sestra → odmah u specifikaciju (stavka na poslednjem mestu);
//  - od doma + uneo socijalni radnik → čeka odobrenje uprave (obaveštenje upravi);
//  - od srodnika/staratelja/korisnika/drugog → samo se beleži.
// Brisanjem stavke iz specifikacije unos se vraća na odobrenje (vidi removeSpecItem).
import mongoose from "mongoose";
import Patient from "../models/Patient.js";
import SupplyOption, { SUPPLY_KINDS, SUPPLY_KIND_LABEL, type SupplyKind } from "../models/SupplyOption.js";
import SupplyEntry, { SUPPLY_PROVIDERS, type SupplyProvider } from "../models/SupplyEntry.js";
import { isManagerRole } from "../middleware/requireRole.js";
import { httpError } from "../utils/errors.js";
import { resolveTargetSpecification } from "./getOrCreateActiveSpecification.js";
import { addServiceCharge, removeSpecItem, round2 } from "./specificationCharges.js";
import { notifyManagers } from "./notificationService.js";

type Actor = { _id: mongoose.Types.ObjectId | string; role: string; name?: string; lastName?: string };

export const PROVIDER_LABEL: Record<SupplyProvider, string> = { home: "od doma", relative: "od srodnika", guardian: "od staratelja", self: "od korisnika", other: "drugo" };
const STALE_LOCK_MS = 2 * 60_000;

export const parseKind = (v: unknown): SupplyKind => {
  if (typeof v !== "string" || !(SUPPLY_KINDS as readonly string[]).includes(v)) throw httpError(400, "Nepoznata vrsta (perionica ili higijenski paket).");
  return v as SupplyKind;
};

/** Naziv stavke u specifikaciji, npr. "Perionica veša — Pranje i peglanje" */
const specItemName = (kind: SupplyKind, name: string) => `${kind === "laundry" ? "Perionica veša" : "Higijenski paket"} — ${name}`;

export interface NewSupplyEntry {
  kind: unknown;
  patientId: unknown;
  optionId: unknown;
  amount?: unknown;
  provider: unknown;
  providerName?: unknown;
  date?: unknown;
  note?: unknown;
}

export async function createSupplyEntry(input: NewSupplyEntry, user: Actor) {
  const kind = parseKind(input.kind);
  if (!mongoose.isValidObjectId(input.patientId)) throw httpError(400, "Izaberite korisnika.");
  const patient = await Patient.findById(input.patientId).select("name lastName dischargeDate").lean<{ _id: mongoose.Types.ObjectId; name: string; lastName: string; dischargeDate?: Date | null }>();
  if (!patient) throw httpError(404, "Korisnik nije pronađen.");
  if (patient.dischargeDate) throw httpError(400, "Korisnik je otpušten.");
  if (!mongoose.isValidObjectId(input.optionId)) throw httpError(400, "Izaberite opciju.");
  const option = await SupplyOption.findOne({ _id: input.optionId, kind, active: true }).lean();
  if (!option) throw httpError(404, "Opcija nije pronađena.");
  const amount = input.amount === undefined || input.amount === "" ? 1 : round2(input.amount);
  if (!(amount > 0) || amount > 1000) throw httpError(400, "Količina mora biti veća od nule.");
  if (typeof input.provider !== "string" || !(SUPPLY_PROVIDERS as readonly string[]).includes(input.provider)) throw httpError(400, "Izaberite od koga je.");
  const provider = input.provider as SupplyProvider;
  const date = input.date ? new Date(String(input.date)) : new Date();
  if (Number.isNaN(date.getTime())) throw httpError(400, "Neispravan datum.");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

  const entry = await SupplyEntry.create({
    kind,
    patient: patient._id,
    option: option._id,
    name: option.name,
    unitPriceRSD: option.priceRSD,
    amount,
    provider,
    providerName: text(input.providerName, 120),
    date,
    note: text(input.note, 500),
    createdBy: user._id,
    status: provider === "home" ? "pending" : "logged",
  });

  if (provider !== "home") return { entry, message: "Zabeleženo (ne naplaćuje se)." };
  // Uprava: odmah u specifikaciju; socijalni radnik: čeka odobrenje
  if (isManagerRole(user.role)) {
    const res = await acceptSupplyEntry(entry._id, user);
    return { entry: res.entry, message: res.message };
  }
  await notifyManagers("specification", `${SUPPLY_KIND_LABEL[kind]}: „${option.name}” za ${patient.name} ${patient.lastName} čeka odobrenje.`);
  return { entry, message: "Poslato upravi na odobrenje." };
}

/** Prihvata unos: naplata u specifikaciji perioda u koji pada datum unosa */
export async function acceptSupplyEntry(entryId: unknown, user: Actor, specificationId?: unknown) {
  const entry = await SupplyEntry.findOneAndUpdate(
    { _id: entryId, $or: [{ status: "pending" }, { status: "processing", updatedAt: { $lt: new Date(Date.now() - STALE_LOCK_MS) } }] },
    { $set: { status: "processing" } },
    { new: true }
  ).catch(() => null);
  if (!entry) {
    const existing = await SupplyEntry.findById(entryId).catch(() => null);
    if (!existing) throw httpError(404, "Unos nije pronađen.");
    throw httpError(409, existing.status === "accepted" ? "Unos je već prihvaćen." : existing.status === "rejected" ? "Unos je već odbijen." : "Unos se ne naplaćuje.");
  }
  try {
    const spec = await resolveTargetSpecification(entry.patient, { at: entry.date, specificationId });
    const res = await addServiceCharge(spec, {
      name: specItemName(entry.kind as SupplyKind, entry.name),
      times: entry.amount,
      unitPrice: entry.unitPriceRSD,
      createdBy: entry.createdBy,
      category: entry.kind as SupplyKind,
    });
    const saved = await SupplyEntry.findOneAndUpdate(
      { _id: entry._id },
      { $set: { status: "accepted", reviewedBy: user._id, reviewedAt: new Date(), specification: spec._id, specItem: res.itemId, chargedPrice: res.price, rejectReason: "" } },
      { new: true }
    );
    return { entry: saved!, message: "Dodato u specifikaciju." };
  } catch (err) {
    await SupplyEntry.updateOne({ _id: entry._id, status: "processing" }, { $set: { status: "pending" } });
    throw err;
  }
}

export async function rejectSupplyEntry(entryId: unknown, user: Actor, reason: unknown) {
  const saved = await SupplyEntry.findOneAndUpdate(
    { _id: entryId, status: "pending" },
    { $set: { status: "rejected", reviewedBy: user._id, reviewedAt: new Date(), rejectReason: typeof reason === "string" ? reason.trim().slice(0, 300) : "" } },
    { new: true }
  ).catch(() => null);
  if (!saved) throw httpError(409, "Unos nije na čekanju.");
  return saved;
}

/**
 * Brisanje unosa. Socijalni radnik briše samo svoje unose koji nisu naplaćeni; uprava sve —
 * naplaćen unos se uklanja i iz specifikacije.
 */
export async function deleteSupplyEntry(entryId: unknown, user: Actor) {
  const entry = await SupplyEntry.findById(entryId).catch(() => null);
  if (!entry) throw httpError(404, "Unos nije pronađen.");
  const manager = isManagerRole(user.role);
  if (!manager && (String(entry.createdBy) !== String(user._id) || entry.status === "accepted" || entry.status === "processing")) {
    throw httpError(403, "Možete obrisati samo svoje unose koji još nisu u specifikaciji.");
  }
  if (entry.status === "processing") throw httpError(409, "Unos je upravo u obradi. Pokušajte ponovo.");
  await SupplyEntry.deleteOne({ _id: entry._id });
  if (entry.status === "accepted" && entry.specification && entry.specItem) {
    await removeSpecItem(entry.specification, entry.specItem).catch(() => {});
  }
}
