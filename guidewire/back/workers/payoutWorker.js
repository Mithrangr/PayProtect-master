/**
 * payoutWorker.js
 *
 * Worker 3 – Instant Payout Execution Worker
 * Consumes jobs from "payoutQueue" (published by fraudWorker).
 *
 * Responsibilities:
 *   1. Select payment method (UPI primary, Razorpay fallback)
 *   2. Execute simulated payment with retry logic (max 3 retries)
 *   3. Update MongoDB Claim document: status, transactionId, payoutStatus
 *   4. Create a Payout document for transaction history
 *   5. Emit "payout_complete" socket event for frontend dashboard update
 *
 * Retry Strategy:
 *   - Retry 1: Immediate UPI retry (same provider)
 *   - Retry 2: Switch to Razorpay
 *   - Retry 3: Final attempt via Razorpay
 *   - After 3 failures: Mark claim FAILED, emit error log
 */

const { Worker } = require("bullmq");
const connection = require("../config/redis");
const failedQueue = require("../queue/failedQueue");
const Claim = require("../models/Claim");
const Payout = require("../models/Payout");
const upiSimulator = require("../services/upiSimulator");
const razorpaySimulator = require("../services/razorpaySimulator");
const stripeSimulator = require("../services/stripeSimulator");

const MAX_RETRIES = 3;

/**
 * executePaymentWithRetry
 * Attempts payment with UPI first, then Razorpay/Stripe on retry.
 */
async function executePaymentWithRetry(jobData, currentRetryCount) {
  const { workerId, amount, claimId } = jobData;

  for (let attempt = currentRetryCount; attempt < MAX_RETRIES; attempt++) {
    // Retry strategy:
    // Attempt 1: UPI (Primary for Indian Context)
    // Attempt 2: Razorpay (Fallback)
    // Attempt 3: Stripe (Final Fallback / Alternative)
    
    let methodName;
    let result;

    if (attempt === 0) {
      methodName = "UPI";
      result = await upiSimulator.processPayment({
        workerId, amount, claimId,
        upiId: `${(workerId || "worker").toLowerCase().replace(/[^a-z0-9]/g, "")}@paytm`
      });
    } else if (attempt === 1) {
      methodName = "RAZORPAY";
      result = await razorpaySimulator.processPayment({ workerId, amount, claimId });
    } else {
      methodName = "STRIPE";
      result = await stripeSimulator.processPayment({ workerId, amount, claimId });
    }

    if (global.io) global.io.emit("log",
      `[WORKER 3: Payout] 💳 Attempt ${attempt + 1}/${MAX_RETRIES} via ${methodName}...`
    );

    if (result.success) {
      return {
        ...result,
        attempt: attempt + 1,
        payoutMethod: methodName
      };
    }

    // Log retry failure
    if (global.io) global.io.emit("log",
      `[WORKER 3: Payout] ⚠️ Attempt ${attempt + 1} failed: ${result.error || "Unknown error"}. ${attempt + 1 < MAX_RETRIES ? "Retrying via next available gateway..." : "All retries exhausted."}`
    );
  }

  throw new Error(`PAYOUT_FAILED: All ${MAX_RETRIES} payment attempts failed for claim ${claimId}`);
}

const worker = new Worker(
  "payoutQueue",
  async (job) => {
    const { claimId, mongoClaimId, workerId, city, amount = 500, fraudLevel, fraudScore } = job.data;
    const currentRetryCount = job.data.retryCount || 0;

    if (global.io) global.io.emit("log",
      `[WORKER 3: Payout] Executing Smart Contract for ${claimId}`
    );

    // ── Step 1: Execute payment with retry logic ──────────────────────────────
    let paymentResult;
    try {
      paymentResult = await executePaymentWithRetry({ workerId, amount, claimId }, currentRetryCount);
    } catch (paymentErr) {
      if (mongoClaimId) {
        try {
          await Claim.findByIdAndUpdate(mongoClaimId, {
            status: "FAILED",
            payoutStatus: "failed",
            retryCount: MAX_RETRIES
          });
        } catch (_) { /* DB may be offline */ }
      }
      throw paymentErr;
    }

    const { txnId, payoutMethod } = paymentResult;
    const displayTxnId = txnId || paymentResult.paymentId || paymentResult.balanceTransaction || "TXN_UNKNOWN";

    // ── Step 2: Update Claim document in MongoDB ──────────────────────────────
    if (mongoClaimId) {
      try {
        await Claim.findByIdAndUpdate(mongoClaimId, {
          status: "PAID",
          payoutStatus: "success",
          transactionId: displayTxnId,
          payoutMethod,
          retryCount: paymentResult.attempt - 1
        });
        if (global.io) global.io.emit("log",
          `[WORKER 3: Payout] ✅ Claim ${claimId} marked PAID in MongoDB. (Method: ${payoutMethod}, TXN: ${displayTxnId})`
        );
      } catch (dbErr) {
        if (global.io) global.io.emit("log",
          `[WORKER 3: Payout] ⚠️ DB claim update failed: ${dbErr.message}`
        );
      }
    }

    // ── Step 3: Create Payout transaction history record ──────────────────────
    try {
      await Payout.create({
        workerId,
        claimId: mongoClaimId || null,
        amount,
        method: payoutMethod,
        transactionId: displayTxnId,
        upiId: paymentResult.upiId || "",
        upiRef: paymentResult.upiRef || "",
        status: "success",
        city: city || "",
        eventType: job.data.activeTriggers?.[0] || "WEATHER_DISRUPTION"
      });
    } catch (dbErr) {
      if (global.io) global.io.emit("log",
        `[WORKER 3: Payout] ⚠️ Payout history write failed: ${dbErr.message}`
      );
    }

    // ── Step 4: Emit success to WebSocket + structured payout_complete event ──
    if (global.io) {
      global.io.emit("log",
        `[WORKER 3: Payout] 💰 SUCCESS! ₹${amount} Disbursed via ${payoutMethod}. (Ref: ${displayTxnId})`
      );

      // Structured event for Dashboard to update balance and history
      global.io.emit("payout_complete", {
        claimId,
        amount,
        transactionId: displayTxnId,
        payoutMethod,
        fraudScore,
        fraudLevel,
        workerId,
        city,
        status: "success"
      });
    }
  },
  { connection }
);

worker.on("failed", async (job, err) => {
  if (global.io) global.io.emit("log",
    `❌ [WORKER 3: Payout] Critical Failure: ${err.message}`
  );
  await failedQueue.add("FAILED_JOB", { jobName: job.name, error: err.message });
});

module.exports = worker;