// Kombinacije stavki: pravi ih admin, uprava ih dodaje u specifikaciju (vidi services/bundles.ts)
import type { Request, Response } from "express";
import ItemBundle from "../models/ItemBundle.js";
import { errorMessage, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";
import { chargeBundle, listChoices, readBundle } from "../services/bundles.js";

const fail = (res: Response, err: unknown) => {
  if ((err as { code?: number }).code === 11000) return res.status(409).json({ success: false, message: "Kombinacija sa tim nazivom već postoji." });
  res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
};

// GET /api/bundles?all=1
export const listBundles = async (req: Request, res: Response) => {
  try {
    const bundles = await ItemBundle.find(req.query.all === "1" ? {} : { active: true }).sort({ name: 1 }).collation({ locale: "sr" }).lean();
    res.json({ success: true, bundles });
  } catch (err) {
    fail(res, err);
  }
};

// GET /api/bundles/choices — šta može da se stavi u kombinaciju, sa cenama
export const bundleChoices = async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, choices: await listChoices() });
  } catch (err) {
    fail(res, err);
  }
};

export const createBundle = async (req: Request, res: Response) => {
  try {
    const bundle = await ItemBundle.create({ ...(await readBundle(req.body ?? {})), createdBy: req.user._id });
    res.status(201).json({ success: true, bundle, message: "Kombinacija je sačuvana." });
  } catch (err) {
    fail(res, err);
  }
};

export const updateBundle = async (req: Request, res: Response) => {
  try {
    const bundle = await ItemBundle.findByIdAndUpdate(param(req, "id"), { $set: await readBundle(req.body ?? {}) }, { new: true, runValidators: true }).catch(() => null);
    if (!bundle) return res.status(404).json({ success: false, message: "Kombinacija nije pronađena." });
    res.json({ success: true, bundle, message: "Kombinacija je izmenjena." });
  } catch (err) {
    fail(res, err);
  }
};

export const deleteBundle = async (req: Request, res: Response) => {
  try {
    const bundle = await ItemBundle.findByIdAndDelete(param(req, "id")).catch(() => null);
    if (!bundle) return res.status(404).json({ success: false, message: "Kombinacija nije pronađena." });
    res.json({ success: true, message: "Kombinacija je obrisana." });
  } catch (err) {
    fail(res, err);
  }
};

// POST /api/bundles/:id/charge { patientId, specificationId? }
export const chargeBundleToPatient = async (req: Request, res: Response) => {
  try {
    const result = await chargeBundle(param(req, "id"), { patientId: req.body?.patientId, specificationId: req.body?.specificationId }, req.user);
    res.status(result.partial ? 200 : 201).json({ success: true, ...result });
  } catch (err) {
    fail(res, err);
  }
};
