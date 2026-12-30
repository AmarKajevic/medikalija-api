// Usluge perionice veša, higijenski paketi i dodatne fizikalne terapije (vidi models/SupplyEntry.ts):
//  - od doma + uneo admin/glavna sestra → odmah u specifikaciju (stavka na poslednjem mestu);
//  - od doma + uneo socijalni radnik → čeka odobrenje uprave (obaveštenje upravi);
//  - od srodnika/staratelja/korisnika/drugog → samo se beleži.
// Brisanjem stavke iz specifikacije unos se vraća na odobrenje (vidi removeSpecItem).
// Mesečna usluga (recurring): posle odobrenja se sama naplaćuje u svakom redovnom periodu od
// datuma početka dok je uprava ne obustavi (datum prestanka); obustavom se uklanja iz perioda
// koji počinju posle tog datuma.
import mongoose from "mongoose";
import Patient from "../models/Patient.js";
import SupplyOption, { SUPPLY_KINDS, SUPPLY_KIND_LABEL, type SupplyKind } from "../models/SupplyOption.js";
import SupplyEntry, { SUPPLY_PROVIDERS, type SupplyEntryDoc, type SupplyProvider } from "../models/SupplyEntry.js";
import { isManagerRole } from "../middleware/requireRole.js";
import { httpError } from "../utils/errors.js";
import { resolveTargetSpecification } from "./getOrCreateActiveSpecification.js";
import Specification, { type SpecificationDoc } from "../models/Specification.js";
import { normalizeStoredDay, parseCalendarDay, today } from "../utils/dateUtils.js";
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
const ITEM_PREFIX: Record<SupplyKind, string> = { laundry: "Perionica veša", hygiene: "Higijenski paket", physio: "Dodatna fizikalna terapija" /* ne naplaćuje se */ };
const specItemName = (kind: SupplyKind, name: string) => `${ITEM_PREFIX[kind]} — ${name}`;

export interface NewSupplyEntry {
  kind: unknown;
  patientId: unknown;
  optionId: unknown;
  amount?: unknown;
  provider: unknown;
  providerName?: unknown;
  date?: unknown;
  note?: unknown;
  /** Naplaćuje se svakog meseca (perioda) dok se ne obustavi */
  recurring?: unknown;
  /** Dodatna fizikalna bez opcije: koliko puta nedeljno (upisuje se kao "2 puta nedeljno") */
  timesPerWeek?: unknown;
}

/** "1 put nedeljno", "2 puta nedeljno" */
export const weeklyText = (n: number) => `${n} ${n === 1 ? "put" : "puta"} nedeljno`;

export async function createSupplyEntry(input: NewSupplyEntry, user: Actor) {
  const kind = parseKind(input.kind);
  if (!mongoose.isValidObjectId(input.patientId)) throw httpError(400, "Izaberite korisnika.");
  const patient = await Patient.findById(input.patientId).select("name lastName dischargeDate").lean<{ _id: mongoose.Types.ObjectId; name: string; lastName: string; dischargeDate?: Date | null }>();
  if (!patient) throw httpError(404, "Korisnik nije pronađen.");
  if (patient.dischargeDate) throw httpError(400, "Korisnik je otpušten.");
  // Dodatna fizikalna može i bez opcije: samo broj puta nedeljno (unos novog korisnika, karton)
  const weekly = kind === "physio" && (input.optionId === undefined || input.optionId === "" || input.optionId === null) ? Number(input.timesPerWeek) : null;
  if (weekly !== null && !(Number.isInteger(weekly) && weekly >= 1 && weekly <= 21)) throw httpError(400, "Upišite koliko puta nedeljno (1–21).");
  let option: { _id: mongoose.Types.ObjectId; name: string; priceRSD: number } | null = null;
  if (weekly === null) {
    if (!mongoose.isValidObjectId(input.optionId)) throw httpError(400, "Izaberite opciju.");
    option = await SupplyOption.findOne({ _id: input.optionId, kind, active: true }).lean();
    if (!option) throw httpError(404, "Opcija nije pronađena.");
  }
  const amount = weekly !== null ? 1 : input.amount === undefined || input.amount === "" ? 1 : round2(input.amount);
  if (!(amount > 0) || amount > 1000) throw httpError(400, "Količina mora biti veća od nule.");
  if (kind !== "physio" && (typeof input.provider !== "string" || !(SUPPLY_PROVIDERS as readonly string[]).includes(input.provider))) throw httpError(400, "Izaberite od koga je.");
  // Dodatna fizikalna terapija: samo evidencija (koliko je dodeljeno), ne naplaćuje se
  const recordOnly = kind === "physio";
  const provider = (recordOnly ? "home" : input.provider) as SupplyProvider;
  const recurring = !recordOnly && provider === "home" && input.recurring === true;
  // Mesečna usluga: datum je kalendarski dan početka (poredi se sa periodima)
  const date = recurring ? (input.date ? parseCalendarDay(input.date) : today()) : input.date ? new Date(String(input.date)) : new Date();
  if (!date || Number.isNaN(date.getTime())) throw httpError(400, "Neispravan datum.");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

  const entry = await SupplyEntry.create({
    kind,
    patient: patient._id,
    option: option?._id ?? null,
    name: option ? option.name : weeklyText(weekly!),
    unitPriceRSD: option?.priceRSD ?? 0,
    amount,
    provider,
    providerName: text(input.providerName, 120),
    date,
    note: text(input.note, 500),
    createdBy: user._id,
    status: provider === "home" && !recordOnly ? "pending" : "logged",
    recurring,
  });

  if (recordOnly) return { entry, message: "Zabeleženo." };
  if (provider !== "home") return { entry, message: "Zabeleženo (ne naplaćuje se)." };
  // Uprava: odmah u specifikaciju; socijalni radnik: čeka odobrenje
  if (isManagerRole(user.role)) {
    const res = await acceptSupplyEntry(entry._id, user);
    return { entry: res.entry, message: res.message };
  }
  await notifyManagers("specification", `${SUPPLY_KIND_LABEL[kind]}: „${entry.name}” za ${patient.name} ${patient.lastName} čeka odobrenje.`);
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
  if (entry.recurring) return acceptRecurring(entry, user);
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
  // Dodatna fizikalna je samo evidencija (ne naplaćuje se): briše je svako ko vodi dodatne usluge
  if (!manager && entry.kind !== "physio" && (String(entry.createdBy) !== String(user._id) || entry.status === "accepted" || entry.status === "processing")) {
    throw httpError(403, "Možete obrisati samo svoje unose koji još nisu u specifikaciji.");
  }
  if (entry.status === "processing") throw httpError(409, "Unos je upravo u obradi. Pokušajte ponovo.");
  await SupplyEntry.deleteOne({ _id: entry._id });
  if (entry.status === "accepted" && entry.specification && entry.specItem) {
    await removeSpecItem(entry.specification, entry.specItem).catch(() => {});
  }
  for (const c of entry.charges ?? []) {
    if (c.specItem) await removeSpecItem(c.specification, c.specItem).catch(() => {});
  }
}

