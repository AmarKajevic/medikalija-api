// Onlajn naplata preko provajdera plaćanja (kartice, Apple Pay, Google Pay...), nezavisno od
// konkretne banke. Tok kao kod većih SaaS sistema (hosted checkout):
//  1. porodica klikne "Plati karticom" → server napravi zapis uplate (pending) i sesiju kod
//     provajdera → preusmeravanje na stranicu provajdera (kartični podaci nikad ne prolaze kroz nas);
//  2. provajder javi ishod serveru (webhook, potpisan) → uplata postaje "paid" (idempotentno,
//     uz proveru iznosa) i uprava dobija obaveštenje;
//  3. porodica se vraća na stranicu za pregled koja prikazuje "Plaćeno".
//
// Novi provajder (kad dom potpiše ugovor sa bankom / gateway-em): implementirati PaymentProvider
// i dodati ga u PROVIDERS. Bira se promenljivom PAYMENT_PROVIDER; ključevi su u njegovim promenljivim.
import type { Request } from "express";
import { mockProvider } from "./mockProvider.js";

export interface CheckoutInput {
  /** Naš id uplate (SpecPayment) — provajder ga vraća u potvrdi */
  paymentId: string;
  amountRSD: number;
  /** Opis na stranici provajdera i u izvodu, npr. "Smeštaj — Milica Jovanović" */
  description: string;
  /** Kuda provajder vraća posle plaćanja / odustajanja */
  returnUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  /** Oznaka sesije kod provajdera (čuva se uz uplatu) */
  providerRef: string;
  /** Stranica provajdera na koju se porodica preusmerava */
  redirectUrl: string;
}

/** Ishod plaćanja iz potvrde provajdera (posle provere potpisa) */
export interface PaymentEvent {
  providerRef: string;
  status: "paid" | "failed";
  amountRSD: number;
}

export interface PaymentProvider {
  id: string;
  /** Kako se prikazuje porodici, npr. "karticom" */
  label: string;
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  /** Proverava potpis potvrde i vraća ishod; baca grešku ako potvrda nije ispravna */
  parseWebhook(req: Request): Promise<PaymentEvent>;
}

const PROVIDERS: Record<string, () => PaymentProvider | null> = {
  // Probni provajder: samo van produkcije (lokalni razvoj i testovi)
  mock: () => (process.env.NODE_ENV === "production" ? null : mockProvider),
};

/** Podešen provajder ili null (tada se nudi samo uplata prenosom) */
export function activeProvider(): PaymentProvider | null {
  const id = (process.env.PAYMENT_PROVIDER ?? "").trim().toLowerCase();
  return id && PROVIDERS[id] ? PROVIDERS[id]() : null;
}

export function providerById(id: string): PaymentProvider | null {
  const p = activeProvider();
  return p && p.id === id ? p : null;
}
