import Article from "../models/Articles.js";
import Patient from "../models/Patient.js";
import PatientArticle from "../models/PatientArticle.js";
import UsedArticles from "../models/UsedArticles.js";

import { consumeForPatient } from "../services/specificationCharges.js";
import { createEntries } from "../services/nurseEntries.js";
import { isManagerRole } from "../middleware/requireRole.js";
import type { Request, Response } from "express";
import { errorMessage, statusOf } from "../utils/errors.js";
import { param } from "../utils/http.js";
import { parseVolume, recalcPackages } from "../utils/stock.js";
import type { StockRef } from "../models/populated.js";


// ➕ Dodavanje novog ili postojećeg artikla
const addArticle = async (req: Request, res: Response) => {
  try {
    const {
      name,
      price,
      fromFamily,
      packages,
      unitsPerPackage,
      quantity,
      patientId,
    } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Naziv potrošnog materijala je obavezan.",
      });
    }

    let totalUnitsAdded = 0;
    const pkgCount = Number(packages) || 0;
    const unitsPerPkg = Number(unitsPerPackage) || 0;
    const looseQty = Number(quantity) || 0;

    if (pkgCount > 0 && unitsPerPkg > 0) {
      totalUnitsAdded += pkgCount * unitsPerPkg;
    }
    if (looseQty > 0) {
      totalUnitsAdded += looseQty;
    }

    if (totalUnitsAdded === 0) {
      return res.status(400).json({
        success: false,
        message: "Morate uneti bar jedno pakovanje ili količinu.",
      });
    }

    // =========================================
    // PORODIČNI ARTIKAL
    // =========================================
    if (fromFamily) {
      if (!patientId) {
        return res.status(400).json({
          success: false,
          message: "Morate poslati patientId za porodični potrošni materijal.",
        });
      }

      const article = await Article.findOne({ name });
      if (!article) {
        return res.status(404).json({
          success: false,
          message: "Potrošni materijal mora prvo postojati u sistemu.",
        });
      }

      const patientArticle = await PatientArticle.findOneAndUpdate(
        { patient: patientId, article: article._id },
        { $inc: { quantity: totalUnitsAdded } },
        { new: true, upsert: true }
      );

      return res.status(200).json({
        success: true,
        message: "Porodični potrošni materijal je dodat pacijentu.",
        patientArticle,
      });
    }

    // =========================================
    // DOMSKI ARTIKAL
    // =========================================
    // Cena je obavezna samo kada se dodaje domski artikal
    if (price === undefined || price === null) {
      return res.status(400).json({
        success: false,
        message: "Cena je obavezna za potrošni materijal koji dodaje dom.",
      });
    }

    const volume = parseVolume(req.body.volume);
    let article = await Article.findOne({ name });

    if (article) {
      // Ažuriranje postojećeg
      if (price !== undefined) {
        article.price = price;
      }
      if (volume) article.volume = volume;
      if (!article.unitsPerPackage && unitsPerPkg > 0) {
        article.unitsPerPackage = unitsPerPkg;
      }
      article.quantity += totalUnitsAdded;
      recalcPackages(article);
      await article.save();
      return res.status(200).json({ success: true, article });
    }

    // Kreiranje novog domskog artikla
    const newArticle = new Article({
      name,
      price,
      volume: volume ?? null,
      quantity: totalUnitsAdded,
      unitsPerPackage: unitsPerPkg || 0,
      createdBy: req.user._id,
    });
    recalcPackages(newArticle);
    await newArticle.save();

    return res.status(201).json({ success: true, article: newArticle });
  } catch (error) {
    console.error("addArticle error:", error);
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};



// 🔁 Ažuriranje artikla
const updateArticle = async (req: Request, res: Response) => {
  try {
    const id = param(req, "id");
    const {
      name,
      price,
      fromFamily,
      packages,
      unitsPerPackage,
      quantity,
      addQuantity,
    } = req.body;

    const article = await Article.findById(id);
    if (!article) {
      return res.status(404).json({ success: false, message: "Potrošni materijal nije pronađen." });
    }

    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) {
        return res.status(400).json({ success: false, message: "Naziv ne može biti prazan." });
      }
      const existing = await Article.findOne({ name: trimmed, _id: { $ne: id } });
      if (existing) {
        return res.status(400).json({ success: false, message: "Potrošni materijal sa tim nazivom već postoji." });
      }
      article.name = trimmed;
    }

    if (price !== undefined) {
      article.price = Number(price);
    }

    const volume = parseVolume(req.body.volume);
    if (volume !== undefined) article.set("volume", volume);

    if (unitsPerPackage !== undefined) {
      article.unitsPerPackage = Number(unitsPerPackage) || 0;
    }

    const u = article.unitsPerPackage || Number(unitsPerPackage) || 0;

    if (quantity !== undefined) {
      if (fromFamily) {
        article.familyQuantity = Number(quantity);
      } else {
        article.quantity = Number(quantity);
      }
    }

    if (addQuantity !== undefined) {
      if (fromFamily) {
        article.familyQuantity += Number(addQuantity);
      } else {
        article.quantity += Number(addQuantity);
      }
    }

    const pkgCount = Number(packages) || 0;
    if (pkgCount > 0 && u > 0) {
      const unitsToAdd = pkgCount * u;
      if (fromFamily) {
        article.familyQuantity += unitsToAdd;
      } else {
        article.quantity += unitsToAdd;
      }
    }

    recalcPackages(article);
    await article.save();

    return res.status(200).json({ success: true, article });
  } catch (error) {
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};

