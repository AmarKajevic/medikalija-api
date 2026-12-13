import mongoose from "mongoose";

// Ocena odgovora pomoćnika "Pomoć" (👍/👎): po njima se nalaze pogrešni odgovori i dopunjava
// uputstvo (services/help/guide.ts). Pitanje i odgovor su bez imena pacijenata (scrub).
const HelpFeedbackSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  role: { type: String, default: "" },
  rating: { type: String, enum: ["up", "down"], required: true },
  question: { type: String, required: true },
  answer: { type: String, default: "" },
  page: { type: String, default: "" },
  // Ocene se same brišu posle godinu dana
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 365 },
});

HelpFeedbackSchema.index({ rating: 1, createdAt: -1 });

export default mongoose.model("HelpFeedback", HelpFeedbackSchema);
