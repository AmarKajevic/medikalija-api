// Izdavanje lekova i potrošnog materijala sa stanja doma kuhinji.
// Stanje se umanjuje atomično (samo ako ima dovoljno); poništavanje vraća na stanje.
import type { Request, Response } from "express";
import type { Model } from "mongoose";
import Medicine from "../models/Medicine.js";
import Article from "../models/Articles.js";
import StockIssue, { STOCK_ISSUE_KINDS, type StockIssueKind } from "../models/StockIssue.js";
import { errorMessage, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";
import { recalcPackages, type PackagedStock } from "../utils/stock.js";
import { addDays, parseCalendarDay, today } from "../utils/dateUtils.js";

type StockDoc = PackagedStock & { _id: unknown; name: string; quantity: number; pricePerUnit?: number | null; price?: number | null };
const MODELS: Record<StockIssueKind, { model: Model<StockDoc>; price: "pricePerUnit" | "price"; missing: string; short: string }> = {
  medicine: { model: Medicine as unknown as Model<StockDoc>, price: "pricePerUnit", missing: "Lek nije pronađen.", short: "leka" },
  article: { model: Article as unknown as Model<StockDoc>, price: "price", missing: "Potrošni materijal nije pronađen.", short: "potrošnog materijala" },
};

const EPS = 1e-6;
const MAX_AMOUNT = 100_000;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const parseAmount = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n > 0 && n <= MAX_AMOUNT ? round4(n) : null;
};
const isKind = (v: unknown): v is StockIssueKind => STOCK_ISSUE_KINDS.includes(v as StockIssueKind);

async function changeStock(kind: StockIssueKind, itemId: unknown, delta: number) {
  const { model } = MODELS[kind];
  const filter = delta < 0 ? { _id: itemId, quantity: { $gte: -delta - EPS } } : { _id: itemId };
  const doc = await model.findOneAndUpdate(filter, [{ $set: { quantity: { $round: [{ $add: [{ $ifNull: ["$quantity", 0] }, delta] }, 4] } } }], { new: true });
  if (doc) {
    recalcPackages(doc);
    await model.updateOne({ _id: doc._id }, { $set: { packageCount: doc.packageCount } });
  }
  return doc;
}

/** GET /api/stock-issues?from=YYYY-MM-DD&to=YYYY-MM-DD — podrazumevano tekući mesec */
export const getStockIssues = async (req: Request, res: Response) => {
  try {
    const now = today();
    const from = parseCalendarDay(req.query.from) ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const to = parseCalendarDay(req.query.to) ?? now;
    const issues = await StockIssue.find({ department: "kitchen", date: { $gte: from, $lt: addDays(to, 1) } })
      .sort({ date: -1, createdAt: -1 })
      .populate("createdBy", "name lastName")
      .lean();
    return res.json({ success: true, issues });
  } catch (err) {
    return res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};

/** POST /api/stock-issues { kind, itemId, amount, date?, note? } */
export const createStockIssue = async (req: Request, res: Response) => {
  try {
    const { kind, itemId } = req.body ?? {};
    const amount = parseAmount(req.body?.amount);
    if (!isKind(kind) || !itemId || amount === null) {
      return res.status(400).json({ success: false, message: "Izaberite lek ili potrošni materijal i upišite ispravnu količinu." });
    }
    const date = req.body?.date ? parseCalendarDay(req.body.date) : today();
    if (!date) return res.status(400).json({ success: false, message: "Neispravan datum." });
    if (date > today()) return res.status(400).json({ success: false, message: "Datum ne može biti u budućnosti." });
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 300) : "";

    const cfg = MODELS[kind];
    const item = await cfg.model.findById(itemId).catch(() => null);
    if (!item) return res.status(404).json({ success: false, message: cfg.missing });
    const taken = await changeStock(kind, itemId, -amount);
    if (!taken) {
      return res.status(400).json({ success: false, message: `Nedovoljno ${cfg.short} na stanju doma (traženo ${amount}, dostupno ${round4(item.quantity || 0)}).` });
    }
    try {
      const issue = await StockIssue.create({
        department: "kitchen",
        kind,
        item: item._id,
        name: item.name,
        amount,
        unitPrice: Number(item[cfg.price]) || 0,
        date,
        note,
        createdBy: req.user._id,
      });
      return res.status(201).json({ success: true, issue, remaining: taken.quantity });
    } catch (err) {
      await changeStock(kind, itemId, amount); // zapis nije sačuvan → stanje se vraća
      throw err;
    }
  } catch (err) {
    return res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};

/** DELETE /api/stock-issues/:id — uneto greškom: briše se i količina se vraća na stanje */
export const deleteStockIssue = async (req: Request, res: Response) => {
  try {
    const issue = await StockIssue.findByIdAndDelete(param(req, "id")).catch(() => null);
    if (!issue) return res.status(404).json({ success: false, message: "Zapis nije pronađen." });
    const back = await changeStock(issue.kind, issue.item, issue.amount);
    return res.json({
      success: true,
      message: back ? `Vraćeno na stanje: ${issue.name} (${issue.amount}).` : `Zapis je obrisan; „${issue.name}“ više ne postoji u šifarniku, pa stanje nije vraćeno.`,
    });
  } catch (err) {
    return res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });
  }
};
