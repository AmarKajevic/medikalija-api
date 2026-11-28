import { httpError } from "./errors.js";

// Broj punih pakovanja se izvodi iz količine; poziva se posle svake promene stanja.
export interface PackagedStock {
  quantity?: number | null;
  familyQuantity?: number | null;
  unitsPerPackage?: number | null;
  packageCount?: number | null;
  familyPackageCount?: number | null;
}

export function recalcPackages(doc: PackagedStock): void {
  const u = doc.unitsPerPackage || 0;
  doc.packageCount = u > 0 ? Math.floor((doc.quantity || 0) / u) : 0;
  if ("familyQuantity" in doc || doc.familyPackageCount !== undefined) {
    doc.familyPackageCount = u > 0 ? Math.floor((doc.familyQuantity || 0) / u) : 0;
  }
}

/**
 * Zapremina komada u ml iz zahteva: `undefined` = ne menja se, `null` = briše se
 * (prazno polje ili 0), broj > 0 = nova zapremina. Baca grešku za neispravnu vrednost.
 */
export function parseVolume(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "" || Number(value) === 0) return null;
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 100_000) {
    throw httpError(400, "Zapremina mora biti broj mililitara (npr. 1000).");
  }
  return Math.round(n * 100) / 100;
}
