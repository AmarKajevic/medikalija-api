import express from "express";
import { rateLimit } from "../middleware/rateLimit.js";
import { viewShare } from "../controllers/specShareController.js";

// Javne rute (bez prijave): pregled specifikacije preko linka iz QR koda / mejla.
const router = express.Router();

router.get("/spec/:token", rateLimit({ name: "spec-view", windowMs: 60_000, max: 30 }), viewShare);

export default router;
