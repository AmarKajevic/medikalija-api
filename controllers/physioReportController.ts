import type { Request, Response } from "express";
import mongoose from "mongoose";
import PhysioReport, { MOBILITY_LEVELS, PHYSIO_REPORT_TYPES, type MobilityLevel, type PhysioReportType } from "../models/PhysioReport.js";
import Patient from "../models/Patient.js";
import { errorMessage, httpError, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";

const fail = (res: Response, err: unknown) => res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });

const populate = <Q extends { populate: (path: string, select: string) => Q }>(q: Q) =>
  q.populate("patient", "name lastName dateOfBirth").populate("author", "name lastName role");

const text = (v: unknown, max: number, field: string) => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw httpError(400, `Polje "${field}" mora biti tekst.`);
  if (v.length > max) throw httpError(400, `Polje "${field}" je predugačko.`);
  return v.trim();
};

function parseReport(body: Record<string, unknown>) {
  const type = (body.type ?? "control") as PhysioReportType;
  if (!PHYSIO_REPORT_TYPES.includes(type)) throw httpError(400, "Nepoznata vrsta izveštaja.");

  const visitDate = new Date(String(body.visitDate ?? ""));
  if (!body.visitDate || Number.isNaN(visitDate.getTime())) throw httpError(400, "Datum je obavezan.");
  if (visitDate.getTime() > Date.now() + 24 * 3_600_000) throw httpError(400, "Datum ne može biti u budućnosti.");

  const mobility = body.mobility ? (String(body.mobility) as MobilityLevel) : null;
  if (mobility && !MOBILITY_LEVELS.includes(mobility)) throw httpError(400, "Nepoznat nivo pokretljivosti.");

  let pain: number | null = null;
  if (body.pain !== undefined && body.pain !== null && body.pain !== "") {
    pain = Number(String(body.pain).replace(",", "."));
    if (!Number.isFinite(pain) || pain < 0 || pain > 10) throw httpError(400, "Bol se upisuje od 0 do 10.");
    pain = Math.round(pain);
  }

  return {
    type,
    visitDate,
    diagnosis: text(body.diagnosis, 2000, "Dijagnoza"),
    anamnesis: text(body.anamnesis, 10000, "Anamneza"),
    findings: text(body.findings, 10000, "Funkcionalni status"),
    mobility,
    pain,
    goals: text(body.goals, 5000, "Ciljevi"),
    therapy: text(body.therapy, 10000, "Terapija"),
    progress: text(body.progress, 10000, "Tok i rezultat"),
    recommendation: text(body.recommendation, 5000, "Preporuka"),
    therapistName: text(body.therapistName, 120, "Fizioterapeut"),
  };
}

/** Nacrte vidi samo autor; potpisane vide svi koji imaju pristup */
const visibleTo = (req: Request) => ({ $or: [{ status: "signed" }, { author: req.user._id }] });

async function ownDraft(req: Request) {
  const report = await PhysioReport.findById(param(req, "id")).catch(() => null);
  if (!report) throw httpError(404, "Izveštaj nije pronađen.");
  if (String(report.author) !== String(req.user._id)) throw httpError(403, "Izveštaj može da menja samo onaj ko ga je napisao.");
  if (report.status !== "draft") throw httpError(409, "Potpisan izveštaj se ne menja.");
  return report;
}

// GET /api/physio-reports?patientId=&mine=1&status=draft|signed&limit=
export const listPhysioReports = async (req: Request, res: Response) => {
  try {
    const q = req.query as Record<string, string | undefined>;
    const filter: Record<string, unknown> = { ...visibleTo(req) };
    if (q.patientId) {
      if (!mongoose.isValidObjectId(q.patientId)) throw httpError(400, "Neispravan pacijent.");
      filter.patient = q.patientId;
    }
    if (q.mine === "1") filter.author = req.user._id;
    if (q.status === "draft" || q.status === "signed") filter.status = q.status;
    const limit = Math.min(Math.max(Number(q.limit) || 200, 1), 1000);
    const reports = await populate(PhysioReport.find(filter).sort({ visitDate: -1 }).limit(limit));
    res.json({ success: true, reports });
  } catch (err) {
    fail(res, err);
  }
};

export const getPhysioReport = async (req: Request, res: Response) => {
  try {
    const report = await populate(PhysioReport.findOne({ _id: param(req, "id"), ...visibleTo(req) })).catch(() => null);
    if (!report) return res.status(404).json({ success: false, message: "Izveštaj nije pronađen." });
    res.json({ success: true, report });
  } catch (err) {
    fail(res, err);
  }
};

export const createPhysioReport = async (req: Request, res: Response) => {
  try {
    const patientId = req.body?.patientId;
    if (!mongoose.isValidObjectId(patientId) || !(await Patient.exists({ _id: patientId }))) throw httpError(400, "Izaberite korisnika.");
    const report = await PhysioReport.create({ ...parseReport(req.body ?? {}), patient: patientId, author: req.user._id });
    res.status(201).json({ success: true, report: await populate(PhysioReport.findById(report._id)) });
  } catch (err) {
    fail(res, err);
  }
};

export const updatePhysioReport = async (req: Request, res: Response) => {
  try {
    const report = await ownDraft(req);
    report.set(parseReport(req.body ?? {}));
    await report.save();
    res.json({ success: true, report: await populate(PhysioReport.findById(report._id)) });
  } catch (err) {
    fail(res, err);
  }
};

// Potpis zaključava izveštaj
export const signPhysioReport = async (req: Request, res: Response) => {
  try {
    const report = await ownDraft(req);
    if (!report.findings && !report.therapy && !report.progress) throw httpError(400, "Pre potpisivanja upišite funkcionalni status, terapiju ili tok terapije.");
    const signed = await PhysioReport.findOneAndUpdate({ _id: report._id, status: "draft" }, { $set: { status: "signed", signedAt: new Date() } }, { new: true });
    if (!signed) throw httpError(409, "Izveštaj je već potpisan.");
    res.json({ success: true, report: await populate(PhysioReport.findById(report._id)) });
  } catch (err) {
    fail(res, err);
  }
};

export const deletePhysioReport = async (req: Request, res: Response) => {
  try {
    const report = await ownDraft(req);
    await PhysioReport.deleteOne({ _id: report._id, status: "draft" });
    res.json({ success: true, message: "Nacrt je obrisan." });
  } catch (err) {
    fail(res, err);
  }
};
