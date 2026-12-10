// services/specificationCharges.ts
//
// Jedino mesto gde se stavke dodaju u specifikaciju i uklanjaju iz nje, i gde se
// pri tome menja stanje lekova/artikala. Pravila:
//  - prvo se uzima porodično stanje pacijenta, ostatak sa stanja doma
//  - u specifikaciju (naplata) ide SAMO ono što je uzeto sa stanja doma
//  - stanje se menja atomično (uslovni $inc), pa dve sestre koje istovremeno
//    daju isti lek ne mogu da odu u minus
//  - ako bilo koji korak ne uspe, prethodni koraci se poništavaju
//  - brisanje stavke vraća stanje i briše zapise o potrošnji
import type { HydratedDocument, Model, Types } from "mongoose";
import Medicine from "../models/Medicine.js";
import Article from "../models/Articles.js";
import PatientMedicine from "../models/PatientMedicine.js";
import PatientArticle from "../models/PatientArticle.js";
import UsedMedicine from "../models/UsedMedicine.js";
import UsedArticles from "../models/UsedArticles.js";
import UsedCombinations from "../models/UsedCombinations.js";
import Specification, { type SpecificationDoc, type SpecificationItem } from "../models/Specification.js";
import type { UserAttrs } from "../models/User.js";
import { MANAGER_ROLES, isManagerRole } from "../middleware/requireRole.js";
import { httpError } from "../utils/errors.js";
import { getActiveSpecification, resolveTargetSpecification } from "./getOrCreateActiveSpecification.js";
import SupplyEntry from "../models/SupplyEntry.js";
import NurseEntry from "../models/NurseEntry.js";

export { MANAGER_ROLES, httpError };

type Id = Types.ObjectId | string;
type Actor = HydratedDocument<UserAttrs>;

export const round2 = (n: unknown): number => Math.round((Number(n) || 0) * 100) / 100;
// Količine na 4 decimale: potrošnja po zapremini (300 ml od boce od 1000 ml = 0,3;
// 7 ml sirupa od 250 ml = 0,028) ne sme da se zaokruži na ceo stoti deo komada.
export const roundQty = (n: unknown): number => Math.round((Number(n) || 0) * 10_000) / 10_000;

// Ukupno = zbir svih stavki. Dodatni troškovi su i sami stavke (category "extra"),
// pa se `extraCosts` NE dodaje ponovo — ranije su se oni brojali dva puta čim bi
// se posle dodatnog troška dodao lek.
export function recalcSpecTotals(spec: SpecificationDoc): SpecificationDoc {
  const sumOf = (items: SpecificationItem[]) => items.reduce((sum, i) => sum + (Number(i.price) || 0), 0);
  spec.extraCosts = round2(sumOf(spec.items.filter((i) => i.category === "extra")));
  spec.totalPrice = round2(sumOf(spec.items));
  return spec;
}

export async function requireActiveSpecification(patientId: Id): Promise<SpecificationDoc> {
  const spec = await getActiveSpecification(patientId);
  if (!spec) {
    throw httpError(409, "Pacijent nema aktivnu specifikaciju (otpušten je ili ne postoji).");
  }
  return spec;
}

// Primenjuje izmenu na specifikaciju i čuva je. Šema koristi optimistic
// concurrency: ako je neko drugi u međuvremenu sačuvao istu specifikaciju,
// učitava se sveža verzija i izmena se primenjuje ponovo (bez gubitka stavki).
export async function mutateSpec<R>(spec: SpecificationDoc, apply: (s: SpecificationDoc) => R): Promise<{ spec: SpecificationDoc; result: R }> {
  let current = spec;
  for (let attempt = 0; ; attempt++) {
    const result = apply(current);
    recalcSpecTotals(current);
    try {
      await current.save();
      return { spec: current, result };
    } catch (err) {
      if ((err as { name?: string }).name !== "VersionError" || attempt >= 4) throw err;
      const fresh = await Specification.findById(spec._id);
      if (!fresh) throw httpError(404, "Specifikacija nije pronađena.");
      current = fresh;
    }
  }
}

