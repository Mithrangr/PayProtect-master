// models/Payout.js
const mongoose = require("mongoose");

/**
 * Extended Payout schema for transaction history tracking.
 * Each payout record maps 1:1 with a successful Claim.
 * Supports UPI, Razorpay (test mode), and Stripe (sandbox) flows.
 */
const payoutSchema = new mongoose.Schema({
  // Identity
  workerId:  { type: String, default: "" },
  claimId:   { type: mongoose.Schema.Types.ObjectId, ref: "Claim" },

  // Amount & settlement
  amount:        { type: Number, default: 0 },       // Amount in INR
  method:        { type: String, default: "UPI",
                   enum: ["UPI", "RAZORPAY", "STRIPE"] },

  // Payment reference
  transactionId: { type: String, default: "" },       // e.g. TXN1713200000ABCD
  upiId:         { type: String, default: "" },        // e.g. worker@paytm
  upiRef:        { type: String, default: "" },        // UPI reference number

  // Status lifecycle: pending → processing → success | failed
  status:        { type: String, default: "pending",
                   enum: ["pending", "processing", "success", "failed"] },
  retryCount:    { type: Number, default: 0 },

  // Context for analytics
  city:          { type: String, default: "" },
  eventType:     { type: String, default: "" },

  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model("Payout", payoutSchema);