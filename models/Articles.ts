import mongoose from "mongoose";

const articleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    price: { type: Number},
    /** Zapremina jednog komada u ml (opciono; npr. fiziološki rastvor 1000 ml). Cena važi za ceo komad,
     *  a potrošnja se može uneti u ml (300 ml = 0,3 komada). */
    volume: { type: Number, default: null, min: 0 },

    // 👇 ukupna količina artikla u domu
    quantity: { type: Number, required: true, default: 0 },

    // 👇 ukupna količina artikla doneta od porodice
    familyQuantity: { type: Number, default: 0 },

    // 👇 koliko artikala ima jedno pakovanje
    unitsPerPackage: { type: Number, default: 0 },

    // 👇 broj punih pakovanja (računa se iz quantity)
    packageCount: { type: Number, default: 0 },


    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

// Dodavanje/porodične zalihe traže artikal po nazivu
articleSchema.index({ name: 1 });

const Article = mongoose.model("Article", articleSchema);
export default Article;
