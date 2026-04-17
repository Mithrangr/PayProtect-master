/**
 * routes/claims.js
 *
 * REST API endpoints for claims history, payout tracking, and fraud summaries.
 * Consumed by the Dashboard frontend (ClaimsTab, Home KPI cards).
 *
 * All endpoints gracefully degrade if MongoDB is offline — they return
 * simulated/empty data so the frontend never shows an error state.
 */

const express = require("express");
const router = express.Router();
const Claim = require("../models/Claim");
const Payout = require("../models/Payout");

// ── GET /claims?workerId=&limit= ─────────────────────────────────────────────
// Returns paginated claims for a specific worker, newest first.
// Used by ClaimsTab to show real DB-backed claims with fraud flags.
router.get("/", async (req, res) => {
  try {
    const { workerId, limit = 20, page = 1 } = req.query;
    const query = workerId ? { workerId } : {};

    const claims = await Claim.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit))
      .lean();

    // Transform to UI-friendly format compatible with existing claims state shape
    const formatted = claims.map(c => ({
      id: c.transactionId || c._id.toString(),
      mongoId: c._id.toString(),
      type: c.eventType
        ? c.eventType.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase())
        : "Weather Disruption Payout",
      trigger: buildTriggerDescription(c),
      amount: c.payout ? `+ ₹${c.payout.toFixed(2)}` : "+ ₹0.00",
      status: c.payoutStatus,
      fraudLevel: c.fraudLevel,
      fraudScore: c.fraudScore,
      fraudFlags: c.fraudFlags,
      city: c.city,
      createdAt: c.createdAt
    }));

    res.json({ success: true, claims: formatted, total: claims.length });
  } catch (err) {
    // Return empty array on DB error — frontend handles this gracefully
    res.json({ success: false, claims: [], error: err.message });
  }
});

// ── GET /claims/stats ────────────────────────────────────────────────────────
// Aggregate stats for admin/insurer dashboard: approval rates, totals, etc.
router.get("/stats", async (req, res) => {
  try {
    const [total, paid, failed, fraudFlagged, suspicious] = await Promise.all([
      Claim.countDocuments(),
      Claim.countDocuments({ payoutStatus: "success" }),
      Claim.countDocuments({ payoutStatus: "failed" }),
      Claim.countDocuments({ fraudLevel: "high_risk" }),
      Claim.countDocuments({ fraudLevel: "suspicious" }),
    ]);

    // Total paid amount
    const paidAmounts = await Claim.aggregate([
      { $match: { payoutStatus: "success" } },
      { $group: { _id: null, total: { $sum: "$payout" } } }
    ]);
    const totalPaidAmount = paidAmounts[0]?.total || 0;

    const approvalRate = total > 0 ? ((paid / total) * 100).toFixed(1) : 0;
    const fraudRate = total > 0 ? ((fraudFlagged / total) * 100).toFixed(1) : 0;

    res.json({
      success: true,
      stats: {
        totalClaims: total,
        paidClaims: paid,
        failedClaims: failed,
        fraudFlaggedClaims: fraudFlagged,
        suspiciousClaims: suspicious,
        safeClaims: total - fraudFlagged - suspicious,
        totalPaidAmount,
        approvalRate: Number(approvalRate),
        fraudRate: Number(fraudRate)
      }
    });
  } catch (err) {
    res.json({ success: false, stats: getDefaultStats(), error: err.message });
  }
});

// ── GET /claims/payouts?workerId= ────────────────────────────────────────────
// Returns payout transaction history for a worker.
// Used by Worker Dashboard to show earnings protected + payout history.
router.get("/payouts", async (req, res) => {
  try {
    const { workerId, limit = 10 } = req.query;
    const query = workerId ? { workerId, status: "success" } : { status: "success" };

    const payouts = await Payout.find(query)
      .sort({ createdAt: -1 })
      .limit(Number(limit))
      .lean();

    const totalEarningsProtected = payouts.reduce((sum, p) => sum + (p.amount || 0), 0);

    res.json({
      success: true,
      payouts: payouts.map(p => ({
        transactionId: p.transactionId,
        amount: p.amount,
        method: p.method,
        upiRef: p.upiRef,
        city: p.city,
        createdAt: p.createdAt
      })),
      totalEarningsProtected
    });
  } catch (err) {
    res.json({ success: false, payouts: [], totalEarningsProtected: 0, error: err.message });
  }
});

// ── GET /claims/fraud-summary ────────────────────────────────────────────────
// Fraud analytics: top flags, score distribution, city breakdown.
// Used by Admin dashboard tab.
router.get("/fraud-summary", async (req, res) => {
  try {
    // Top fraud flags across all claims
    const flagsAgg = await Claim.aggregate([
      { $unwind: { path: "$fraudFlags", preserveNullAndEmptyArrays: false } },
      { $group: { _id: "$fraudFlags", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 }
    ]);

    // Fraud level distribution
    const levelAgg = await Claim.aggregate([
      { $group: { _id: "$fraudLevel", count: { $sum: 1 } } }
    ]);

    // City-level claim density (for risk indicators)
    const cityAgg = await Claim.aggregate([
      { $match: { city: { $ne: "" } } },
      { $group: { _id: "$city", totalClaims: { $sum: 1 }, totalPaid: { $sum: "$payout" } } },
      { $sort: { totalClaims: -1 } },
      { $limit: 10 }
    ]);

    res.json({
      success: true,
      topFlags: flagsAgg.map(f => ({ flag: f._id, count: f.count })),
      levelDistribution: levelAgg.map(l => ({ level: l._id || "unknown", count: l.count })),
      cityRisk: cityAgg.map(c => ({
        city: c._id,
        totalClaims: c.totalClaims,
        totalPaid: c.totalPaid
      }))
    });
  } catch (err) {
    res.json({ success: false, topFlags: [], levelDistribution: [], cityRisk: [], error: err.message });
  }
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildTriggerDescription(claim) {
  const parts = [];

  if (claim.activeTriggers && claim.activeTriggers.length > 0) {
    parts.push(`Auto-triggered via ${claim.activeTriggers.map(t => t.replace(/_/g, " ")).join(", ")}`);
  } else {
    parts.push("Auto-triggered via Localized Disruption");
  }

  // Append fraud status in plain English (displayed in existing claim card subtitle)
  if (claim.fraudLevel === "safe") {
    parts.push("🛡️ Fraud Check: Safe");
  } else if (claim.fraudLevel === "suspicious") {
    parts.push("⚠️ Fraud Check: Suspicious (Approved with flag)");
  } else if (claim.fraudLevel === "high_risk") {
    parts.push("❌ Fraud Check: High Risk (Blocked)");
  }

  return parts.join(" · ");
}

function getDefaultStats() {
  return {
    totalClaims: 0, paidClaims: 0, failedClaims: 0,
    fraudFlaggedClaims: 0, suspiciousClaims: 0, safeClaims: 0,
    totalPaidAmount: 0, approvalRate: 0, fraudRate: 0
  };
}

module.exports = router;
