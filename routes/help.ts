import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { requireRole } from "../middleware/requireRole.js";
import { askHelp, helpFeedback, helpFeedbackList, helpStatus } from "../controllers/helpController.js";

// Pomoćnik "Pomoć" (services/help): svi prijavljeni; ograničen broj pitanja po osobi
const MIN = 60_000;
const byUser = (req: express.Request) => String(req.user?._id ?? req.ip);
const burst = rateLimit({ name: "help", windowMs: 10 * MIN, max: 20, key: byUser, message: "Postavili ste mnogo pitanja zaredom. Sačekajte nekoliko minuta." });
const daily = rateLimit({ name: "help-day", windowMs: 24 * 60 * MIN, max: 150, key: byUser, message: "Dostigli ste dnevni broj pitanja. Pokušajte sutra ili pitajte upravu." });

const router = express.Router();
router.use(authMiddleware);
router.get("/status", helpStatus);
router.post("/ask", burst, daily, askHelp);
// Ocene odgovora (👍/👎); pregled samo za administratora
const votes = rateLimit({ name: "help-feedback", windowMs: 10 * MIN, max: 40, key: byUser, message: "Previše ocena zaredom. Sačekajte malo." });
router.post("/feedback", votes, helpFeedback);
router.get("/feedback", requireRole("admin"), helpFeedbackList);

export default router;
