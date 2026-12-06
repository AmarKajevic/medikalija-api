import express from "express";
import { mockCheckoutComplete, mockCheckoutPage, paymentWebhook } from "../controllers/paymentsController.js";

// Plaćanje: potvrde provajdera (bez prijave, potpisane) i probna stranica plaćanja (samo razvoj).
const router = express.Router();

router.post("/webhook/:provider", paymentWebhook);
router.get("/mock/:ref", mockCheckoutPage);
router.post("/mock/:ref", express.urlencoded({ extended: false }), mockCheckoutComplete);

export default router;
