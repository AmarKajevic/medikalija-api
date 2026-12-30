import Patient from "../models/Patient.js";
import User, { ACTIVE_ROLES } from "../models/User.js";
import Medicine from "../models/Medicine.js";
import { listOccurrences } from "../services/calendarEvents.js";
import Notification from "../models/Notification.js";
import { isManagerRole } from "../middleware/requireRole.js";
import { loadStaffActivity } from "../services/staffActivity.js";
import { EXPIRY_WARNING_DAYS, listExpiringSpecifications, notifyExpiringSpecifications } from "../services/specExpiry.js";
import type { Request, Response } from "express";

const LOW_STOCK_THRESHOLD = 10;

export const getStats = async (req: Request, res: Response) => {
  try {
    const isManager = isManagerRole(req.user.role);
    const now = new Date();
    const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    const [activePatients, upcomingEvents, unreadNotifications] = await Promise.all([
      Patient.countDocuments({ dischargeDate: null }),
      // Uključuje i događaje koji su već počeli a još traju, i termine iz ponavljanja
      // Do 50 termina: broj na početnoj je tačan, a lista prikazuje prvih nekoliko
      listOccurrences({ from: now, to: in7Days }).then((list) => list.slice(0, 50)),
      Notification.countDocuments({ userId: req.user._id, isRead: false }),
    ]);

    if (!isManager) {
      // Moji unosi: isti izvor kao "Aktivnosti osoblja" (nega, lekovi, materijal, fizikalna, dijagnoze...)
      const recentActivity = await loadStaffActivity({ userId: String(req.user._id), from: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000), to: now, limit: 10 }).then((list) => list.slice(0, 10));

      return res.status(200).json({
        success: true,
        stats: {
          scope: "personal",
          activePatients,
          upcomingEvents,
          unreadNotifications,
          recentActivity,
        },
      });
    }

    const in30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [
      dischargedPatients,
      admittedLast30Days,
      staffByRole,
      lowStockMedicines,
      staffActivity,
      expiringSpecifications,
    ] = await Promise.all([
      Patient.countDocuments({ dischargeDate: { $ne: null } }),
      Patient.countDocuments({ admissionDate: { $gte: in30Days } }),
      User.aggregate<{ _id: string; count: number }>([
        { $match: { role: { $in: [...ACTIVE_ROLES] } } },
        { $group: { _id: "$role", count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      Medicine.find({ quantity: { $lte: LOW_STOCK_THRESHOLD } })
        .sort({ quantity: 1 })
        .select("name quantity unitsPerPackage")
        .limit(10),
      // Isti podaci kao stranica "Aktivnosti osoblja" (poslednjih 7 dana, najnovije prve)
      loadStaffActivity({ from: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), to: now, limit: 12 }).then((list) => list.slice(0, 12)),
      listExpiringSpecifications(),
      // Obaveštenja upravi o specifikacijama koje ističu (jednom po periodu)
      notifyExpiringSpecifications(),
    ]);

    return res.status(200).json({
      success: true,
      stats: {
        scope: "facility",
        patients: {
          active: activePatients,
          discharged: dischargedPatients,
          admittedLast30Days,
        },
        staffByRole: staffByRole.map((r) => ({ role: r._id, count: r.count })),
        lowStockMedicines,
        upcomingEvents,
        unreadNotifications,
        staffActivity,
        expiringSpecifications,
        expiryWarningDays: EXPIRY_WARNING_DAYS,
      },
    });
  } catch (err) {
    console.error("Greška u getStats:", err);
    return res.status(500).json({ success: false, error: "Greška pri učitavanju statistike" });
  }
};
