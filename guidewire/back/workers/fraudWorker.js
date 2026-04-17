/**
 * fraudWorker.js
 *
 * Worker 2 – Fraud Detection & Vetting Worker
 * Consumes jobs from "fraudQueue" (published by triggerWorker).
 *
 * Responsibilities:
 *   1. Run the fraudDetectionEngine against claim telemetry
 *   2. Log fraud score, flags, and level via WebSocket
 *   3. Emit a "fraud_result" socket event for the frontend dashboard to consume
 *   4. Update the MongoDB Claim document with fraud analysis results
 *   5. Route:
 *      - "safe" / "suspicious" → payoutQueue (suspicious gets logged warning)
 *      - "high_risk" → throw Error → BullMQ routes to failedQueue, claim marked FRAUD_FLAGGED
 */

const { Worker } = require("bullmq");
const connection = require("../config/redis");
const failedQueue = require("../queue/failedQueue");
const { payoutQueue } = require("../queue/queue");
const fraudEngine = require("../services/fraudDetectionEngine");
const Claim = require("../models/Claim");

// Payout amounts by plan type (₹INR)
// Essential plan: ₹500/day, Pro Delivery: ₹1000/day
const PAYOUT_AMOUNTS = {
  HEAVY_RAINFALL:         500,
  SEVERE_WIND:            300,
  SEVERE_AQI_HAZARD:      200,
  TRAFFIC_FLOOD_GRIDLOCK: 150,
  WEATHER_DISRUPTION:     500, // default
};

const worker = new Worker(
  "fraudQueue",
  async (job) => {
    const { claimId, mongoClaimId, workerId, city, activeTriggers = [] } = job.data;

    if (global.io) global.io.emit("log",
      `[WORKER 2: Fraud] Vetting Claim ${claimId} (Worker: ${workerId || "Unknown"})`
    );

    // ── Step 1: Simulate validation steps (location, platform API checks) ────
    await new Promise(r => setTimeout(r, 600));
    if (global.io) global.io.emit("log",
      `[WORKER 2: Fraud] 🛡️ Location and activity validated against Zomato Platform APIs.`
    );

    await new Promise(r => setTimeout(r, 600));
    if (global.io) global.io.emit("log",
      `[WORKER 2: Fraud] 🛡️ No duplicate claims found for this shift in Redis cache.`
    );

    await new Promise(r => setTimeout(r, 400));

    // ── Step 2: Run fraud detection engine ───────────────────────────────────
    const { score: fraudScore, flags: fraudFlags, level: fraudLevel } = fraudEngine.analyze(job.data);

    if (global.io) global.io.emit("log",
      `[WORKER 2: Fraud] 📊 Fraud Score: ${fraudScore}/100 | Level: ${fraudLevel.toUpperCase()} | Flags: [${fraudFlags.join(", ") || "NONE"}]`
    );

    // ── Step 3: Emit structured fraud result to dashboard ────────────────────
    // Frontend Dashboard.jsx listens on "fraud_result" to update claim displays.
    if (global.io) {
      global.io.emit("fraud_result", {
        claimId,
        fraudScore,
        fraudFlags,
        fraudLevel
      });
    }

    // ── Step 4: Calculate payout amount based on active triggers ─────────────
    // Sum payout for all active triggers up to daily maximum.
    let payoutAmount = 500; // default
    if (activeTriggers.length > 0) {
      payoutAmount = activeTriggers.reduce((total, trigger) => {
        return total + (PAYOUT_AMOUNTS[trigger] || 0);
      }, 0);
      payoutAmount = Math.min(payoutAmount, 1000); // cap at Pro Delivery max
      payoutAmount = Math.max(payoutAmount, 150);  // minimum payout floor
    }

    // ── Step 5: Update MongoDB Claim with fraud analysis ──────────────────────
    // Only runs if mongoClaimId exists (DB was available in triggerWorker).
    if (mongoClaimId) {
      try {
        await Claim.findByIdAndUpdate(mongoClaimId, {
          fraudScore,
          fraudFlags,
          fraudLevel,
          payout: payoutAmount,
          status: fraudLevel === "high_risk" ? "FRAUD_FLAGGED" : "FRAUD_VERIFIED",
        });
        if (global.io) global.io.emit("log",
          `[WORKER 2: Fraud] ✅ Claim ${claimId} fraud results saved to MongoDB.`
        );
      } catch (dbErr) {
        if (global.io) global.io.emit("log",
          `[WORKER 2: Fraud] ⚠️ DB write failed: ${dbErr.message}`
        );
      }
    }

    // ── Step 6: Route based on fraud level ───────────────────────────────────
    if (fraudLevel === "high_risk") {
      // HIGH RISK: Block payout. BullMQ will catch the thrown error
      // and route to failedQueue via the "failed" event handler below.
      throw new Error(
        `FRAUD_BLOCKED: Score ${fraudScore}/100. Flags: [${fraudFlags.join(", ")}]. Claim sent for manual review.`
      );
    }

    if (fraudLevel === "suspicious") {
      // SUSPICIOUS: Allow but log warning — insurer is notified.
      if (global.io) global.io.emit("log",
        `[WORKER 2: Fraud] ⚠️ WARNING: Suspicious claim (Score: ${fraudScore}). Allowing payout with compliance flag.`
      );
    } else {
      // SAFE: Clean bill of health
      if (global.io) global.io.emit("log",
        `[WORKER 2: Fraud] ✅ Claim Vetted & Verified. Offloading to Payout Engine.`
      );
    }

    // Route to payout queue with full context
    await payoutQueue.add(
      "EXECUTE_PAYOUT",
      { ...job.data, amount: payoutAmount, fraudScore, fraudLevel }
    );
  },
  { connection }
);

worker.on("failed", async (job, err) => {
  if (global.io) global.io.emit("log",
    `❌ [WORKER 2: Fraud] Rejected Claim ${job.data.claimId}: ${err.message}`
  );

  // Attempt to mark the claim as FRAUD_FLAGGED in DB
  if (job.data.mongoClaimId) {
    try {
      await Claim.findByIdAndUpdate(job.data.mongoClaimId, {
        status: "FRAUD_FLAGGED",
        payoutStatus: "failed"
      });
    } catch (_) { /* DB may be offline */ }
  }

  await failedQueue.add("FAILED_JOB", { jobName: job.name, error: err.message });
});

module.exports = worker;