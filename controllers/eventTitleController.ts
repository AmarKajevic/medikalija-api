import type { Request, Response } from "express";
import EventTitle from "../models/EventTitle.js";
import { EVENT_CATEGORIES } from "../models/CalendarEvent.js";
import { errorMessage, httpError, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";

const fail = (res: Response, err: unknown) => {
  if ((err as { code?: number }).code === 11000) {
    return res.status(409).json({ success: false, message: "Taj naziv već postoji." });
  }
  res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
};

function readBody(body: Record<string, unknown> | undefined) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) throw httpError(400, "Upišite naziv događaja.");
  if (name.length > 160) throw httpError(400, "Naziv je predugačak (do 160 znakova).");
  const calendar = body?.calendar ? String(body.calendar) : null;
  if (calendar && !(EVENT_CATEGORIES as readonly string[]).includes(calendar)) throw httpError(400, "Nepoznata vrsta događaja.");
  return { name, calendar };
}

// GET /api/calendar/titles
export const listTitles = async (_req: Request, res: Response) => {
  try {
    const titles = await EventTitle.find().sort({ name: 1 }).collation({ locale: "sr" });
    res.json({ success: true, titles });
  } catch (err) {
    fail(res, err);
  }
};

export const createTitle = async (req: Request, res: Response) => {
  try {
    const title = await EventTitle.create({ ...readBody(req.body), createdBy: req.user._id });
    res.status(201).json({ success: true, title });
  } catch (err) {
    fail(res, err);
  }
};

export const updateTitle = async (req: Request, res: Response) => {
  try {
    const title = await EventTitle.findByIdAndUpdate(param(req, "id"), { $set: readBody(req.body) }, { new: true, runValidators: true });
    if (!title) return res.status(404).json({ success: false, message: "Naziv nije pronađen." });
    res.json({ success: true, title });
  } catch (err) {
    fail(res, err);
  }
};

// Događaji čuvaju sam tekst naziva, pa se naziv iz liste može slobodno obrisati
export const deleteTitle = async (req: Request, res: Response) => {
  try {
    const title = await EventTitle.findByIdAndDelete(param(req, "id"));
    if (!title) return res.status(404).json({ success: false, message: "Naziv nije pronađen." });
    res.json({ success: true, message: "Naziv je obrisan." });
  } catch (err) {
    fail(res, err);
  }
};