// Lekovi i artikli imaju istu strukturu stanja; modeli se ovde svode na zajednički
// oblik (jedina konverzija tipova u modulu — šeme su proverene u models/).
interface StockAttrs {
  name: string;
  quantity: number;
  unitsPerPackage?: number | null;
  familyQuantity?: number | null;
  pricePerUnit?: number | null;
  price?: number | null;
  volume?: number | null;
}
interface FamilyStockAttrs {
  patient: Types.ObjectId;
  quantity: number;
}
type StockModel = Model<StockAttrs>;
type FamilyModel = Model<FamilyStockAttrs>;
interface UsedAttrs {
  patient: Id;
  medicine?: Id;
  article?: Id;
  amount: number;
  familyAmount?: number;
  homeAmount?: number;
  fromFamily: boolean;
  priceAtTheTime: number;
  createdBy: Types.ObjectId;
  roleUsed?: string;
}
type UsedModel = Model<UsedAttrs>;

interface ConsumableKind {
  Item: StockModel;
  Family: FamilyModel;
  Used: UsedModel;
  ref: "medicine" | "article";
  priceField: "pricePerUnit" | "price";
  category: "medicine" | "articles";
  label: string;
  recalcPackages(doc: StockAttrs): Record<string, number>;
}

export type ConsumableKindName = "medicine" | "article";

const KINDS: Record<ConsumableKindName, ConsumableKind> = {
  medicine: {
    Item: Medicine as unknown as StockModel,
    Family: PatientMedicine as unknown as FamilyModel,
    Used: UsedMedicine as unknown as UsedModel,
    ref: "medicine",
    priceField: "pricePerUnit",
    category: "medicine",
    label: "leka",
    recalcPackages(doc) {
      const u = doc.unitsPerPackage || 0;
      return { packageCount: u > 0 ? Math.floor((doc.quantity || 0) / u) : 0 };
    },
  },
  article: {
    Item: Article as unknown as StockModel,
    Family: PatientArticle as unknown as FamilyModel,
    Used: UsedArticles as unknown as UsedModel,
    ref: "article",
    priceField: "price",
    category: "articles",
    label: "potrošnog materijala",
    recalcPackages(doc) {
      const u = doc.unitsPerPackage || 0;
      return {
        packageCount: u > 0 ? Math.floor((doc.quantity || 0) / u) : 0,
        familyPackageCount: u > 0 ? Math.floor((doc.familyQuantity || 0) / u) : 0,
      };
    },
  },
};

// Količine mogu biti decimalne (1/3 tablete), a 1 - 0.33 - 0.33 u binarnom
// zapisu nije tačno 0.34. Zato se poredi sa tolerancijom, a rezultat se
// zaokružuje u samoj bazi (pipeline update), pa greška ne može da se nakuplja.
const EPS = 1e-6;
const roundedQuantity = (delta: number) => [
  { $set: { quantity: { $round: [{ $add: [{ $ifNull: ["$quantity", 0] }, delta] }, 4] } } },
];

// Atomično skida `amount` sa dokumenta samo ako ga ima dovoljno.
async function takeStock<T extends { quantity: number }>(model: Model<T>, filter: Record<string, unknown>, amount: number) {
  return model.findOneAndUpdate({ ...filter, quantity: { $gte: amount - EPS } }, roundedQuantity(-amount), { new: true });
}

async function giveStock<T extends { quantity: number }>(
  model: Model<T>,
  filter: Record<string, unknown>,
  amount: number,
  { upsert = false } = {}
) {
  if (amount <= 0) return null;
  return model.findOneAndUpdate(filter, roundedQuantity(amount), { new: true, upsert });
}

async function syncPackages(kind: ConsumableKind, doc: (StockAttrs & { _id?: unknown }) | null): Promise<void> {
  if (!doc || !doc._id) return;
  await kind.Item.updateOne({ _id: doc._id }, { $set: kind.recalcPackages(doc) });
}

interface EntryInput {
  usedRecord?: Types.ObjectId;
  homeAmount?: number;
  familyAmount?: number;
  price: number;
  createdBy: Types.ObjectId;
}

interface UpsertInput {
  category: string;
  ref: "medicine" | "article" | "combination";
  refId: Types.ObjectId;
  name: string;
  amount: number;
  price: number;
  entry: EntryInput;
  extra?: { analyses?: Array<{ _id: Types.ObjectId; name: string; price: number }>; form?: string; volume?: number };
}

