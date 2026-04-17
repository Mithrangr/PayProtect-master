/**
 * stripeSimulator.js
 *
 * Simulates Stripe sandbox payment flow for international gig platforms 
 * or premium workers who prefer card-based payouts.
 *
 * Stripe Transfer/Payout IDs follow the format: tr_XXXXX or po_XXXXX
 *
 * Success rate: 98% (Highest reliability among the three methods).
 */

/**
 * Generates a Stripe-style Transfer ID.
 * Format: "tr_XXXXXXXXXXXXXXXX" (24 chars)
 */
function generateStripeTransferId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "tr_";
  for (let i = 0; i < 24; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * processPayment({ workerId, amount, claimId }) → Promise<result>
 *
 * Simulates Stripe Payout/Transfer API with realistic delay.
 *
 * @param {Object} params
 * @param {string} params.workerId  - Worker receiving payment
 * @param {number} params.amount    - Amount in INR
 * @param {string} params.claimId   - Associated claim ID
 * @returns {Promise<{success: boolean, balanceTransaction: string, method: string, error?: string}>}
 */
async function processPayment({ workerId, amount, claimId }) {
  // Simulate Stripe API round-trip delay (1000ms – 4000ms)
  const delay = 1000 + Math.floor(Math.random() * 3000);
  await new Promise(r => setTimeout(r, delay));

  // 98% success rate
  const isSuccess = Math.random() < 0.98;

  if (!isSuccess) {
    return {
      success: false,
      balanceTransaction: "",
      method: "STRIPE",
      error: "STRIPE_TRANSFER_ERROR: Could not verify destination account status."
    };
  }

  const txnId = generateStripeTransferId();

  return {
    success: true,
    txnId,
    balanceTransaction: txnId,
    method: "STRIPE",
    amount,
    currency: "inr",
    timestamp: new Date().toISOString()
  };
}

module.exports = { processPayment };
