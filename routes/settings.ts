import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireRole } from "../middleware/requireRole.js";
import { getFacility, getSpecTemplate, resetSpecTemplate, updateFacility, updateSpecTemplate } from "../controllers/settingsController.js";

const router = express.Router();

router.get("/facility", getFacility);
router.put("/facility", authMiddleware, requireRole("admin"), updateFacility);
router.get("/spec-template", authMiddleware, getSpecTemplate);
router.put("/spec-template", authMiddleware, requireRole("admin"), updateSpecTemplate);
router.delete("/spec-template", authMiddleware, requireRole("admin"), resetSpecTemplate);

export default router;
