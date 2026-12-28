import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  bytesToBase64Url,
  isAllowedPushEndpoint,
  parsePushSubscription,
} from "../../src/lib/push.ts";
import { inviteAcceptDecision, isValidInviteToken } from "../../src/lib/team-invite.ts";
import { rateLimit } from "../../src/lib/rate-limit.ts";

describe("push SSRF allowlist", () => {
  test("aceita os push services reais dos navegadores", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://web.push.apple.com/QOabc",
      "https://db5p.notify.windows.com/w/?token=BQY",
    ]) {
      assert.equal(isAllowedPushEndpoint(endpoint), true, endpoint);
    }
  });

  test("recusa host arbitrário, interno, credencial e porta fora da 443", () => {
    for (const endpoint of [
      "https://evil.example.com/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://localhost/admin",
      "https://fcm.googleapis.com.evil.com/fcm/send/x",
      "https://evilfcm.googleapis.com/x",
      "https://user:pass@fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/fcm/send/x",
      "http://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com/fcm/send/x#frag",
      "not-a-url",
    ]) {
      assert.equal(isAllowedPushEndpoint(endpoint), false, endpoint);
    }
  });

  test("parsePushSubscription recusa endpoint fora da allowlist mesmo com chaves válidas", async () => {
    const keyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
    const keys = {
      p256dh: bytesToBase64Url(raw),
      auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    assert.equal(parsePushSubscription({ endpoint: "https://evil.example.com/x", keys }), null);
    assert.ok(parsePushSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys }));
  });
});

describe("convite de equipe com consentimento", () => {
  const now = Date.parse("2026-12-28T00:00:00Z");
  const base = {
    acceptedAt: null,
    expiresAt: "2027-01-04T00:00:00Z",
    inviteEmail: "func@exemplo.com",
    userEmail: "Func@Exemplo.com",
    nowMs: now,
  };

  test("aceita só o e-mail convidado, dentro do prazo, uma vez", () => {
    assert.deepEqual(inviteAcceptDecision(base), { ok: true });
    assert.deepEqual(inviteAcceptDecision({ ...base, userEmail: "outro@exemplo.com" }), {
      ok: false,
      reason: "email_diferente",
    });
    assert.deepEqual(inviteAcceptDecision({ ...base, userEmail: null }), {
      ok: false,
      reason: "email_diferente",
    });
    assert.deepEqual(inviteAcceptDecision({ ...base, expiresAt: "2026-12-27T00:00:00Z" }), {
      ok: false,
      reason: "expirado",
    });
    assert.deepEqual(inviteAcceptDecision({ ...base, acceptedAt: "2026-12-28T01:00:00Z" }), {
      ok: false,
      reason: "ja_aceito",
    });
  });

  test("token tem formato estrito de 32 bytes base64url", () => {
    assert.equal(isValidInviteToken("A".repeat(43)), true);
    assert.equal(isValidInviteToken("curto"), false);
    assert.equal(isValidInviteToken("A".repeat(42) + "+"), false);
    assert.equal(isValidInviteToken(null), false);
  });
});

describe("rate limit local (fallback do distribuído)", () => {
  test("corta acima do teto na janela", () => {
    const key = `test-${Math.random()}`;
    assert.equal(rateLimit(key, { limit: 2, windowMs: 60_000 }).ok, true);
    assert.equal(rateLimit(key, { limit: 2, windowMs: 60_000 }).ok, true);
    const blocked = rateLimit(key, { limit: 2, windowMs: 60_000 });
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retryAfterMs > 0);
  });
});
