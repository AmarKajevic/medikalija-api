import type { Request, Response } from "express";
import { errorMessage, statusOf } from "../utils/errors.js";
import { askAssistant, isAssistantEnabled, listFeedback, saveFeedback } from "../services/help/assistant.js";

// GET /api/help/status — da li je pomoćnik podešen (dugme "Pomoć" se prikazuje samo tada)
export const helpStatus = (_req: Request, res: Response) => {
  res.json({ success: true, enabled: isAssistantEnabled() });
};

// POST /api/help/ask { question, history?, page? } → { answer }
export const askHelp = async (req: Request, res: Response) => {
  try {
    const answer = await askAssistant(String(req.user?.role ?? ""), req.body ?? {});
    res.json({ success: true, answer });
  } catch (err) {
    res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};

// POST /api/help/feedback { question, answer, rating: "up"|"down", page? }
export const helpFeedback = async (req: Request, res: Response) => {
  try {
    await saveFeedback(req.user, req.body ?? {});
    res.json({ success: true });
  } catch (err) {
    res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};

// GET /api/help/feedback?rating=down — administrator pregleda ocene
export const helpFeedbackList = async (req: Request, res: Response) => {
  try {
    res.json({ success: true, feedback: await listFeedback(req.query.rating) });
  } catch (err) {
    res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};
