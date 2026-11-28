import express from "express"
import authMiddleware from "../middleware/authMiddleware.js"
import { requireClinical } from "../middleware/requireRole.js"
import { listActivity } from "../controllers/activityController.js"

const router = express.Router()

// Aktivnosti osoblja: uprava vidi sve, sestre i doktor samo lekarske izveštaje
router.get("/", authMiddleware, requireClinical, listActivity)

export default router
