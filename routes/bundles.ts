import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireManager, requireRole } from "../middleware/requireRole.js";
import { bundleChoices, chargeBundleToPatient, createBundle, deleteBundle, listBundles, updateBundle } from "../controllers/bundleController.js";

// Kombinacije stavki: pravi admin; uprava (i glavna sestra) dodaje u specifikaciju
const router = express.Router();
router.use(authMiddleware, requireManager);

router.get("/", listBundles);
router.get("/choices", bundleChoices);
router.post("/", requireRole("admin"), createBundle);
router.put("/:id", requireRole("admin"), updateBundle);
router.delete("/:id", requireRole("admin"), deleteBundle);
router.post("/:id/charge", chargeBundleToPatient);

export default router;
