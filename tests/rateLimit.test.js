import test from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, clientIp } from "../src/lib/rateLimit.js";

function limiter(overrides = {}) {
  let t = 1_000_000;
  const rl = createRateLimiter({ now: () => t, ...overrides });
  return { rl, advance: (ms) => { t += ms; } };
}

test("login: de 11e poging binnen 15 minuten wordt geweigerd", () => {
  const { rl } = limiter();
  const req = { method: "POST", pathname: "/api/auth/login", ip: "1.1.1.1" };
  for (let i = 0; i < 10; i++) assert.equal(rl.check(req), 0);
  assert.ok(rl.check(req) > 0);
});

test("na het venster mag een IP weer proberen", () => {
  const { rl, advance } = limiter();
  const req = { method: "POST", pathname: "/api/auth/login", ip: "1.1.1.1" };
  for (let i = 0; i < 10; i++) rl.check(req);
  assert.ok(rl.check(req) > 0);
  advance(901_000);
  assert.equal(rl.check(req), 0);
});

test("een ander IP wordt niet geraakt", () => {
  const { rl } = limiter();
  for (let i = 0; i < 11; i++) rl.check({ method: "POST", pathname: "/api/auth/login", ip: "1.1.1.1" });
  assert.equal(rl.check({ method: "POST", pathname: "/api/auth/login", ip: "2.2.2.2" }), 0);
});

test("OPTIONS, health en de Mollie-webhook tellen niet mee", () => {
  const { rl } = limiter({ general: [1, 60] });
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.check({ method: "OPTIONS", pathname: "/api/auth/login", ip: "3.3.3.3" }), 0);
    assert.equal(rl.check({ method: "GET", pathname: "/api/health", ip: "3.3.3.3" }), 0);
    assert.equal(rl.check({ method: "POST", pathname: "/api/billing/webhook", ip: "3.3.3.3" }), 0);
  }
});

test("algemene limiet geldt voor alle andere API-routes", () => {
  const { rl } = limiter({ general: [3, 60] });
  const req = { method: "GET", pathname: "/api/sessions", ip: "4.4.4.4" };
  for (let i = 0; i < 3; i++) assert.equal(rl.check(req), 0);
  assert.ok(rl.check(req) > 0);
});

test("clientIp neemt het eerste adres uit X-Forwarded-For", () => {
  assert.equal(clientIp({ "x-forwarded-for": "5.5.5.5, 10.0.0.1" }, "127.0.0.1"), "5.5.5.5");
  assert.equal(clientIp({}, "127.0.0.1"), "127.0.0.1");
});
