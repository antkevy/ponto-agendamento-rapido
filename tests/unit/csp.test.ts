import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildContentSecurityPolicy,
  cspHeader,
  generateCspNonce,
  localSupabaseOrigin,
} from "../../src/lib/csp.ts";

test("nonce tem 16 bytes em base64 e não repete", () => {
  const a = generateCspNonce();
  const b = generateCspNonce();
  assert.equal(Buffer.from(a, "base64").length, 16);
  assert.notEqual(a, b);
});

test("produção com nonce: script-src sem unsafe-inline, Turnstile por host", () => {
  const csp = buildContentSecurityPolicy({ nonce: "abc123+/=" });
  assert.ok(csp.includes("script-src 'self' 'nonce-abc123+/=' https://challenges.cloudflare.com"));
  assert.ok(
    !csp
      .split("; ")
      .find((d) => d.startsWith("script-src"))
      ?.includes("unsafe-inline"),
  );
  // style-src mantém unsafe-inline (style="" + Radix/Sonner em runtime)
  assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"));
  assert.ok(!csp.includes("strict-dynamic"));
});

test("produção sem nonce (API/erro): script-src sem unsafe-inline", () => {
  const csp = buildContentSecurityPolicy({});
  assert.ok(csp.includes("script-src 'self' https://challenges.cloudflare.com"));
});

test("dev mantém unsafe-inline em script (HMR do Vite)", () => {
  const csp = buildContentSecurityPolicy({ nonce: "abc", dev: true });
  assert.ok(csp.includes("script-src 'self' 'unsafe-inline'"));
});

test("nonce fora do alfabeto base64 nunca entra no header", () => {
  const csp = buildContentSecurityPolicy({ nonce: "x'; script-src *" });
  assert.ok(!csp.includes("script-src *"));
  assert.ok(csp.includes("script-src 'self' https://challenges.cloudflare.com"));
});

test("kill-switch e report-only", () => {
  assert.equal(cspHeader("0", {}), null);
  assert.equal(cspHeader("report", {})?.[0], "content-security-policy-report-only");
  assert.equal(cspHeader(undefined, {})?.[0], "content-security-policy");
  assert.equal(cspHeader("1", {})?.[0], "content-security-policy");
});

test("Supabase local só entra no connect-src em dev/E2E", () => {
  assert.equal(localSupabaseOrigin("http://127.0.0.1:54321"), "http://127.0.0.1:54321");
  assert.equal(localSupabaseOrigin("https://abc.supabase.co"), undefined);
  assert.equal(localSupabaseOrigin(undefined), undefined);
  const csp = buildContentSecurityPolicy({ localSupabaseOrigin: "http://127.0.0.1:54321" });
  assert.ok(
    csp.includes(
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org http://127.0.0.1:54321",
    ),
  );
});
