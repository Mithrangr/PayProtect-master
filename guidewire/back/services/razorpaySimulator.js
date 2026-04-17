/**
 * razorpaySimulator.js
 *
 * Simulates Razorpay test-mode payment flow for insurance payouts.
 * Falls back from UPI when UPI retries are exhausted or for Pro Delivery
 * plan workers who prefer card/netbanking settlement.
 *
 * Razorpay test IDs follow the format: pay_<10 char alphanumeric>
 * Order IDs follow the format: order_<14 char alphanumeric>
 *
 * Success rate: 95% (Razorpay has higher reliability than UPI PSPs
 * because it routes through multiple acquiring banks).
 */

/**
 * Generates a Razorpay-style Payment ID.
 * Format: "pay_XXXXXXXXXX" (10 alphanumeric chars, mixed case)
 */
function generateRazorpayPaymentId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "pay_";
  for (let i = 0; i < 14; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Generates a Razorpay-style Order ID.
 * Format: "order_XXXXXXXXXXXXXX" (14 alphanumeric chars)
 */
function generateRazorpayOrderId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "order_";
  for (let i = 0; i < 14; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * processPayment({ workerId, amount, claimId }) → Promise<result>
 *
 * Simulates Razorpay payment capture with realistic delay.
 *
 * @param {Object} params
 * @param {string} params.workerId  - Worker receiving payment
 * @param {number} params.amount    - Amount in INR (internally in paise: amount * 100)
 * @param {string} params.claimId   - Associated claim ID
 * @returns {Promise<{success: boolean, paymentId: string, orderId: string, method: string, error?: string}>}
 */
async function processPayment({ workerId, amount, claimId }) {
  // Simulate Razorpay capture API delay (800ms – 3000ms)
  const delay = 800 + Math.floor(Math.random() * 2200);
  await new Promise(r => setTimeout(r, delay));

  // 95% success rate
  const isSuccess = Math.random() < 0.95;

  if (!isSuccess) {
    return {
      success: false,
      paymentId: "",
      orderId: "",
      method: "RAZORPAY",
      error: "RAZORPAY_CAPTURE_FAILED: Payment capture rejected by acquiring bank."
    };
  }

  const paymentId = generateRazorpayPaymentId();
  const orderId = generateRazorpayOrderId();

  return {
    success: true,
    paymentId,
    orderId,
    txnId: paymentId,          // Normalized field for Claim model
    method: "RAZORPAY",
    amount,
    amountPaise: amount * 100, // Razorpay works in paise
    currency: "INR",
    timestamp: new Date().toISOString()
  };
}

module.exports = { processPayment };
