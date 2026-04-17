/**
 * upiSimulator.js
 *
 * Simulates UPI (Unified Payments Interface) payment flow for Indian gig workers.
 * Mimics the NPCI UPI settlement network behavior in test/demo mode.
 *
 * UPI is the primary payout channel for PayProtect – optimized for:
 *   - Low-bandwidth scenarios (< 1KB response)
 *   - Instant settlement (< 10s SLA for parametric payouts)
 *   - High-volume, small-value transactions (₹100 – ₹1000 range)
 *
 * Success rate: 90% (simulates real-world UPI availability including
 * intermittent PSP downtime - especially relevant in tier-2/3 cities).
 */

/**
 * Generates a realistic UPI Transaction Reference Number (UTR).
 * NPCI UTR format: 12-digit numeric string prefixed with bank code.
 * Example: "HDFC420000174512"
 */
function generateUpiTxnId() {
  const bankCodes = ["HDFC", "ICIC", "AXIS", "PAYTM", "GPAY", "PHPE", "YESB"];
  const bankCode = bankCodes[Math.floor(Math.random() * bankCodes.length)];
  const numericPart = Math.floor(100000000000 + Math.random() * 900000000000).toString();
  return `${bankCode}${numericPart}`;
}

/**
 * Generates a UPI payment app reference ID.
 * Format matches Google Pay / PhonePe / Paytm reference style.
 */
function generateUpiRef() {
  return `UPI${Date.now()}${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
}

/**
 * processPayment({ workerId, upiId, amount, claimId }) → Promise<result>
 *
 * Simulates UPI payment processing with realistic delay and success rate.
 *
 * @param {Object} params
 * @param {string} params.workerId   - Worker receiving payment
 * @param {string} params.upiId      - Destination UPI VPA (e.g. "raju@paytm")
 * @param {number} params.amount     - Amount in INR
 * @param {string} params.claimId    - Associated claim ID (for reference)
 * @returns {Promise<{success: boolean, txnId: string, upiRef: string, settlementTime: number, error?: string}>}
 */
async function processPayment({ workerId, upiId, amount, claimId }) {
  // Simulate NPCI network round-trip delay (500ms – 2500ms)
  const delay = 500 + Math.floor(Math.random() * 2000);
  await new Promise(r => setTimeout(r, delay));

  // 90% success rate — simulates real UPI infra availability
  // Failures model PSP timeouts, invalid VPA, bank server downtime
  const isSuccess = Math.random() < 0.90;

  if (!isSuccess) {
    return {
      success: false,
      txnId: "",
      upiRef: "",
      settlementTime: delay,
      error: "UPI_TIMEOUT: PSP did not respond within SLA. Will retry."
    };
  }

  const txnId = generateUpiTxnId();
  const upiRef = generateUpiRef();

  return {
    success: true,
    txnId,
    upiRef,
    settlementTime: delay,
    method: "UPI",
    amount,
    upiId: upiId || `${workerId.toLowerCase().replace(/[^a-z0-9]/g, "")}@paytm`,
    timestamp: new Date().toISOString()
  };
}

module.exports = { processPayment };
