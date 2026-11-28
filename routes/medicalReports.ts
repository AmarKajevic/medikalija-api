import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireClinical, requireRole } from "../middleware/requireRole.js";
import { addAddendum, createReport, deleteReport, getReport, listReports, signReport, updateReport } from "../controllers/medicalReportController.js";

const router = express.Router();
// Piše doktor; admin može da unese izveštaj (npr. sa papira, u ime doktora)
const doctor = requireRole("doctor", "admin");

// Čita zdravstveno osoblje (sestre zbog terapije); piše i potpisuje doktor (ili admin)
router.use(authMiddleware, requireClinical);

router.get("/", listReports);
router.get("/:id", getReport);
router.post("/", doctor, createReport);
router.put("/:id", doctor, updateReport);
router.post("/:id/sign", doctor, signReport);
router.post("/:id/addenda", doctor, addAddendum);
router.delete("/:id", doctor, deleteReport);

export default router;