/**
 * Izmena dodatne fizikalne terapije (samo evidencija, bez naplate): opcija ili koliko puta
 * nedeljno, datum od kada i napomena. Perionica i higijena se ne menjaju (briše se pa unosi ponovo,
 * jer su naplaćene u specifikaciji).
 */
export async function updatePhysioEntry(entryId: unknown, input: { optionId?: unknown; timesPerWeek?: unknown; date?: unknown; note?: unknown }) {
  const entry = await SupplyEntry.findById(entryId).catch(() => null);
  if (!entry) throw httpError(404, "Unos nije pronađen.");
  if (entry.kind !== "physio") throw httpError(400, "Menja se samo dodatna fizikalna terapija.");
  if (input.optionId !== undefined || input.timesPerWeek !== undefined) {
    const weekly = input.optionId === undefined || input.optionId === "" || input.optionId === null ? Number(input.timesPerWeek) : null;
    if (weekly !== null) {
      if (!(Number.isInteger(weekly) && weekly >= 1 && weekly <= 21)) throw httpError(400, "Upišite koliko puta nedeljno (1–21).");
      entry.set({ option: null, name: weeklyText(weekly) });
    } else {
      if (!mongoose.isValidObjectId(input.optionId)) throw httpError(400, "Izaberite opciju.");
      const option = await SupplyOption.findOne({ _id: input.optionId, kind: "physio" }).lean<{ _id: mongoose.Types.ObjectId; name: string }>();
      if (!option) throw httpError(404, "Opcija nije pronađena.");
      entry.set({ option: option._id, name: option.name });
    }
  }
  if (input.date !== undefined) {
    const date = input.date ? new Date(String(input.date)) : null;
    if (!date || Number.isNaN(date.getTime())) throw httpError(400, "Neispravan datum.");
    entry.date = date;
  }
  if (input.note !== undefined) entry.note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
  await entry.save();
  return entry;
}

// ---------- mesečne usluge ----------

type RecurringEntry = Pick<SupplyEntryDoc, "_id" | "kind" | "name" | "amount" | "unitPriceRSD" | "createdBy" | "date" | "endDate" | "charges">;

/** Da li se mesečna usluga naplaćuje u periodu: bar jedan dan preklapanja */
function coversPeriod(entry: Pick<RecurringEntry, "date" | "endDate">, spec: Pick<SpecificationDoc, "startDate" | "endDate">) {
  const start = normalizeStoredDay(entry.date);
  const end = normalizeStoredDay(entry.endDate);
  const pStart = normalizeStoredDay(spec.startDate);
  const pEnd = normalizeStoredDay(spec.endDate);
  if (!start || !pStart || !pEnd) return false;
  return start <= pEnd && (!end || end >= pStart);
}