function upsertItem(spec: SpecificationDoc, { category, ref, refId, name, amount, price, entry, extra = {} }: UpsertInput) {
  const item = spec.items.find(
    (i) => i.category === category && (i[ref] ? String(i[ref]) === String(refId) : i.name === name)
  );

  if (item) {
    if (extra.form) item.form = extra.form;
    if (extra.volume) item.volume = extra.volume;
    item.amount = roundQty((item.amount || 0) + amount);
    item.price = round2((item.price || 0) + price);
    item.date = new Date();
    if (!item[ref]) item[ref] = refId;
    item.entries.push(entry);
    return item;
  }

  spec.items.push({
    name,
    category,
    [ref]: refId,
    amount,
    price,
    date: new Date(),
    entries: [entry],
    ...extra,
  });
  return spec.items[spec.items.length - 1];
}

interface ConsumeInput {
  patientId: Id;
  itemId: Id;
  amount: unknown;
  user: Actor;
  /** Ko je stvarno dao lek/artikal (sestra čiji unos uprava prihvata); podrazumevano `user` */
  performedBy?: { _id: Types.ObjectId; role: string };
  /** Period u koji ide stavka: aktivan ili period specifikacije (podrazumevano aktivan) */
  specificationId?: unknown;
  /** Kad je dato (raspoređuje u period specifikacije ako datum pada u njega) */
  at?: Date | null;
  /** Kombinacija stavki: stanje se menja i zapis o potrošnji pravi, ali stavku dodaje pozivalac */
  skipSpec?: boolean;
}

// Daje lek/artikal pacijentu: prvo porodično stanje, ostatak sa stanja doma u specifikaciju.
export async function consumeForPatient(kindName: ConsumableKindName, { patientId, itemId, amount, user, performedBy, specificationId, at, skipSpec = false }: ConsumeInput) {
  const kind = KINDS[kindName];
  const useAmount = roundQty(amount);
  if (!useAmount || useAmount <= 0) throw httpError(400, "Neispravna količina.");

  const item = await kind.Item.findById(itemId);
  if (!item) throw httpError(404, kindName === "medicine" ? "Lek nije pronađen." : "Potrošni materijal nije pronađen.");

  const unitPrice = Number(item[kind.priceField]) || 0;

  // Sestre ne menjaju stanje ni specifikaciju: njihov unos ide na odobrenje
  // (services/nurseEntries.ts), a ovu funkciju poziva uprava kad ga prihvati.
  if (!isManagerRole(user.role)) throw httpError(403, "Stanje i specifikaciju menja samo uprava.");
  const author = performedBy ?? user;

  // Specifikacija se proverava PRE bilo kakve promene stanja.
  const spec = await resolveTargetSpecification(patientId, { specificationId, at });

  const familyDoc = await kind.Family.findOne({ patient: patientId, [kind.ref]: itemId });
  const familyUsed = roundQty(Math.min(Math.max(familyDoc?.quantity || 0, 0), useAmount));
  const homeUsed = roundQty(useAmount - familyUsed);

  if (homeUsed > (item.quantity || 0) + EPS) {
    throw httpError(400, `Nedovoljno ${kind.label} na stanju doma (traženo ${homeUsed}, dostupno ${roundQty(item.quantity)}).`);
  }

  const undo: Array<() => Promise<unknown>> = [];
  try {
    if (familyDoc && familyUsed > 0) {
      const ok = await takeStock(kind.Family, { _id: familyDoc._id }, familyUsed);
      if (!ok) throw httpError(409, "Porodično stanje se upravo promenilo. Pokušajte ponovo.");
      undo.push(() => giveStock(kind.Family, { _id: familyDoc._id }, familyUsed));
    }

    if (homeUsed > 0) {
      const updated = await takeStock(kind.Item, { _id: itemId }, homeUsed);
      if (!updated) throw httpError(409, `Stanje ${kind.label} se upravo promenilo. Pokušajte ponovo.`);
      undo.push(async () => syncPackages(kind, await giveStock(kind.Item, { _id: itemId }, homeUsed)));
      await syncPackages(kind, updated);
    }

    const usedRecord = await kind.Used.create({
      patient: patientId,
      [kind.ref]: itemId,
      amount: useAmount,
      familyAmount: familyUsed,
      homeAmount: homeUsed,
      fromFamily: familyUsed > 0,
      priceAtTheTime: unitPrice,
      createdBy: author._id,
      roleUsed: author.role,
    });
    undo.push(() => kind.Used.deleteOne({ _id: usedRecord._id }));

    let savedSpec = spec;
    if (homeUsed > 0 && !skipSpec) {
      const price = round2(homeUsed * unitPrice);
      ({ spec: savedSpec } = await mutateSpec(spec, (s) =>
        upsertItem(s, {
          category: kind.category,
          ref: kind.ref,
          refId: item._id,
          name: item.name,
          amount: homeUsed,
          price,
          entry: { usedRecord: usedRecord._id, homeAmount: homeUsed, familyAmount: familyUsed, price, createdBy: author._id },
          extra: {
            ...(kindName === "medicine" ? { form: (item as { form?: string }).form || "oral" } : {}),
            ...(Number(item.volume) > 0 ? { volume: Number(item.volume) } : {}),
          },
        })
      ));
    }

    const message =
      homeUsed === 0
        ? "Iskorišćeno sa porodičnog stanja — ne naplaćuje se."
        : familyUsed > 0
          ? `${familyUsed} sa porodičnog stanja, ${homeUsed} naplaćeno u specifikaciji.`
          : "Dodato u specifikaciju.";

    return { usedRecord, specification: savedSpec, familyUsed, homeUsed, unitPrice, name: String(item.name ?? ""), message };
  } catch (err) {
    for (const step of undo.reverse()) {
      try {
        await step();
      } catch (undoErr) {
        console.error("consumeForPatient undo failed:", undoErr);
      }
    }
    throw err;
  }
}

