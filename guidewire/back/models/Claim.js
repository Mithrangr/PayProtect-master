const mongoose = require("mongoose");

/**
 * Extended Claim schema for production-grade fraud detection + instant payout tracking.
 * Added fields:
 *   - fraudScore / fraudFlags / fraudLevel : output of fraudDetectionEngine
 *   - transactionId / payoutStatus / payoutMethod : UPI / Razorpay / Stripe tracking
 *   - retryCount : retry logic state
 *   - city / workerId / activeTriggers / riskProbability : for analytics + admin dashboard
 */
const claimSchema = new mongoose.Schema({
  // Core identity
  userId:    mongoose.Schema.Types.ObjectId,
  workerId:  { type: String, default: "" },   // e.g. "WKR-RAJU-99X"
  city:      { type: String, default: "" },   // e.g. "Chennai Metro"

  // Event context
  eventType:        { type: String, default: "" },    // e.g. "HEAVY_RAINFALL"
  activeTriggers:   { type: [String], default: [] },  // e.g. ["HEAVY_RAINFALL","SEVERE_WIND"]
  riskProbability:  { type: Number, default: 0 },     // 0.0 – 1.0 from XGBoost model

  // Payout
  payout:           { type: Number, default: 0 },     // Amount in INR
  status:           { type: String, default: "DRAFT" }, // DRAFT | FRAUD_FLAGGED | PAID | FAILED
  payoutStatus:     { type: String, default: "pending",
                      enum: ["pending", "processing", "success", "failed"] },
  payoutMethod:     { type: String, default: "UPI",
                      enum: ["UPI", "RAZORPAY", "STRIPE"] },
  transactionId:    { type: String, default: "" },    // e.g. TXN1713200000ABCD / pay_XXXXXXXX
  retryCount:       { type: Number, default: 0 },

  // Fraud detection output
  fraudScore:  { type: Number, default: 0 },         // 0–100
  fraudFlags:  { type: [String], default: [] },       // e.g. ["GPS_ANOMALY"]
  fraudLevel:  { type: String, default: "safe",
                 enum: ["safe", "suspicious", "high_risk"] },

  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model("Claim", claimSchema);