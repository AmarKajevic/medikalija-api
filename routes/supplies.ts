import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireManager, requireRole, requireStaff } from "../middleware/requireRole.js";
import { acceptEntry, createEntry, createOption, deleteOption, listEntries, listOptions, patientFacts, rejectEntry, removeEntry, stopEntry, updateEntry, updateOption } from "../controllers/suppliesController.js";

// Usluge perionice veša i higijenski paketi: vode admin, glavna sestra i socijalni radnik;
// naplatu (od doma) koju unese socijalni radnik odobrava uprava.
const router = express.Router();
const writers = requireRole("admin", "main-nurse", "social-worker");

router.use(authMiddleware);
router.get("/options", writers, listOptions);
router.post("/options", writers, createOption);
router.put("/options/:id", writers, updateOption);
router.delete("/options/:id", writers, deleteOption);

router.get("/entries", writers, listEntries);
router.post("/entries", writers, createEntry);
router.put("/entries/:id", writers, updateEntry);
router.delete("/entries/:id", writers, removeEntry);
router.post("/entries/:id/accept", requireManager, acceptEntry);
router.post("/entries/:id/reject", requireManager, rejectEntry);
router.post("/entries/:id/stop", requireManager, stopEntry);

router.get("/patient/:id/facts", requireStaff, patientFacts);

export default router;
