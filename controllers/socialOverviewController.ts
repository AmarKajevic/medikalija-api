// Pregled socijalnog rada za početnu stranu: za svakog korisnika na smeštaju SAMO koja su polja za
// obrasce popunjena (bez vrednosti), oznake izbora, broj aktivnosti i stručni dokumenti tekućeg boravka —
// aplikacija iz toga računa fazu prijema ("Sledeći korak").
import type { Request, Response } from "express";
import Patient from "../models/Patient.js";
import SocialDocument from "../models/SocialDocument.js";
import { currentStayFrom } from "../services/patientStay.js";
import { buildMergeData } from "../services/social/mergeFields.js";
import { errorMessage, statusOf } from "../utils/errors.js";

const fail = (res: Response, err: unknown) => res.status(statusOf(err)).json({ success: false, message: errorMessage(err) });

/** Obrada u talasima: dovoljno brzo, a bez zagušenja veza ka bazi */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// GET /api/social/overview
export const getOverview = async (_req: Request, res: Response) => {
  try {
    const patients = await Patient.find({ dischargeDate: null }).select("_id admissionDate previousStays").lean();
    const ids = patients.map((p) => p._id);
    const docs = await SocialDocument.find({ patient: { $in: ids } }).select("patient type status date").lean();
    const docsBy = new Map<string, typeof docs>();
    for (const d of docs) docsBy.set(String(d.patient), [...(docsBy.get(String(d.patient)) ?? []), d]);

    const overview = await mapLimit(patients, 6, async (p) => {
      const data = await buildMergeData(String(p._id));
      const from = currentStayFrom(p);
      return {
        patientId: String(p._id),
        // Samo nazivi popunjenih polja — vrednosti (JMBG, adrese…) ne napuštaju server
        filled: Object.entries(data?.fields ?? {})
          .filter(([, v]) => typeof v === "string" && v.trim())
          .map(([k]) => k),
        flags: data?.flags ?? {},
        activities: data?.lists.beleske.length ?? 0,
        documents: (docsBy.get(String(p._id)) ?? [])
          .filter((d) => !from || new Date(d.date) >= from)
          .map((d) => ({ type: d.type, status: d.status, date: d.date })),
      };
    });
    res.json({ success: true, overview });
  } catch (err) {
    fail(res, err);
  }
};
