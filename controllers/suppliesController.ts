// Usluge perionice veša, higijenski paketi i dodatne fizikalne terapije: katalog opcija, unosi po korisniku, odobravanje,
// i "Osnovno" za karton korisnika (pokretljivost, cena iz ugovora, perionica, higijena).
import type { Request, Response } from "express";
import mongoose from "mongoose";
import SupplyOption from "../models/SupplyOption.js";
import SupplyEntry from "../models/SupplyEntry.js";
import SocialProfile from "../models/SocialProfile.js";
import NurseEntry from "../models/NurseEntry.js";
import { errorMessage, httpError, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";
import { isManagerRole } from "../middleware/requireRole.js";
import { round2 } from "../services/specificationCharges.js";
import { acceptSupplyEntry, createSupplyEntry, deleteSupplyEntry, parseKind, rejectSupplyEntry, stopSupplyEntry, updatePhysioEntry } from "../services/supplies.js";
import { addDays, today } from "../utils/dateUtils.js";

const fail = (res: Response, err: unknown) => {
  if ((err as { code?: number }).code === 11000) return res.status(409).json({ success: false, message: "Opcija sa tim nazivom već postoji." });
  res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
};

function readOption(body: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw httpError(400, "Naziv je obavezan.");
    if (name.length > 160) throw httpError(400, "Naziv je predugačak.");
    out.name = name;
  }
  if (!partial || body.priceRSD !== undefined) {
    const price = Number(body.priceRSD);
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000) throw httpError(400, "Cena mora biti 0 ili veća.");
    out.priceRSD = round2(price);
  }
  if (body.active !== undefined) out.active = !!body.active;
  return out;
}

// ---------- katalog ----------

// GET /api/supplies/options?kind=laundry&all=1
export const listOptions = async (req: Request, res: Response) => {
  try {
    const kind = parseKind(req.query.kind);
    const options = await SupplyOption.find({ kind, ...(req.query.all === "1" ? {} : { active: true }) }).sort({ name: 1 }).collation({ locale: "sr" });
    res.json({ success: true, options });
  } catch (err) {
    fail(res, err);
  }
};

export const createOption = async (req: Request, res: Response) => {
  try {
    const kind = parseKind(req.body?.kind);
    // Dodatna fizikalna se ne naplaćuje: opcija nema cenu
    const body = kind === "physio" ? { ...(req.body ?? {}), priceRSD: 0 } : (req.body ?? {});
    const option = await SupplyOption.create({ kind, ...readOption(body, false), createdBy: req.user._id });
    res.status(201).json({ success: true, option });
  } catch (err) {
    fail(res, err);
  }
};

export const updateOption = async (req: Request, res: Response) => {
  try {
    const option = await SupplyOption.findByIdAndUpdate(param(req, "id"), { $set: readOption(req.body ?? {}, true) }, { new: true, runValidators: true });
    if (!option) return res.status(404).json({ success: false, message: "Opcija nije pronađena." });
    res.json({ success: true, option });
  } catch (err) {
    fail(res, err);
  }
};

// Unosi čuvaju naziv i cenu, pa se opcija može obrisati
export const deleteOption = async (req: Request, res: Response) => {
  try {
    const option = await SupplyOption.findByIdAndDelete(param(req, "id"));
    if (!option) return res.status(404).json({ success: false, message: "Opcija nije pronađena." });
    res.json({ success: true, message: "Opcija je obrisana." });
  } catch (err) {
    fail(res, err);
  }
};

// ---------- unosi ----------

// GET /api/supplies/entries?kind=&patientId=&status=pending&limit=
export const listEntries = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.kind) filter.kind = parseKind(req.query.kind);
    if (req.query.patientId) {
      if (!mongoose.isValidObjectId(req.query.patientId)) throw httpError(400, "Neispravan korisnik.");
      filter.patient = req.query.patientId;
    }
    if (typeof req.query.status === "string" && req.query.status) filter.status = { $in: req.query.status.split(",") };
    // Mesečne usluge koje traju (za obustavu)
    if (req.query.running === "1") Object.assign(filter, { recurring: true, status: "accepted", endDate: null });
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
    const entries = await SupplyEntry.find(filter)
      .sort({ date: -1, createdAt: -1 })
      .limit(limit)
      .populate("patient", "name lastName")
      .populate("createdBy", "name lastName role")
      .lean();
    res.json({ success: true, entries });
  } catch (err) {
    fail(res, err);
  }
};

export const createEntry = async (req: Request, res: Response) => {
  try {
    const { entry, message } = await createSupplyEntry(req.body ?? {}, req.user);
    res.status(201).json({ success: true, entry, message });
  } catch (err) {
    fail(res, err);
  }
};