interface CombinationInput {
  _id: Types.ObjectId;
  name: string;
  analyses: Array<{ _id: Types.ObjectId; name: string; price?: number | null }>;
}

export async function addCombinationCharge({ patientId, combination, user, specificationId }: { patientId: Id; combination: CombinationInput; user: Actor; specificationId?: unknown }) {
  const spec = await resolveTargetSpecification(patientId, { specificationId });

  const analyses = combination.analyses.map((a) => ({ _id: a._id, name: a.name, price: Number(a.price) || 0 }));
  const price = round2(analyses.reduce((sum, a) => sum + a.price, 0));

  const usedCombination = await UsedCombinations.create({
    patient: patientId,
    combination: combination._id,
    analyses,
    totalPriceAtTheTime: price,
    createdBy: user._id,
  });

  try {
    const { spec: saved } = await mutateSpec(spec, (s) =>
      upsertItem(s, {
        category: "combination",
        ref: "combination",
        refId: combination._id,
        name: combination.name,
        amount: 1,
        price,
        entry: { usedRecord: usedCombination._id, price, createdBy: user._id },
        extra: { analyses },
      })
    );
    return { usedCombination, specification: saved };
  } catch (err) {
    await UsedCombinations.deleteOne({ _id: usedCombination._id });
    throw err;
  }
}

export async function addExtraCharge(spec: SpecificationDoc, { label, amount, user }: { label?: string; amount: unknown; user: Actor }) {
  const price = round2(amount);
  if (!price || price <= 0) throw httpError(400, "Neispravan iznos troška.");

  const { spec: saved } = await mutateSpec(spec, (s) => {
    s.items.push({
      name: label?.trim() || "Dodatni trošak",
      category: "extra",
      amount: 1,
      price,
      date: new Date(),
      entries: [{ price, createdBy: user._id }],
    });
  });
  return saved;
}

// Naplata usluge nege (cena usluge × broj puta) kao stavka "Nega". Cena može biti 0
// (uprava je upisuje u specifikaciji). Vraća i id stavke, da bi se unos sestre
// vratio na odobrenje ako se stavka obriše.
export async function addServiceCharge(
  spec: SpecificationDoc,
  { name, times, unitPrice, createdBy, category = "care" }: { name: string; times: number; unitPrice: number; createdBy: Types.ObjectId; category?: "care" | "physio" | "professional" | "laundry" | "hygiene" }
) {
  const price = round2(times * Math.max(Number(unitPrice) || 0, 0));
  const { spec: saved, result: itemId } = await mutateSpec(spec, (s) => {
    s.items.push({ name, category, amount: times, price, date: new Date(), entries: [{ price, createdBy }] });
    return s.items[s.items.length - 1]!._id;
  });
  return { specification: saved, itemId, price };
}

