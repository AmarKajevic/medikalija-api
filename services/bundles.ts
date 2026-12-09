// Kombinacije stavki (models/ItemBundle.ts): izbor stavki za admina i dodavanje u specifikaciju.
// Pre bilo kakve promene proverava se da sve stavke postoje i da ima dovoljno lekova i materijala
// (porodično stanje + stanje doma) — ako nečega nema, ništa se ne dodaje. Zatim se svaka stavka
// dodaje postojećim funkcijama (services/specificationCharges.ts), kao da je uneta ručno.
import mongoose, { type HydratedDocument } from "mongoose";
import type { UserAttrs } from "../models/User.js";
import ItemBundle, { BUNDLE_KINDS, type BundleKind } from "../models/ItemBundle.js";
import Medicine from "../models/Medicine.js";
import Article from "../models/Articles.js";
import PatientMedicine from "../models/PatientMedicine.js";
import PatientArticle from "../models/PatientArticle.js";
import Combination from "../models/Combination.js";
import ProfessionalService from "../models/ProfessionalService.js";
import ExtraCost from "../models/ExtraCost.js";
import Specification from "../models/Specification.js";
import { httpError } from "../utils/errors.js";
import { resolveTargetSpecification } from "./getOrCreateActiveSpecification.js";
import { addCombinationCharge, addExtraCharge, addServiceCharge, consumeForPatient, round2, roundQty } from "./specificationCharges.js";

type Actor = HydratedDocument<UserAttrs>;

export const BUNDLE_KIND_LABEL: Record<BundleKind, string> = {
  medicine: "Lek",
  article: "Potrošni materijal",
  analysis: "Analize",
  professional: "Stručna usluga",
  extra: "Drugi trošak",
};

export interface Choice {
  _id: string;
  name: string;
  /** Cena za 1 (RSD) */
  price: number;
  /** Lekovi i materijal: stanje doma */
  stock?: number;
}

/** Sve što admin može da stavi u kombinaciju, po vrsti */
export async function listChoices(): Promise<Record<BundleKind, Choice[]>> {
  const [medicines, articles, combinations, services, costs] = await Promise.all([
    Medicine.find({}, { name: 1, pricePerUnit: 1, quantity: 1 }).sort({ name: 1 }).collation({ locale: "sr" }).lean(),
    Article.find({}, { name: 1, price: 1, quantity: 1 }).sort({ name: 1 }).collation({ locale: "sr" }).lean(),
    Combination.find({}, { name: 1, analyses: 1 }).populate<{ analyses: Array<{ price?: number | null }> }>("analyses", "price").sort({ name: 1 }).collation({ locale: "sr" }).lean(),
    ProfessionalService.find({ active: true }, { name: 1, priceRSD: 1 }).sort({ name: 1 }).collation({ locale: "sr" }).lean(),
    ExtraCost.find({ active: true }, { name: 1, priceRSD: 1 }).sort({ name: 1 }).collation({ locale: "sr" }).lean(),
  ]);
  return {
    medicine: medicines.map((m) => ({ _id: String(m._id), name: m.name, price: Number(m.pricePerUnit) || 0, stock: roundQty(m.quantity) })),
    article: articles.map((a) => ({ _id: String(a._id), name: a.name, price: Number(a.price) || 0, stock: roundQty(a.quantity) })),
    analysis: combinations.map((c) => ({ _id: String(c._id), name: c.name, price: round2((c.analyses ?? []).reduce((s, a) => s + (Number(a?.price) || 0), 0)) })),
    professional: services.map((s) => ({ _id: String(s._id), name: s.name, price: Number(s.priceRSD) || 0 })),
    extra: costs.map((c) => ({ _id: String(c._id), name: c.name, price: Number(c.priceRSD) || 0 })),
  };
}

/** Naziv stavke iz njenog cenovnika (null = ne postoji ili nije aktivna) */
async function findSource(kind: BundleKind, id: unknown): Promise<{ name: string } | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  const doc =
    kind === "medicine"
      ? await Medicine.findById(id, { name: 1 }).lean()
      : kind === "article"
        ? await Article.findById(id, { name: 1 }).lean()
        : kind === "analysis"
          ? await Combination.findById(id, { name: 1 }).lean()
          : kind === "professional"
            ? await ProfessionalService.findOne({ _id: id, active: true }, { name: 1 }).lean()
            : await ExtraCost.findOne({ _id: id, active: true }, { name: 1 }).lean();
  return doc ? { name: String((doc as { name?: string }).name ?? "") } : null;
}

/** Provera i čitanje kombinacije iz zahteva (naziv, napomena, stavke) */
export async function readBundle(body: Record<string, unknown>) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) throw httpError(400, "Upišite naziv kombinacije.");
  if (name.length > 120) throw httpError(400, "Naziv je predugačak.");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
  const raw = Array.isArray(body.items) ? body.items : [];
  if (raw.length === 0) throw httpError(400, "Dodajte bar jednu stavku u kombinaciju.");
  if (raw.length > 50) throw httpError(400, "Kombinacija može imati najviše 50 stavki.");
  const items = [];
  for (const it of raw as Array<Record<string, unknown>>) {
    const kind = it?.kind as BundleKind;
    if (!(BUNDLE_KINDS as readonly string[]).includes(kind)) throw httpError(400, "Nepoznata vrsta stavke.");
    const amount = roundQty(it.amount ?? 1);
    if (!(amount > 0) || amount > 1000) throw httpError(400, "Količina mora biti veća od nule.");
    if ((kind === "analysis" || kind === "professional" || kind === "extra") && !Number.isInteger(amount)) {
      throw httpError(400, "Analize, usluge i troškovi se dodaju ceo broj puta.");
    }
    const source = await findSource(kind, it.ref);
    if (!source) throw httpError(404, `Stavka nije pronađena (${BUNDLE_KIND_LABEL[kind].toLowerCase()}).`);
    items.push({ kind, ref: new mongoose.Types.ObjectId(String(it.ref)), name: source.name, amount });
  }
  const active = body.active === undefined ? true : !!body.active;
  return { name, note, items, active };
}

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");

