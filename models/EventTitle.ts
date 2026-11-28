import mongoose, { type InferSchemaType } from "mongoose";
import { EVENT_CATEGORIES } from "./CalendarEvent.js";

// Nazivi događaja u kalendaru: pravi ih admin, osoblje ih bira iz padajućeg menija
// (da se isti pregled ne zove svaki put drugačije). Uz naziv može da stoji
// podrazumevana boja (vrsta) događaja.
const eventTitleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    calendar: { type: String, enum: [...EVENT_CATEGORIES, null], default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

eventTitleSchema.index({ name: 1 }, { unique: true, collation: { locale: "sr", strength: 2 } });

export type EventTitleAttrs = InferSchemaType<typeof eventTitleSchema>;
export default mongoose.model("EventTitle", eventTitleSchema);
