/**
 * triggerWorker.js
 *
 * Worker 1 – Event Trigger Worker
 * Consumes jobs from "eventQueue" (published by /trigger/ingest).
 *
 * Responsibilities:
 *   1. Log the incoming telemetry event
 *   2. Create a DRAFT Claim document in MongoDB with full context
 *   3. Route the claim (with real MongoDB _id) to the fraudQueue for vetting
 *
 * The real MongoDB _id is passed downstream so fraudWorker and payoutWorker
 * can update the same document rather than creating orphan records.
 */

const { Worker } = require("bullmq");
const connection = require("../config/redis");
const failedQueue = require("../queue/failedQueue");
const { fraudQueue } = require("../queue/queue");
const Claim = require("../models/Claim");

const worker = new Worker(
  "eventQueue",
  async (job) => {
    const { city, rainfall, wind, aqi, riskProbability, workerId, activeTriggers } = job.data;

    if (global.io) global.io.emit("log",
      `[WORKER 1: Event] Processing Trigger: ${job.name} (Risk: ${(riskProbability * 100).toFixed(1)}%)`
    );

    // ── Step 1: Determine primary event type ─────────────────────────────────
    // Use the highest-severity trigger as the canonical eventType for the claim.
    const eventType = activeTriggers && activeTriggers.length > 0
      ? activeTriggers[0]
      : "WEATHER_DISRUPTION";

    // ── Step 2: Create DRAFT Claim in MongoDB ────────────────────────────────
    // All fields are stored upfront for audit trail. Status starts as "DRAFT"
    // and progresses through: DRAFT → FRAUD_CHECK → PAID | FRAUD_FLAGGED | FAILED
    let claimId = `CLM-${Date.now()}`; // fallback string ID if DB is offline
    let mongoClaimId = null;

    try {
      const claim = await Claim.create({
        workerId: workerId || "",
        city: city || "",
        eventType,
        activeTriggers: activeTriggers || [],
        riskProbability: riskProbability || 0,
        payout: 500,            // Default payout amount; updated after fraud check
        status: "DRAFT",
        payoutStatus: "pending",
        payoutMethod: "UPI"     // Default; can be overridden by worker plan type
      });
      mongoClaimId = claim._id;
      claimId = claim._id.toString();
      if (global.io) global.io.emit("log",
        `[WORKER 1: Event] ✅ Claim ${claimId} created in MongoDB. Status: DRAFT`
      );
    } catch (dbErr) {
      // DB unavailable — use fallback string ID, pipeline continues
      if (global.io) global.io.emit("log",
        `[WORKER 1: Event] ⚠️ DB offline. Using ephemeral claimId: ${claimId}`
      );
    }

    // Simulate processing delay for UI drama (represents claims ledger write)
    await new Promise(r => setTimeout(r, 1500));

    if (global.io) global.io.emit("log",
      `[WORKER 1: Event] Claim Drafted. Offloading to Fraud Queue for vetting.`
    );

    // ── Step 3: Route to Fraud Queue ─────────────────────────────────────────
    // Passes full telemetry context + MongoDB _id so downstream workers
    // can update the existing document instead of creating new ones.
    await fraudQueue.add(
      "FRAUD_CHECK",
      { ...job.data, claimId, mongoClaimId: mongoClaimId ? mongoClaimId.toString() : null },
      { attempts: 3, backoff: { type: "exponential", delay: 2000 } }
    );
  },
  { connection }
);

worker.on("failed", async (job, err) => {
  if (global.io) global.io.emit("log", `❌ [WORKER 1: Event] Failed: ${err.message}`);
  await failedQueue.add("FAILED_JOB", { jobName: job.name, error: err.message });
});

module.exports = worker;