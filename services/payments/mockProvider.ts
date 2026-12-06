// Probni provajder plaćanja za lokalni razvoj i testove (kao "test mode" kod Stripe-a):
// stranica sa dugmadima "Plati" / "Odustani" umesto prave banke. Potvrda ide istim putem kao kod
// pravog provajdera (potpisan webhook), pa se ceo tok proverava bez ugovora sa bankom.
// U produkciji se nikad ne uključuje (vidi PROVIDERS u provider.ts).
import crypto from "node:crypto";
import type { Request } from "express";
import { appUrl } from "../auth/links.js";
import type { CheckoutInput, PaymentEvent, PaymentProvider } from "./provider.js";

const secret = () => `mock-payments:${process.env.JWT_KEY ?? ""}`;
export const mockSignature = (body: string) => crypto.createHmac("sha256", secret()).update(body).digest("hex");

/** Sesije probnog provajdera (u memoriji; dovoljno za razvoj) */
export const mockSessions = new Map<string, CheckoutInput>();

export const mockProvider: PaymentProvider = {
  id: "mock",
  label: "karticom (probno)",
  async createCheckout(input) {
    const providerRef = `mock_${crypto.randomBytes(12).toString("hex")}`;
    mockSessions.set(providerRef, input);
    return { providerRef, redirectUrl: `${appUrl()}/api/payments/mock/${providerRef}` };
  },
  async parseWebhook(req: Request): Promise<PaymentEvent> {
    const raw = JSON.stringify(req.body ?? {});
    const sig = String(req.headers["x-mock-signature"] ?? "");
    const expected = mockSignature(raw);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error("Potpis potvrde nije ispravan.");
    const { providerRef, status, amountRSD } = req.body as Record<string, unknown>;
    if (typeof providerRef !== "string" || (status !== "paid" && status !== "failed") || typeof amountRSD !== "number") throw new Error("Potvrda nije ispravna.");
    return { providerRef, status, amountRSD };
  },
};