/** Naplata u jednom periodu; zauzimanje mesta u `charges` sprečava dvostruku naplatu */
async function chargePeriod(entry: RecurringEntry, spec: SpecificationDoc) {
  const claimed = await SupplyEntry.updateOne(
    { _id: entry._id, status: "accepted", "charges.specification": { $ne: spec._id } },
    { $push: { charges: { specification: spec._id, specItem: null, price: 0 } } }
  );
  if (!claimed.modifiedCount) return;
  try {
    const res = await addServiceCharge(spec, {
      name: specItemName(entry.kind as SupplyKind, entry.name),
      times: entry.amount,
      unitPrice: entry.unitPriceRSD,
      createdBy: entry.createdBy,
      category: entry.kind as SupplyKind,
    });
    await SupplyEntry.updateOne({ _id: entry._id, "charges.specification": spec._id }, { $set: { "charges.$.specItem": res.itemId, "charges.$.price": res.price } });
  } catch (err) {
    await SupplyEntry.updateOne({ _id: entry._id }, { $pull: { charges: { specification: spec._id } } });
    throw err;
  }
}

/** Uklanja naplatu iz perioda (npr. posle obustave pre početka perioda) */
async function unchargePeriod(entryId: unknown, charge: { specification: unknown; specItem?: unknown }) {
  await SupplyEntry.updateOne({ _id: entryId }, { $pull: { charges: { specification: charge.specification } } });
  if (charge.specItem) await removeSpecItem(charge.specification as mongoose.Types.ObjectId, charge.specItem as mongoose.Types.ObjectId).catch(() => {});
}

/**
 * Usklađuje mesečne usluge korisnika sa jednim redovnim periodom: dodaje one koje ga pokrivaju,
 * a uklanja one koje ga više ne pokrivaju (obustavljene pre početka perioda, pomeren period).
 * Poziva se kad se specifikacija otvori, pa i periodi napravljeni kasnije dobiju naplatu.
 */
export async function syncRecurringForSpec<T extends SpecificationDoc | null>(spec: T): Promise<T> {
  if (!spec || spec.nonStandard) return spec;
  const entries = await SupplyEntry.find({ patient: spec.patientId, recurring: true, status: "accepted" });
  let changed = false;
  for (const entry of entries) {
    const charge = entry.charges.find((c) => String(c.specification) === String(spec._id));
    const covers = coversPeriod(entry, spec);
    if (covers && !charge) {
      await chargePeriod(entry, spec);
      changed = true;
    } else if (!covers && charge && !charge.skipped) {
      await unchargePeriod(entry._id, charge);
      changed = true;
    }
  }
  if (!changed) return spec;
  return ((await Specification.findById(spec._id)) ?? spec) as T;
}

/** Svi postojeći redovni periodi korisnika (posle odobrenja ili obustave) */
async function syncAllPeriods(patientId: unknown) {
  const specs = await Specification.find({ patientId, nonStandard: { $ne: true } }).sort({ startDate: 1 });
  for (const spec of specs) await syncRecurringForSpec(spec);
}

async function acceptRecurring(entry: SupplyEntryDoc, user: Actor) {
  const saved = await SupplyEntry.findOneAndUpdate(
    { _id: entry._id, status: "processing" },
    { $set: { status: "accepted", reviewedBy: user._id, reviewedAt: new Date(), rejectReason: "" } },
    { new: true }
  );
  try {
    // Period u koji pada početak (pravi se ako ne postoji), pa svi postojeći periodi
    await resolveTargetSpecification(entry.patient, { at: entry.date }).catch(() => null);
    await syncAllPeriods(entry.patient);
  } catch (err) {
    await SupplyEntry.updateOne({ _id: entry._id }, { $set: { status: "pending", reviewedBy: null, reviewedAt: null } });
    throw err;
  }
  return { entry: (await SupplyEntry.findById(entry._id)) ?? saved!, message: "Odobreno — naplaćuje se svakog meseca dok se ne obustavi." };
}

/**
 * Obustava mesečne usluge (uprava): datum kada je korisnik prestao da je koristi. Iz perioda koji
 * počinju posle tog datuma naplata se uklanja. Prazan datum = usluga ponovo traje.
 */
export async function stopSupplyEntry(entryId: unknown, endDateInput: unknown) {
  const entry = await SupplyEntry.findById(entryId).catch(() => null);
  if (!entry) throw httpError(404, "Unos nije pronađen.");
  if (!entry.recurring) throw httpError(400, "Samo mesečna usluga se obustavlja.");
  if (entry.status !== "accepted") throw httpError(409, "Usluga još nije odobrena.");
  let endDate: Date | null = null;
  if (endDateInput !== null && endDateInput !== undefined && endDateInput !== "") {
    endDate = parseCalendarDay(endDateInput);
    if (!endDate) throw httpError(400, "Neispravan datum.");
    const start = normalizeStoredDay(entry.date);
    if (start && endDate < start) throw httpError(400, "Datum prestanka ne može biti pre početka usluge.");
  }
  await SupplyEntry.updateOne({ _id: entry._id }, { $set: { endDate } });
  await syncAllPeriods(entry.patient);
  const saved = await SupplyEntry.findById(entry._id);
  return { entry: saved!, message: endDate ? "Usluga je obustavljena." : "Usluga ponovo traje." };
}
