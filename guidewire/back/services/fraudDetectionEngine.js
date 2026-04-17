/**
 * fraudDetectionEngine.js
 *
 * Stateless fraud scoring engine for Indian gig-economy insurance claims.
 * Returns a fraud score (0–100) along with flags explaining why.
 *
 * Score bands:
 *   0–30  → safe       (auto-approve payout)
 *   31–70 → suspicious (approve with warning logged)
 *   71–100 → high_risk (reject, route to failedQueue)
 *
 * Rules are lightweight and designed for low-latency BullMQ worker usage.
 * No external API calls; all checks are deterministic from the job payload.
 */

// Known Indian metro cities that are valid claim origins.
const KNOWN_INDIAN_CITIES = [
  "chennai", "mumbai", "delhi", "bangalore", "bengaluru",
  "hyderabad", "kolkata", "pune", "ahmedabad", "jaipur",
  "surat", "lucknow", "nagpur", "indore", "bhopal",
  "visakhapatnam", "patna", "vadodara", "coimbatore",
  "madurai", "nashik", "faridabad", "meerut", "rajkot",
  "thane", "noida", "gurugram", "kochi", "chandigarh"
];

const VALID_WORKER_ID_REGEX = /^WKR-[A-Z0-9]+-[0-9A-Z]+$/i;

// Persistence for behavioral rules (In-memory for demo)
const lastClaimTimestamps = {};
const lastKnownCoordinates = {};
const workerHistory = {}; // { workerId: { claimCount, totalPayout } }
const deviceRegistry = {}; // { workerId: [deviceId1, deviceId2] }

/**
 * analyze(data) → { score, flags, level }
 */
function analyze(data) {
  const { 
    rainfall = 0, wind = 0, aqi = 0, riskProbability = 0, 
    workerId = "", city = "", 
    coordinates, // { lat, lng }
    deviceId = "DEV-UNKNOWN",
    timestamp = Date.now()
  } = data;
  
  let score = 0;
  const flags = [];

  // ── RULE 1: Physically impossible rainfall value ──────────────────────────
  if (rainfall > 300) {
    score += 40;
    flags.push("WEATHER_DATA_ANOMALY");
  }

  // ── RULE 2: Suspiciously round telemetry values ───────────────────────────
  if (rainfall > 0 && Number.isInteger(rainfall) && rainfall % 50 === 0) {
    score += 15;
    flags.push("SUSPICIOUSLY_ROUND_VALUE");
  }

  // ── RULE 3: Physically impossible wind speed ──────────────────────────────
  if (wind > 200) {
    score += 45;
    flags.push("IMPOSSIBLE_WIND_SPEED");
  }

  // ── RULE 4: Impossible AQI value ─────────────────────────────────────────
  if (aqi > 500) {
    score += 30;
    flags.push("IMPOSSIBLE_AQI_VALUE");
  }

  // ── RULE 5: High claim frequency ──────────────────────────────────────────
  const now = timestamp;
  if (workerId && lastClaimTimestamps[workerId]) {
    const gap = now - lastClaimTimestamps[workerId];
    if (gap < 60 * 1000) { 
      score += 35;
      flags.push("HIGH_CLAIM_FREQUENCY");
    }
  }

  // ── RULE 6: GPS Spoofing - Unrealistic Jumps ──────────────────────────────
  if (workerId && coordinates && lastKnownCoordinates[workerId]) {
    const last = lastKnownCoordinates[workerId];
    // Simple Euclidean distance for demo (approximate)
    const dist = Math.sqrt(
      Math.pow(coordinates.lat - last.lat, 2) + 
      Math.pow(coordinates.lng - last.lng, 2)
    );
    const timeGapHours = (now - last.timestamp) / (1000 * 60 * 60);
    
    // If movement > 100km in < 5 mins (0.08h) = flag
    if (timeGapHours > 0 && (dist / timeGapHours) > 2) { // 2 degrees is roughly 220km
       score += 50;
       flags.push("GPS_SPOOF_JUMP");
    }
  }

  // ── RULE 7: Fake Weather Validation (Historical Cross-Check) ──────────────
  // In a real app, this calls an external API like OpenWeather History.
  // Here we simulate a mismatch if riskProbability is very low but rainfall is high.
  if (rainfall > 100 && riskProbability < 0.2) {
    score += 40;
    flags.push("WEATHER_HISTORY_MISMATCH");
  }

  // ── RULE 8: Behavioral Anomaly - Claim Volume ─────────────────────────────
  if (workerId) {
    if (!workerHistory[workerId]) workerHistory[workerId] = { count: 0 };
    workerHistory[workerId].count++;
    
    // If worker has > 5 claims in 24 hours (simulated)
    if (workerHistory[workerId].count > 5) {
      score += 25;
      flags.push("BEHAVIORAL_ANOMALY_VOLUME");
    }
  }

  // ── RULE 9: Device / Session Anomaly ──────────────────────────────────────
  if (workerId && deviceId) {
    if (!deviceRegistry[workerId]) deviceRegistry[workerId] = [deviceId];
    else if (!deviceRegistry[workerId].includes(deviceId)) {
      score += 15;
      flags.push("UNRECOGNIZED_DEVICE");
      deviceRegistry[workerId].push(deviceId);
    }
  }

  // ── RULE 10: Missing or malformed worker ID ────────────────────────────────
  if (!workerId || !VALID_WORKER_ID_REGEX.test(workerId)) {
    score += 25;
    flags.push("MISSING_OR_INVALID_WORKER_ID");
  }

  // ── RULE 11: Unrecognized delivery city ──────────────────────────────────
  const cityLower = city.toLowerCase().trim();
  if (!cityLower || !KNOWN_INDIAN_CITIES.some(known => cityLower.includes(known))) {
    score += 20;
    flags.push("UNRECOGNIZED_CITY");
  }

  // Update persistent state
  if (workerId) {
    lastClaimTimestamps[workerId] = now;
    if (coordinates) {
      lastKnownCoordinates[workerId] = { ...coordinates, timestamp: now };
    }
  }

  const finalScore = Math.min(100, score);
  let level;
  if (finalScore <= 30) level = "safe";
  else if (finalScore <= 70) level = "suspicious";
  else level = "high_risk";

  return { score: finalScore, flags, level };
}

module.exports = { analyze };

