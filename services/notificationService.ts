import Notification from "../models/Notification.js";

export async function createNotification(userId: unknown, type: string, message: string) {
  try {
    await Notification.create({
      userId,
      type,
      message,
    });
  } catch (err) {
    console.error("Greška pri kreiranju notifikacije:", err);
  }
}

/** Obaveštenje svima iz uprave (aktivni nalozi) */
export async function notifyManagers(type: string, message: string) {
  const [{ default: User }, { MANAGER_ROLES }] = await Promise.all([import("../models/User.js"), import("../middleware/requireRole.js")]);
  const users = await User.find({ role: { $in: [...MANAGER_ROLES] }, status: { $ne: "suspended" }, loginAllowed: { $ne: false } }).select("_id").lean();
  await Promise.all(users.map((u) => createNotification(u._id, type, message)));
}