// Vraća jednu potrošnju leka/artikla: stanje doma, porodično stanje i briše zapis o potrošnji
async function revertConsumption(kind: ConsumableKind, refId: unknown, patientId: unknown, usedId: unknown, homeAmount: number, familyAmount: number) {
  if (homeAmount > 0) await syncPackages(kind, await giveStock(kind.Item, { _id: refId }, homeAmount));
  if (familyAmount > 0) await giveStock(kind.Family, { patient: patientId, [kind.ref]: refId }, familyAmount, { upsert: true });
  if (usedId) await kind.Used.deleteOne({ _id: usedId });
}

export type BundlePart =
  | { kind: "medicine" | "article"; ref: Types.ObjectId; name: string; amount: number }
  | { kind: "analysis"; ref: Types.ObjectId; name: string; amount: number; analyses: Array<{ _id: Types.ObjectId; name: string; price?: number | null }> }
  | { kind: "professional" | "extra"; ref: Types.ObjectId; name: string; amount: number; unitPrice: number };

const qtyText = (n: number) => String(roundQty(n)).replace(".", ",");

// Kombinacija stavki (services/bundles.ts) ide u specifikaciju kao JEDNA stavka (category
// "bundle"): naziv kombinacije, a delovi u `analyses` (naziv × količina i cena), kao kod
// kombinacije analiza. Lekovi i materijal se i dalje uzimaju prvo sa porodičnog stanja (naplaćuje
// se samo stanje doma), a svaki deo ima svoj zapis u `entries` da bi brisanje vratilo stanje.
// Ako bilo koji deo ne uspe, sve prethodno se poništava — ništa se ne dodaje.
export async function addBundleCharge({ patientId, specificationId, name, parts, user }: { patientId: Id; specificationId?: unknown; name: string; parts: BundlePart[]; user: Actor }) {
  if (!isManagerRole(user.role)) throw httpError(403, "Stanje i specifikaciju menja samo uprava.");
  const spec = await resolveTargetSpecification(patientId, { specificationId });
  const undo: Array<() => Promise<unknown>> = [];
  const lines: Array<{ _id: Types.ObjectId; name: string; price: number }> = [];
  const entries: Array<EntryInput & { kind: string; ref: Types.ObjectId }> = [];

  try {
    for (const p of parts) {
      const label = p.amount === 1 ? p.name : `${p.name} × ${qtyText(p.amount)}`;
      if (p.kind === "medicine" || p.kind === "article") {
        const res = await consumeForPatient(p.kind, { patientId, itemId: p.ref, amount: p.amount, user, specificationId: spec._id, skipSpec: true });
        const kind = KINDS[p.kind];
        undo.push(() => revertConsumption(kind, p.ref, patientId, res.usedRecord._id, res.homeUsed, res.familyUsed));
        const price = round2(res.homeUsed * res.unitPrice);
        lines.push({ _id: p.ref, name: label, price });
        entries.push({ kind: p.kind, ref: p.ref, usedRecord: res.usedRecord._id as Types.ObjectId, homeAmount: res.homeUsed, familyAmount: res.familyUsed, price, createdBy: user._id });
      } else if (p.kind === "analysis") {
        const analyses = p.analyses.map((a) => ({ _id: a._id, name: a.name, price: Number(a.price) || 0 }));
        const unit = round2(analyses.reduce((sum, a) => sum + a.price, 0));
        for (let i = 0; i < p.amount; i++) {
          const used = await UsedCombinations.create({ patient: patientId, combination: p.ref, analyses, totalPriceAtTheTime: unit, createdBy: user._id });
          undo.push(() => UsedCombinations.deleteOne({ _id: used._id }));
          entries.push({ kind: "combination", ref: p.ref, usedRecord: used._id as Types.ObjectId, price: unit, createdBy: user._id });
        }
        lines.push({ _id: p.ref, name: label, price: round2(unit * p.amount) });
      } else {
        const price = round2(Math.max(Number((p as { unitPrice?: number }).unitPrice) || 0, 0) * p.amount);
        lines.push({ _id: p.ref, name: label, price });
        entries.push({ kind: p.kind, ref: p.ref, price, createdBy: user._id });
      }
    }

    const total = round2(lines.reduce((sum, l) => sum + l.price, 0));
    const { spec: saved, result: itemId } = await mutateSpec(spec, (s) => {
      s.items.push({ name, category: "bundle", amount: 1, price: total, date: new Date(), analyses: lines, entries });
      return s.items[s.items.length - 1]!._id;
    });
    return { specification: saved, itemId, total, lines };
  } catch (err) {
    for (const step of undo.reverse()) {
      try {
        await step();
      } catch (undoErr) {
        console.error("addBundleCharge undo failed:", undoErr);
      }
    }
    throw err;
  }
}

