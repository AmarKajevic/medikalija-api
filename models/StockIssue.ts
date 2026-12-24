import mongoose from "mongoose";

// Izdavanje sa stanja doma službi (za sada kuhinja): lekovi i potrošni materijal
// se skidaju sa stanja, ali ne idu ni jednom korisniku u specifikaciju.
export const STOCK_ISSUE_DEPARTMENTS = ["kitchen"] as const;
export type StockIssueDepartment = (typeof STOCK_ISSUE_DEPARTMENTS)[number];
export const STOCK_ISSUE_KINDS = ["medicine", "article"] as const;
export type StockIssueKind = (typeof STOCK_ISSUE_KINDS)[number];

const stockIssueSchema = new mongoose.Schema(
  {
    department: { type: String, enum: STOCK_ISSUE_DEPARTMENTS, default: "kitchen", required: true },
    kind: { type: String, enum: STOCK_ISSUE_KINDS, required: true },
    /** Lek ili potrošni materijal (zavisno od kind) */
    item: { type: mongoose.Schema.Types.ObjectId, required: true },
    /** Naziv u trenutku izdavanja (ostaje i ako se stavka kasnije obriše iz šifarnika) */
    name: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    /** Cena po komadu u trenutku izdavanja (RSD) */
    unitPrice: { type: Number, default: 0 },
    /** Dan izdavanja (UTC ponoć) */
    date: { type: Date, required: true },
    note: { type: String, default: "", maxlength: 300 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

stockIssueSchema.index({ department: 1, date: -1 });

const StockIssue = mongoose.model("StockIssue", stockIssueSchema);
export default StockIssue;