export const removeEntry = async (req: Request, res: Response) => {
  try {
    await deleteSupplyEntry(param(req, "id"), req.user);
    res.json({ success: true, message: "Unos je obrisan." });
  } catch (err) {
    fail(res, err);
  }
};

// PUT /api/supplies/entries/:id — izmena dodatne fizikalne terapije (opcija / puta nedeljno, datum, napomena)
export const updateEntry = async (req: Request, res: Response) => {
  try {
    const entry = await updatePhysioEntry(param(req, "id"), req.body ?? {});
    res.json({ success: true, entry, message: "Izmena je sačuvana." });
  } catch (err) {
    fail(res, err);
  }
};

export const acceptEntry = async (req: Request, res: Response) => {
  try {
    const { entry, message } = await acceptSupplyEntry(param(req, "id"), req.user);
    res.json({ success: true, entry, message });
  } catch (err) {
    fail(res, err);
  }
};

export const rejectEntry = async (req: Request, res: Response) => {
  try {
    const entry = await rejectSupplyEntry(param(req, "id"), req.user, req.body?.reason);
    res.json({ success: true, entry, message: "Odbijeno." });
  } catch (err) {
    fail(res, err);
  }
};

// POST /api/supplies/entries/:id/stop { endDate } — obustava mesečne usluge (prazno = ponovo traje)
export const stopEntry = async (req: Request, res: Response) => {
  try {
    const { entry, message } = await stopSupplyEntry(param(req, "id"), req.body?.endDate);
    res.json({ success: true, entry, message });
  } catch (err) {
    fail(res, err);
  }
};

// ---------- karton korisnika: "Osnovno" ----------

const ROOM_LABEL: Record<string, string> = { single: "jednokrevetna soba", double: "dvokrevetna soba", any: "soba po raspoloživosti" };
const CONTRACT_ROLES = ["admin", "main-nurse", "social-worker"];

// GET /api/supplies/patient/:id/facts
// Pokretljivost i samostalnost (socijalni karton) vidi osoblje; cenu iz ugovora uprava i socijalni radnik
export const patientFacts = async (req: Request, res: Response) => {
  try {
    const id = param(req, "id");
    if (!mongoose.isValidObjectId(id)) throw httpError(400, "Neispravan korisnik.");
    // option: paket, da se pri sledećem dodavanju ista usluga ponudi unapred izabrana
    const fields = "kind option name amount unitPriceRSD provider providerName date note status recurring endDate";
    const [profile, recent, monthly, physioDone] = await Promise.all([
      SocialProfile.findOne({ patient: id }).select("socialHealth contract").lean<{ socialHealth?: Record<string, string>; contract?: { priceEUR?: number | null; roomType?: string; categories?: number[] } }>(),
      SupplyEntry.find({ patient: id, recurring: { $ne: true }, status: { $ne: "rejected" } }).sort({ date: -1 }).limit(40).select(fields).lean(),
      // Mesečne usluge: one u toku (ili na odobrenju) i one obustavljene u poslednjih mesec dana
      SupplyEntry.find({ patient: id, recurring: true, status: { $in: ["pending", "accepted"] }, $or: [{ endDate: null }, { endDate: { $gte: addDays(today(), -31) } }] })
        .sort({ date: -1 })
        .select(fields)
        .lean(),
      // Urađene fizikalne terapije (redovne i vanredne): vidi ih svako ko vidi "Osnovno", i socijalni radnik
      NurseEntry.find({ patient: id, type: "physio", status: { $ne: "rejected" } })
        .sort({ performedAt: -1 })
        .limit(5)
        .select("name extra performedAt status chargedPrice")
        .lean(),
    ]);
    const entries = [...monthly, ...recent];
    const sh = profile?.socialHealth ?? {};
    // Cena iz ugovora: uvek se prikazuje upravi i socijalnom radniku (i kad još nije upisana)
    const contract = CONTRACT_ROLES.includes(req.user.role)
      ? {
          priceEUR: profile?.contract?.priceEUR ?? null,
          room: ROOM_LABEL[profile?.contract?.roomType ?? ""] ?? "",
          categories: profile?.contract?.categories ?? [],
        }
      : null;
    res.json({
      success: true,
      care: { mobility: sh.mobility ?? "", selfCare: sh.selfCare ?? "", communication: sh.communication ?? "" },
      contract,
      laundry: entries.filter((e) => e.kind === "laundry").slice(0, 5),
      hygiene: entries.filter((e) => e.kind === "hygiene").slice(0, 5),
      physio: entries.filter((e) => e.kind === "physio").slice(0, 5),
      physioDone,
      canManage: isManagerRole(req.user.role) || req.user.role === "social-worker",
    });
  } catch (err) {
    fail(res, err);
  }
};