// Uklanja stavku i poništava sve što je ona izazvala. Stavka se PRVO uklanja iz
// specifikacije (sa proverom verzije), pa se tek onda vraća stanje — tako dva
// istovremena brisanja iste stavke ne mogu da vrate stanje dva puta.
// Vraća { specification, fullyReverted } — fullyReverted je false za stare
// stavke koje nemaju zapisane `entries` (tada se uklanja samo trošak).
export async function removeSpecItem(specId: Id, itemId: Id) {
  const spec = await Specification.findById(specId);
  if (!spec) throw httpError(404, "Specifikacija nije pronađena.");

  const { spec: saved, result: removed } = await mutateSpec(spec, (s) => {
    const item = s.items.id(itemId);
    if (!item) throw httpError(404, "Stavka nije pronađena.");
    const snapshot = item.toObject();
    item.deleteOne();
    return snapshot;
  });

  const entries = removed.entries || [];
  const kind = removed.category === "medicine" ? KINDS.medicine : removed.category === "articles" ? KINDS.article : null;
  const usedIds = entries.map((e) => e.usedRecord).filter(Boolean);
  let fullyReverted = removed.category === "extra" || removed.category === "care" || removed.category === "physio";

  // Kombinacija stavki: svaki deo se vraća za sebe
  if (removed.category === "bundle") {
    const usedCombinations: unknown[] = [];
    for (const e of entries) {
      const partKind = e.kind === "medicine" ? KINDS.medicine : e.kind === "article" ? KINDS.article : null;
      if (partKind && e.ref) await revertConsumption(partKind, e.ref, saved.patientId, e.usedRecord, e.homeAmount || 0, e.familyAmount || 0);
      else if (e.kind === "combination" && e.usedRecord) usedCombinations.push(e.usedRecord);
    }
    if (usedCombinations.length) await UsedCombinations.deleteMany({ _id: { $in: usedCombinations } });
    fullyReverted = true;
  }

  const refId = kind ? removed[kind.ref] : null;
  if (kind && refId && entries.length > 0) {
    for (const e of entries) {
      if (e.homeAmount > 0) {
        await syncPackages(kind, await giveStock(kind.Item, { _id: refId }, e.homeAmount));
      }
      if (e.familyAmount > 0) {
        await giveStock(kind.Family, { patient: saved.patientId, [kind.ref]: refId }, e.familyAmount, { upsert: true });
      }
    }
    await kind.Used.deleteMany({ _id: { $in: usedIds } });
    fullyReverted = true;
  } else if (removed.category === "combination" && usedIds.length > 0) {
    await UsedCombinations.deleteMany({ _id: { $in: usedIds } });
    fullyReverted = true;
  }

  await reopenNurseEntries(usedIds, removed._id);
  // Perionica / higijenski paket: unos se vraća na odobrenje
  await SupplyEntry.updateMany(
    { specItem: removed._id, status: "accepted" },
    { $set: { status: "pending", reviewedBy: null, reviewedAt: null, specification: null, specItem: null, chargedPrice: 0 } }
  );
  // Mesečna usluga: uprava je ručno obrisala naplatu za ovaj period — ne vraća se sama
  await SupplyEntry.updateMany({ "charges.specItem": removed._id }, { $set: { "charges.$.specItem": null, "charges.$.skipped": true } });
  return { specification: saved, fullyReverted };
}

