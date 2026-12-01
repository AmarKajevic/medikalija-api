import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireRole } from "../middleware/requireRole.js";
import { createPhysioReport, deletePhysioReport, getPhysioReport, listPhysioReports, signPhysioReport, updatePhysioReport } from "../controllers/physioReportController.js";

const router = express.Router();
// Piše fizioterapeut (admin može da unese u ime fizioterapeuta); čita i zdravstveno osoblje
const writer = requireRole("physiotherapist", "admin");

router.use(authMiddleware, requireRole("admin", "main-nurse", "nurse", "doctor", "physiotherapist"));

router.get("/", listPhysioReports);
router.get("/:id", getPhysioReport);
router.post("/", writer, createPhysioReport);
router.put("/:id", writer, updatePhysioReport);
router.post("/:id/sign", writer, signPhysioReport);
router.delete("/:id", writer, deletePhysioReport);

export default router;