/**
 * Dodaje kombinaciju u specifikaciju korisnika (izabran period ili aktivan). Ako neka stavka ne
 * postoji ili nema dovoljno na stanju, ništa se ne dodaje. Vraća šta je dodato.
 */
export async function chargeBundle(bundleId: unknown, input: { patientId: unknown; specificationId?: unknown }, user: Actor) {
  if (!mongoose.isValidObjectId(bundleId)) throw httpError(400, "Neispravna kombinacija.");
  const bundle = await ItemBundle.findById(bundleId).lean();
  if (!bundle || !bundle.active) throw httpError(404, "Kombinacija nije pronađena.");
  if (!mongoose.isValidObjectId(input.patientId)) throw httpError(400, "Izaberite korisnika.");
  const patientId = String(input.patientId);
  const spec = await resolveTargetSpecification(patientId, { specificationId: input.specificationId });

  // 1) Sve stavke moraju postojati
  const missing: string[] = [];
  for (const it of bundle.items) if (!(await findSource(it.kind as BundleKind, it.ref))) missing.push(it.name);
  if (missing.length) throw httpError(409, `U kombinaciji više ne postoji: ${missing.join(", ")}. Izmenite kombinaciju — ništa nije dodato.`);

  // 2) Dovoljno lekova i materijala (porodično stanje + stanje doma), zbirno po stavci
  const need = new Map<string, { kind: "medicine" | "article"; ref: string; name: string; amount: number }>();
  for (const it of bundle.items) {
    if (it.kind !== "medicine" && it.kind !== "article") continue;
    const key = `${it.kind}:${it.ref}`;
    const cur = need.get(key) ?? { kind: it.kind, ref: String(it.ref), name: it.name, amount: 0 };
    cur.amount = roundQty(cur.amount + it.amount);
    need.set(key, cur);
  }
  const short: string[] = [];
  for (const n of need.values()) {
    const [home, family] =
      n.kind === "medicine"
        ? await Promise.all([Medicine.findById(n.ref, { quantity: 1 }).lean(), PatientMedicine.findOne({ patient: patientId, medicine: n.ref }, { quantity: 1 }).lean()])
        : await Promise.all([Article.findById(n.ref, { quantity: 1 }).lean(), PatientArticle.findOne({ patient: patientId, article: n.ref }, { quantity: 1 }).lean()]);
    const available = roundQty(Math.max(Number(home?.quantity) || 0, 0) + Math.max(Number(family?.quantity) || 0, 0));
    if (available + 1e-6 < n.amount) short.push(`${n.name} (potrebno ${fmt(n.amount)}, ima ${fmt(available)})`);
  }
  if (short.length) throw httpError(400, `Nema dovoljno na stanju: ${short.join("; ")}. Ništa nije dodato.`);

  // 3) Dodavanje, stavku po stavku
  const added: string[] = [];
  const target = { specificationId: spec._id };
  const fresh = async () => {
    const s = await Specification.findById(spec._id);
    if (!s) throw httpError(404, "Specifikacija nije pronađena.");
    return s;
  };
  for (const it of bundle.items) {
    try {
      if (it.kind === "medicine" || it.kind === "article") {
        await consumeForPatient(it.kind, { patientId, itemId: it.ref, amount: it.amount, user, ...target });
      } else if (it.kind === "analysis") {
        const combination = await Combination.findById(it.ref).populate<{ analyses: Array<{ _id: mongoose.Types.ObjectId; name: string; price?: number | null }> }>("analyses", "name price");
        if (!combination) throw httpError(404, "Analize nisu pronađene.");
        for (let i = 0; i < it.amount; i++) await addCombinationCharge({ patientId, combination, user, ...target });
      } else if (it.kind === "professional") {
        const service = await ProfessionalService.findById(it.ref).lean();
        if (!service) throw httpError(404, "Usluga nije pronađena.");
        await addServiceCharge(await fresh(), { name: service.name, times: it.amount, unitPrice: service.priceRSD, createdBy: user._id, category: "professional" });
      } else {
        const cost = await ExtraCost.findById(it.ref).lean();
        if (!cost) throw httpError(404, "Trošak nije pronađen.");
        const label = it.amount === 1 ? cost.name : `${cost.name} × ${fmt(it.amount)}`;
        await addExtraCharge(await fresh(), { label, amount: round2(cost.priceRSD * it.amount), user });
      }
      added.push(it.amount === 1 ? it.name : `${it.name} × ${fmt(it.amount)}`);
    } catch (err) {
      // Retko (npr. neko je istovremeno potrošio isti lek): ostalo se ne dodaje, kaže se šta jeste
      const rest = bundle.items.slice(bundle.items.indexOf(it)).map((x) => x.name);
      const reason = (err as Error).message || "greška";
      return {
        specification: await fresh(),
        added,
        partial: true,
        message: `${added.length ? `Dodato: ${added.join(", ")}. ` : ""}Nije dodato: ${rest.join(", ")} (${reason}). Ostatak dodajte ručno.`,
      };
    }
  }
  return { specification: await fresh(), added, partial: false, message: `Kombinacija „${bundle.name}” je dodata u specifikaciju.` };
}