// Menja naplaćenu količinu stavke.
//  - lek/artikal: povećanje skida razliku sa stanja doma (novi zapis o potrošnji),
//    smanjenje vraća razliku na stanje doma, od poslednjih dodavanja ka prvim
//  - analize: broj ponavljanja (ceo broj), svako ponavljanje ima svoj zapis
//  - ostalo (troškovi, nega): cena po komadu × količina
// Količina 0 nije dozvoljena — za to postoji brisanje stavke.
export async function setSpecItemAmount(specId: Id, itemId: Id, amountInput: unknown, user: Actor, unitPriceInput?: unknown) {
  const amount = roundQty(amountInput);
  if (!(amount > 0)) throw httpError(400, "Količina mora biti veća od 0. Za uklanjanje obrišite stavku.");
  const spec = await Specification.findById(specId);
  if (!spec) throw httpError(404, "Specifikacija nije pronađena.");
  const item = spec.items.id(itemId);
  if (!item) throw httpError(404, "Stavka nije pronađena.");
  if (item.category === "bundle") throw httpError(400, "Kombinacija stavki se ne menja. Obrišite je i dodajte ponovo.");

  const current = roundQty(item.amount || 0);
  const delta = roundQty(amount - current);
  const oldUnit = current > 0 ? (Number(item.price) || 0) / current : Number(item.price) || 0;
  // Cena po komadu se menja samo za negu i dodatne troškove (lekovi/artikli/analize imaju cenu iz cenovnika)
  const priced = item.category === "care" || item.category === "extra" || item.category === "physio" || item.category === "professional";
  const newUnit = priced && unitPriceInput !== undefined && unitPriceInput !== null && unitPriceInput !== "" ? round2(unitPriceInput) : null;
  if (newUnit !== null && newUnit < 0) throw httpError(400, "Cena ne može biti negativna.");
  if (delta === 0 && (newUnit === null || newUnit === round2(oldUnit))) return spec;
  const unit = newUnit ?? oldUnit;
  const kind = item.category === "medicine" ? KINDS.medicine : item.category === "articles" ? KINDS.article : null;
  const refId = kind ? item[kind.ref] : null;
  const hasEntries = (item.entries?.length ?? 0) > 0;
  const findItem = (s: SpecificationDoc) => {
    const it = s.items.id(itemId);
    if (!it) throw httpError(404, "Stavka nije pronađena.");
    return it;
  };

  // ---------- Lek / artikal sa zapisima o potrošnji ----------
  if (kind && refId && hasEntries) {
    if (delta > 0) {
      const stock = await kind.Item.findById(refId);
      if (!stock) throw httpError(404, kind === KINDS.medicine ? "Lek nije pronađen." : "Potrošni materijal nije pronađen.");
      const unitPrice = unit || Number(stock[kind.priceField]) || 0;
      const taken = await takeStock(kind.Item, { _id: refId }, delta);
      if (!taken) throw httpError(400, `Nedovoljno ${kind.label} na stanju doma (traženo još ${delta}, dostupno ${roundQty(stock.quantity)}).`);
      await syncPackages(kind, taken);
      let usedId: Types.ObjectId | null = null;
      try {
        const used = await kind.Used.create({
          patient: spec.patientId,
          [kind.ref]: refId,
          amount: delta,
          familyAmount: 0,
          homeAmount: delta,
          fromFamily: false,
          priceAtTheTime: unitPrice,
          createdBy: user._id,
          roleUsed: user.role,
        });
        usedId = used._id as Types.ObjectId;
        const price = round2(delta * unitPrice);
        const { spec: saved } = await mutateSpec(spec, (s) => {
          const it = findItem(s);
          it.amount = roundQty((it.amount || 0) + delta);
          it.price = round2((it.price || 0) + price);
          it.entries.push({ usedRecord: usedId, homeAmount: delta, familyAmount: 0, price, createdBy: user._id });
        });
        return saved;
      } catch (err) {
        await syncPackages(kind, await giveStock(kind.Item, { _id: refId }, delta));
        if (usedId) await kind.Used.deleteOne({ _id: usedId });
        throw err;
      }
    }

    // Smanjenje: od poslednjeg dodavanja ka prvom
    let returned = 0;
    let changes: Array<{ id: unknown; take: number; remove: boolean }> = [];
    const { spec: saved } = await mutateSpec(spec, (s) => {
      const it = findItem(s);
      returned = 0;
      changes = [];
      let remaining = -delta;
      for (let i = it.entries.length - 1; i >= 0 && remaining > EPS; i--) {
        const e = it.entries[i]!;
        const home = e.homeAmount || 0;
        const take = roundQty(Math.min(home, remaining));
        if (take <= 0) continue;
        e.price = round2((e.price || 0) - (home > 0 ? ((e.price || 0) * take) / home : 0));
        e.homeAmount = roundQty(home - take);
        remaining = roundQty(remaining - take);
        returned = roundQty(returned + take);
        const remove = e.homeAmount <= 0 && !((e.familyAmount || 0) > 0);
        if (e.usedRecord) changes.push({ id: e.usedRecord, take, remove });
        if (remove) e.deleteOne();
      }
      it.amount = amount;
      it.price = round2(unit * amount);
    });
    if (returned > 0) await syncPackages(kind, await giveStock(kind.Item, { _id: refId }, returned));
    for (const c of changes) {
      if (c.remove) await kind.Used.deleteOne({ _id: c.id });
      else await kind.Used.updateOne({ _id: c.id }, { $inc: { amount: -c.take, homeAmount: -c.take } });
    }
    const removedIds = changes.filter((c) => c.remove).map((c) => c.id);
    if (removedIds.length) await reopenNurseEntries(removedIds, null);
    return saved;
  }

  // ---------- Analize: ceo broj ponavljanja ----------
  if (item.category === "combination") {
    if (!Number.isInteger(amount)) throw httpError(400, "Broj analiza mora biti ceo broj.");
    const analyses = (item.analyses ?? []).map((a) => ({ _id: a._id, name: a.name, price: Number(a.price) || 0 }));
    const unitPrice = round2(unit || analyses.reduce((sum, a) => sum + a.price, 0));
    if (delta > 0) {
      const created = await UsedCombinations.insertMany(
        Array.from({ length: delta }, () => ({ patient: spec.patientId, combination: item.combination, analyses, totalPriceAtTheTime: unitPrice, createdBy: user._id }))
      );
      try {
        const { spec: saved } = await mutateSpec(spec, (s) => {
          const it = findItem(s);
          for (const c of created) it.entries.push({ usedRecord: c._id, price: unitPrice, createdBy: user._id });
          it.amount = amount;
          it.price = round2(unitPrice * amount);
        });
        return saved;
      } catch (err) {
        await UsedCombinations.deleteMany({ _id: { $in: created.map((c) => c._id) } });
        throw err;
      }
    }
    let removedIds: unknown[] = [];
    const { spec: saved } = await mutateSpec(spec, (s) => {
      const it = findItem(s);
      removedIds = [];
      for (let i = it.entries.length - 1; i >= 0 && removedIds.length < -delta; i--) {
        const e = it.entries[i]!;
        if (e.usedRecord) removedIds.push(e.usedRecord);
        e.deleteOne();
      }
      it.amount = amount;
      it.price = round2(unitPrice * amount);
    });
    if (removedIds.length) {
      await UsedCombinations.deleteMany({ _id: { $in: removedIds } });
      await reopenNurseEntries(removedIds, null);
    }
    return saved;
  }

  // ---------- Ostalo (nega, dodatni troškovi, stare stavke bez zapisa) ----------
  const { spec: saved } = await mutateSpec(spec, (s) => {
    const it = findItem(s);
    it.amount = amount;
    it.price = round2(unit * amount);
    if (it.entries.length === 1) it.entries[0]!.price = it.price;
  });
  return saved;
}

// Unos sestre čija je naplata obrisana iz specifikacije vraća se na odobrenje.
// Usluga koja je naplatila i artikal i cenu vraća se tek kad nestanu oba dela.
async function reopenNurseEntries(usedIds: unknown[], specItemId: unknown) {
  const or: Record<string, unknown>[] = [{ usedRecords: { $in: usedIds } }];
  if (specItemId) or.push({ specItems: specItemId });
  const linked = { status: "accepted", $or: or };
  const affected = await NurseEntry.find(linked, { _id: 1 });
  if (affected.length === 0) return;
  const ids = affected.map((e) => e._id);
  await NurseEntry.updateMany({ _id: { $in: ids } }, { $pull: { usedRecords: { $in: usedIds }, specItems: specItemId } });
  await NurseEntry.updateMany(
    { _id: { $in: ids }, usedRecords: { $size: 0 }, specItems: { $size: 0 } },
    {
      $set: {
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        acceptedAmount: null,
        chargedPrice: 0,
        specification: null,
        rejectReason: "",
      },
    }
  );
}
