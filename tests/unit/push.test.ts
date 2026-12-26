import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  confirmationPayload,
  encryptPushPayload,
  isReminderDue,
  ownerDepositPayload,
  parsePushSubscription,
  pushGate,
  reminderPayload,
  VAPID_PUBLIC_KEY,
} from "../../src/lib/push.ts";

const now = new Date("2026-12-23T12:00:00Z");
const d = (days: number) => new Date(now.getTime() + days * 864e5).toISOString();
const trial = { status: "trialing", trial_ends_at: d(10) };
const active = { status: "active", current_period_end: d(20) };

describe("pushGate — Profissional / trial / Essencial", () => {
  test("Profissional ativo libera", () =>
    assert.deepEqual(
      pushGate({ planSlug: "profissional", subscription: active, ownerEnabled: true }, now),
      { allowed: true, reason: "ok" },
    ));
  test("trial libera como demonstração (qualquer plano)", () => {
    assert.equal(
      pushGate({ planSlug: "essencial", subscription: trial, ownerEnabled: true }, now).allowed,
      true,
    );
    assert.equal(
      pushGate({ planSlug: "profissional", subscription: trial, ownerEnabled: true }, now).reason,
      "trial",
    );
  });
  test("Essencial pago não libera", () =>
    assert.deepEqual(
      pushGate({ planSlug: "essencial", subscription: active, ownerEnabled: true }, now),
      { allowed: false, reason: "essencial" },
    ));
  test("dono desligou bloqueia mesmo Profissional", () =>
    assert.equal(
      pushGate({ planSlug: "profissional", subscription: active, ownerEnabled: false }, now).reason,
      "desligado",
    ));
  test("ownerEnabled ausente (schema antigo) = ligado", () =>
    assert.equal(
      pushGate({ planSlug: "profissional", subscription: active, ownerEnabled: null }, now).allowed,
      true,
    ));
  test("sem assinatura / trial vencido bloqueia", () => {
    assert.equal(
      pushGate({ planSlug: "profissional", subscription: null, ownerEnabled: true }, now).reason,
      "inativo",
    );
    assert.equal(
      pushGate(
        {
          planSlug: "profissional",
          subscription: { status: "trialing", trial_ends_at: d(-1) },
          ownerEnabled: true,
        },
        now,
      ).allowed,
      false,
    );
  });
  test("Profissional em carência de atraso mantém", () =>
    assert.equal(
      pushGate(
        {
          planSlug: "profissional",
          subscription: { status: "past_due", past_due_since: d(-2), current_period_end: d(-2) },
          ownerEnabled: true,
        },
        now,
      ).allowed,
      true,
    ));
});

describe("isReminderDue — janela 50–70 min", () => {
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  test("60 min entra", () => assert.equal(isReminderDue(at(60), now), true));
  test("bordas 50 e 70 entram", () => {
    assert.equal(isReminderDue(at(50), now), true);
    assert.equal(isReminderDue(at(70), now), true);
  });
  test("49 e 71 ficam fora", () => {
    assert.equal(isReminderDue(at(49), now), false);
    assert.equal(isReminderDue(at(71), now), false);
  });
  test("passado fica fora", () => assert.equal(isReminderDue(at(-10), now), false));
});

