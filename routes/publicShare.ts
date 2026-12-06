import express from "express";
import { rateLimit } from "../middleware/rateLimit.js";
import { shareStatus, startCheckout, viewShare } from "../controllers/specShareController.js";

// Javne rute (bez prijave): pregled specifikacije preko linka iz QR koda / mejla i plaćanje.
const router = express.Router();

router.get("/spec/:token", rateLimit({ name: "spec-view", windowMs: 60_000, max: 30 }), viewShare);
router.get("/spec/:token/payment", rateLimit({ name: "spec-pay-status", windowMs: 60_000, max: 60 }), shareStatus);
router.post("/spec/:token/checkout", rateLimit({ name: "spec-checkout", windowMs: 60_000, max: 10 }), startCheckout);

export default router;
