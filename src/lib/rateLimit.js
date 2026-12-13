// Eenvoudige rate limiting per IP-adres, enkel in het geheugen van de server.
// Er wordt niets in de database bewaard. Bij een herstart begint de teller opnieuw.
//
// Doel: gokken op wachtwoorden en misbruik van de publieke wachtkamer-routes afremmen
// (AVG art. 32, passende beveiligingsmaatregelen).

const DEFAULT_RULES = [
  // [pad, maximaal aantal verzoeken, venster in seconden]
  ["/api/auth/login", 10, 900],
  ["/api/auth/register", 5, 3600],
  ["/api/auth/request-password-reset", 5, 3600],
  ["/api/auth/reset-password", 10, 3600],
  ["/api/access-code/redeem", 10, 900],
  ["/api/public/intake/next", 120, 600],
  ["/api/public/intake/answer", 240, 600],
  ["/api/public/intake/result", 60, 600],
];
const GENERAL_LIMIT = [600, 60]; // alle andere /api/-verzoeken: 600 per minuut per IP

export function clientIp(headers, remoteAddress) {
  const fwd = headers["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd;
  if (first) {
    const ip = String(first).split(",")[0].trim();
    if (ip) return ip;
  }
  return remoteAddress || "onbekend";
}

export function createRateLimiter({ rules = DEFAULT_RULES, general = GENERAL_LIMIT, now = () => Date.now() } = {}) {
  const hits = new Map(); // sleutel -> array van tijdstempels (ms)
  const ruleByPath = new Map(rules.map(([p, max, win]) => [p, { max, windowMs: win * 1000 }]));
  const generalRule = { max: general[0], windowMs: general[1] * 1000 };
  let lastSweep = now();

  function sweep(t) {
    if (t - lastSweep < 600000) return;
    lastSweep = t;
    for (const [k, arr] of hits) {
      if (!arr.length || t - arr[arr.length - 1] > 3600000) hits.delete(k);
    }
  }

  function hit(key, rule, t) {
    const arr = hits.get(key) || [];
    while (arr.length && t - arr[0] > rule.windowMs) arr.shift();
    if (arr.length >= rule.max) {
      hits.set(key, arr);
      const retryAfter = Math.max(1, Math.ceil((arr[0] + rule.windowMs - t) / 1000));
      return retryAfter;
    }
    arr.push(t);
    hits.set(key, arr);
    return 0;
  }

  // Geeft 0 terug als het verzoek door mag, anders het aantal seconden wachttijd.
  function check({ method, pathname, ip }) {
    if (method === "OPTIONS" || method === "HEAD") return 0;
    if (!pathname.startsWith("/api/")) return 0;
    if (pathname === "/api/health") return 0;
    if (pathname === "/api/billing/webhook") return 0; // Mollie roept dit zelf aan
    const t = now();
    sweep(t);
    const rule = ruleByPath.get(pathname);
    if (rule && method === "POST") {
      const wait = hit(ip + "|" + pathname, rule, t);
      if (wait) return wait;
    }
    return hit(ip + "|*", generalRule, t);
  }

  return { check, size: () => hits.size };
}