describe("payloads", () => {
  const info = {
    businessName: "BarberShop",
    slug: "barbershop",
    serviceName: "Degradê",
    startsAt: new Date("2026-12-24T17:00:00Z"), // 14:00 em America/Fortaleza
    timeZone: "America/Fortaleza",
    agendamentoId: "abc",
  };
  test("confirmação traz serviço, data, hora local e url", () => {
    const payload = confirmationPayload(info);
    assert.match(payload.title, /confirmado/);
    assert.match(payload.body, /Degradê/);
    assert.match(payload.body, /24\/12/);
    assert.match(payload.body, /14:00/);
    assert.equal(payload.url, "/p/barbershop");
  });
  test("lembrete traz hora local", () => {
    const payload = reminderPayload(info);
    assert.match(payload.title, /Lembrete/);
    assert.match(payload.body, /14:00/);
  });
  test("sem serviço usa texto genérico", () =>
    assert.match(reminderPayload({ ...info, serviceName: null }).body, /Seu horário/));
  test("aviso ao dono: sinal com valor, cliente, horário e Dinheiro", () => {
    const payload = ownerDepositPayload({
      transactionId: "tx-1",
      amountCents: 3000,
      paidFull: false,
      clientName: "Maria",
      serviceName: "Corte",
      startsAt: new Date("2026-12-24T17:00:00Z"),
      timeZone: "America/Fortaleza",
    });
    assert.match(payload.title, /Sinal recebido/);
    assert.match(payload.title, /30,00/);
    assert.match(payload.body, /Maria · Corte/);
    assert.match(payload.body, /24\/12 às 14:00/);
    assert.equal(payload.url, "/app/faturamento");
    assert.equal(payload.tag, "zodyn-sinal-tx-1");
  });
  test("aviso ao dono: prepay vira pagamento antecipado", () => {
    const payload = ownerDepositPayload({
      transactionId: "tx-2",
      amountCents: 10000,
      paidFull: true,
      clientName: null,
      serviceName: null,
      startsAt: null,
    });
    assert.match(payload.title, /Pagamento antecipado recebido/);
    assert.match(payload.body, /Cliente · Atendimento/);
  });
});

describe("parsePushSubscription", () => {
  test("aceita subscription válida", async () => {
    const keyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
    const parsed = parsePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: {
        p256dh: bytesToBase64Url(raw),
        auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
      },
    });
    assert.ok(parsed);
  });
  test("recusa http, chave curta e lixo", () => {
    assert.equal(
      parsePushSubscription({
        endpoint: "http://example.com/x",
        keys: { p256dh: "AAAA", auth: "AAAA" },
      }),
      null,
    );
    assert.equal(parsePushSubscription(null), null);
    assert.equal(parsePushSubscription({ endpoint: "https://x.example" }), null);
  });
});

describe("VAPID pública", () => {
  test("é ponto P-256 não comprimido (65 bytes, 0x04)", () => {
    const bytes = base64UrlToBytes(VAPID_PUBLIC_KEY);
    assert.equal(bytes.length, 65);
    assert.equal(bytes[0], 0x04);
  });
});

describe("encryptPushPayload — round-trip RFC 8291", () => {
  test("navegador (chave do cliente) consegue decifrar", async () => {
    // Lado "navegador": par ECDH + auth secret, como o PushManager gera.
    const uaKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeys.publicKey));
    const authSecret = crypto.getRandomValues(new Uint8Array(16));
    const subscription = {
      endpoint: "https://push.example.com/send/1",
      keys: { p256dh: bytesToBase64Url(uaPublic), auth: bytesToBase64Url(authSecret) },
    };
    const plaintext = JSON.stringify({ title: "Lembrete", body: "Degradê hoje às 14:00" });
    const body = await encryptPushPayload(subscription, plaintext);

    // Decifra como o navegador: salt/rs/idlen/keyid + AES-GCM.
    const salt = body.slice(0, 16);
    const idlen = body[20];
    const asPublic = body.slice(21, 21 + idlen);
    const ciphertext = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey(
      "raw",
      asPublic as BufferSource,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const shared = new Uint8Array(
      await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaKeys.privateKey, 256),
    );
    const hmac = async (key: Uint8Array, data: Uint8Array) => {
      const k = await crypto.subtle.importKey(
        "raw",
        key as BufferSource,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
    };
    const concat = (...parts: Uint8Array[]) => {
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    };
    const encoder = new TextEncoder();
    const prk = await hmac(authSecret, shared);
    const ikm = (
      await hmac(
        prk,
        concat(concat(encoder.encode("WebPush: info\0"), uaPublic, asPublic), new Uint8Array([1])),
      )
    ).slice(0, 32);
    const prk2 = await hmac(salt, ikm);
    const cek = (
      await hmac(prk2, concat(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))
    ).slice(0, 16);
    const nonce = (
      await hmac(prk2, concat(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))
    ).slice(0, 12);
    const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, [
      "decrypt",
    ]);
    const decrypted = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce as BufferSource },
        aesKey,
        ciphertext as BufferSource,
      ),
    );
    // Último byte é o delimitador 0x02; o resto é o payload.
    assert.equal(decrypted[decrypted.length - 1], 2);
    assert.equal(new TextDecoder().decode(decrypted.slice(0, -1)), plaintext);
  });
});