// 🗑️ Brisanje artikla
const deleteArticle = async (req: Request, res: Response) => {
  const id = param(req, "id");
  try {
    const deleted = await Article.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Potrošni materijal nije pronađen." });
    }
    return res.status(200).json({ success: true, message: "Potrošni materijal je izbrisan." });
  } catch (error) {
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};

// 📄 Dohvati sve artikle
const getArticles = async (_req: Request, res: Response) => {
  try {
    const articles = await Article.find().sort({ name: 1 }).lean();
    return res.status(200).json({ success: true, articles });
  } catch (error) {
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};

// 📄 Dohvati jedan artikal
const getArticle = async (req: Request, res: Response) => {
  const id = param(req, "id");
  try {
    const article = await Article.findById(id);
    if (!article) {
      return res.status(404).json({ success: false, message: "Potrošni materijal nije pronađen." });
    }
    return res.status(200).json({ success: true, article });
  } catch (error) {
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};

const addArticleToPatient = async (req: Request, res: Response) => {
  try {
    const { patientId, articleId, amount } = req.body;

    const patient = await Patient.findById(patientId);
    if (!patient) return res.status(404).json({ success: false, message: "Pacijent nije pronađen" });

    // Sestre: unos ide upravi na odobrenje (services/nurseEntries.ts)
    if (!isManagerRole(req.user.role)) {
      const { entries } = await createEntries(patientId, [{ type: "article", itemId: articleId, amount }], req.user);
      return res.status(200).json({ success: true, message: "Poslato upravi na odobrenje.", entries, specification: null, familyUsed: 0, homeUsed: 0 });
    }

    const result = await consumeForPatient("article", {
      patientId,
      itemId: articleId,
      amount,
      user: req.user,
      specificationId: req.body.specificationId,
    });

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("useArticle error:", error);
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};



// 📄 Istorija potrošnje pacijenta
const getPatientArticles = async (req: Request, res: Response) => {
  const patientId = param(req, "patientId");
  try {
    const articles = await UsedArticles.find({ patient: patientId })
      .populate("article", "name price")
      .populate("createdBy", "name role")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({ success: true, articles });
  } catch (error) {
    return res.status(statusOf(error)).json({ success: false, message: errorMessage(error) });
  }
};

const getPatientStockArticles = async (req: Request, res: Response) => {
  try {
    const patientId = param(req, "patientId");

    const patientArticles = await PatientArticle.find({
      patient: patientId, quantity: {$gt: 0},
    }).populate<{ article: StockRef | null }>("article", "name unitsPerPackage")

    

    // Artikal je mogao biti obrisan iz šifarnika — takve zapise preskačemo
    const formatted = patientArticles.flatMap(({ article, quantity }) => {
      if (!article) return [];
      const units = article.unitsPerPackage || 0;
      return [{
      _id: article._id,
      name: article.name,
      familyQuantity: quantity,
      unitsPerPackage: units,
      familyPackageCount: units > 0 ? Math.floor(quantity / units) : 0

      
    }];
    });
    
    return res.status(200).json({
      success: true,
      message:"artikli pronadjeni",
      articles: formatted,
    })
  } catch (error) {
    console.log("getPatientStockArticles error:", error)
    return res.status(500).json({
      success: false,
      message: errorMessage(error)
    })
    
  }
}


// Porodično stanje potrošnog materijala jednog korisnika (uprava): ispravka količine i uklanjanje
// PUT /api/articles/patient/:patientId/stock/:articleId { quantity }
const setPatientArticle = async (req: Request, res: Response) => {
  try {
    const quantity = Number(String(req.body?.quantity ?? "").replace(",", "."));
    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 100_000) return res.status(400).json({ success: false, message: "Unesite ispravnu količinu." });
    const row = await PatientArticle.findOneAndUpdate(
      { patient: param(req, "patientId"), article: param(req, "articleId") },
      { $set: { quantity: Math.round(quantity * 100) / 100 } },
      { new: true }
    ).catch(() => null);
    if (!row) return res.status(404).json({ success: false, message: "Stavka nije na porodičnom stanju." });
    return res.json({ success: true, patientArticle: row });
  } catch (error) {
    return res.status(500).json({ success: false, message: errorMessage(error) });
  }
};

// DELETE /api/articles/patient/:patientId/stock/:articleId
const deletePatientArticle = async (req: Request, res: Response) => {
  try {
    const r = await PatientArticle.deleteOne({ patient: param(req, "patientId"), article: param(req, "articleId") }).catch(() => null);
    if (!r?.deletedCount) return res.status(404).json({ success: false, message: "Stavka nije na porodičnom stanju." });
    return res.json({ success: true, message: "Uklonjeno sa porodičnog stanja." });
  } catch (error) {
    return res.status(500).json({ success: false, message: errorMessage(error) });
  }
};

export {
  setPatientArticle,
  deletePatientArticle,
  addArticle,
  updateArticle,
  deleteArticle,
  getArticles,
  getArticle,
  addArticleToPatient,
  getPatientArticles,
  getPatientStockArticles
};
