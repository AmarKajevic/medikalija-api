import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import { requireManager } from "../middleware/requireRole.js";
import { createStockIssue, deleteStockIssue, getStockIssues } from "../controllers/stockIssueController.js";

// Izdavanje sa stanja doma kuhinji — samo uprava
const router = express.Router();
router.get("/", authMiddleware, requireManager, getStockIssues);
router.post("/", authMiddleware, requireManager, createStockIssue);
router.delete("/:id", authMiddleware, requireManager, deleteStockIssue);
export default router;
