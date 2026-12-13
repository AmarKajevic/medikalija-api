// Uloge sa ograničenim pristupom: dozvoljeno je SAMO ono što je ovde navedeno.
// Mnoge starije rute proveravaju samo prijavu, pa se nova uloga ne oslanja na njih —
// sve što nije na listi je zabranjeno (i rute koje se dodaju kasnije).
import type { Request } from "express";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "*";
// Putanja je prefiks (string) ili tačan obrazac (RegExp) kad treba samo jedna ruta iz grupe
type Rule = [Method | Method[], string | RegExp];

const SCOPES: Record<string, Rule[]> = {
  // Socijalni radnik: osnovni podaci o pacijentu, socijalni karton, raspored perioda, kalendar.
  // Ne vidi specifikacije, lekove, artikle ni medicinsku dokumentaciju.
  "social-worker": [
    ["*", "/api/auth"],
    ["GET", "/api/patient"],
    // Ispravka podataka i brisanje korisnika (bez dokumentacije), brisanje duplikata
    [["PUT", "DELETE"], /^\/api\/patient\/[^/]+$/],
    ["POST", "/api/patient/duplicates/remove"],
    // Otpust korisnika (zatvara aktivnu specifikaciju, kao kod uprave)
    ["PATCH", /^\/api\/patient\/[^/]+\/discharge$/],
    // Ponovni prijem otpuštenog korisnika (npr. dolazi svako leto)
    ["PATCH", /^\/api\/patient\/[^/]+\/readmit$/],
    ["*", "/api/social-notes"],
    // Socijalni dosije: lični podaci, procene, individualni plan, rokovi
    ["*", "/api/social"],
    // Usluge perionice veša i higijenski paketi (naplatu od doma odobrava uprava)
    ["*", "/api/supplies"],
    // Samo raspored perioda (datumi), ne i same specifikacije
    ["GET", /^\/api\/specification\/[^/]+\/future-spec-periods$/],
    ["*", "/api/calendar"],
    ["GET", "/api/dashboard"],
    ["*", "/api/notifications"],
    ["GET", "/api/search"],
    ["GET", "/api/settings"],
    // Pomoćnik "Pomoć" (kako se koristi aplikacija; bez podataka o pacijentima)
    ["*", "/api/help"],
  ],
  // Fizioterapeut: osnovni podaci o pacijentu i unos fizikalne terapije (redovne se
  // beleže, vanredne idu upravi na odobrenje i naplatu), kalendar.
  physiotherapist: [
    ["*", "/api/auth"],
    ["GET", "/api/patient"],
    [["GET", "POST", "DELETE"], "/api/nurse-entries"],
    // Vrste fizikalne terapije (bez cena)
    ["GET", "/api/physio-prices/kinds"],
    // "Osnovno" na kartonu korisnika (pokretljivost, perionica, higijenski paket)
    ["GET", /^\/api\/supplies\/patient\/[^/]+\/facts$/],
    // Izveštaji fizioterapeuta
    ["*", "/api/physio-reports"],
    ["*", "/api/calendar"],
    ["GET", "/api/dashboard"],
    ["*", "/api/notifications"],
    ["GET", "/api/search"],
    ["GET", "/api/settings"],
    // Pomoćnik "Pomoć" (kako se koristi aplikacija; bez podataka o pacijentima)
    ["*", "/api/help"],
  ],
  // Negovateljica: osnovni podaci o pacijentu i unos usluga nege iz kataloga
  // (naplativo ide upravi na odobrenje), kalendar. Ne vidi lekove, zalihe ni specifikacije.
  caregiver: [
    ["*", "/api/auth"],
    ["GET", "/api/patient"],
    [["GET", "POST", "DELETE"], "/api/nurse-entries"],
    ["GET", "/api/care-tasks"],
    // "Osnovno" na kartonu korisnika (pokretljivost, perionica, higijenski paket)
    ["GET", /^\/api\/supplies\/patient\/[^/]+\/facts$/],
    ["*", "/api/calendar"],
    ["GET", "/api/dashboard"],
    ["*", "/api/notifications"],
    ["GET", "/api/search"],
    ["GET", "/api/settings"],
    // Pomoćnik "Pomoć" (kako se koristi aplikacija; bez podataka o pacijentima)
    ["*", "/api/help"],
  ],
};

const matches = (path: string, rule: string | RegExp) =>
  typeof rule === "string" ? path === rule || path.startsWith(`${rule}/`) : rule.test(path);

/** Da li uloga sme da pozove ovaj zahtev (uloge bez liste nisu ograničene ovde). */
export function allowedByScope(role: string, req: Pick<Request, "method" | "originalUrl">): boolean {
  const rules = SCOPES[role];
  if (!rules) return true;
  const path = req.originalUrl.split("?")[0]!.replace(/\/+$/, "") || "/";
  const method = req.method.toUpperCase();
  return rules.some(([m, prefix]) => {
    const methods = Array.isArray(m) ? m : [m];
    return (methods.includes("*") || methods.includes(method as Method)) && matches(path, prefix);
  });
}
