/**
 * Web Push (confirmação + lembrete 1h antes) — lógica pura e testável.
 *
 * Gate (decisão documentada): o lembrete automático é recurso do plano
 * Profissional. O período grátis (trial, em qualquer plano) TAMBÉM libera,
 * como demonstração do recurso — é assim que o dono vê o valor antes de
 * assinar; ao fim do trial, só o Profissional mantém. Essencial pago não
 * oferece nem envia. O dono pode desligar em Configurações > Mensagens
 * (`profissionais.push_reminders_enabled`, padrão ligado).
 *
 * A chave pública VAPID pode ficar no código (é pública por definição);
 * a privada vive só no secret VAPID_PRIVATE_KEY do Worker.
 */

import { saasAccess, type SaasSubscriptionLike } from "./saas-entitlement.ts";

export const VAPID_PUBLIC_KEY =
  "BFUJZVEOttyk0Bsmf2JSqlTt8ySzX-BtuZSnpVtEAbi4fpfr1gHaPa9f7gbLLlpRU4mtoOv3oVmqUKjFYhxGOpU";

/** Janela do lembrete: agendamento começando entre 50 e 70 min a partir de agora. */
export const REMINDER_WINDOW_MIN_MINUTES = 50;
export const REMINDER_WINDOW_MAX_MINUTES = 70;

export type PushGateReason = "ok" | "trial" | "essencial" | "inativo" | "desligado";

export type PushGate = { allowed: boolean; reason: PushGateReason };

export function pushGate(
  input: {
    planSlug: string | null | undefined;
    subscription: SaasSubscriptionLike;
    /** false = dono desligou; null/undefined = padrão (ligado) ou schema ausente. */
    ownerEnabled: boolean | null | undefined;
  },
  now: Date = new Date(),
): PushGate {
  if (input.ownerEnabled === false) return { allowed: false, reason: "desligado" };
  const access = saasAccess(input.subscription, now);
  if (!access.publicPageActive) return { allowed: false, reason: "inativo" };
  if (access.state === "trial") return { allowed: true, reason: "trial" };
  if (input.planSlug === "profissional") return { allowed: true, reason: "ok" };
  return { allowed: false, reason: "essencial" };
}

/** true se o agendamento entra na janela do lembrete (~1h antes). */
export function isReminderDue(startsAt: Date, now: Date = new Date()): boolean {
  const diffMs = startsAt.getTime() - now.getTime();
  return (
    diffMs >= REMINDER_WINDOW_MIN_MINUTES * 60_000 && diffMs <= REMINDER_WINDOW_MAX_MINUTES * 60_000
  );
}

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
};

function timeLabel(startsAt: Date, timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: timeZone?.trim() || "America/Sao_Paulo",
    }).format(startsAt);
  } catch {
    return new Intl.DateTimeFormat("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "America/Sao_Paulo",
    }).format(startsAt);
  }
}

function dateLabel(startsAt: Date, timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      timeZone: timeZone?.trim() || "America/Sao_Paulo",
    }).format(startsAt);
  } catch {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      timeZone: "America/Sao_Paulo",
    }).format(startsAt);
  }
}

export type PushAppointmentInfo = {
  businessName: string;
  slug: string;
  serviceName: string | null;
  startsAt: Date;
  timeZone?: string | null;
  agendamentoId: string;
};

export function confirmationPayload(info: PushAppointmentInfo): PushPayload {
  const service = info.serviceName?.trim() || "Seu horário";
  return {
    title: `Agendamento confirmado — ${info.businessName}`,
    body: `${service} no dia ${dateLabel(info.startsAt, info.timeZone)} às ${timeLabel(info.startsAt, info.timeZone)}. Te avisamos 1h antes.`,
    url: `/p/${info.slug}`,
    tag: `agendai-confirmacao-${info.agendamentoId}`,
  };
}

export function reminderPayload(info: PushAppointmentInfo): PushPayload {
  const service = info.serviceName?.trim() || "Seu horário";
  return {
    title: `Lembrete — ${info.businessName}`,
    body: `${service} hoje às ${timeLabel(info.startsAt, info.timeZone)}. Chegue alguns minutos antes.`,
    url: `/p/${info.slug}`,
    tag: `agendai-lembrete-${info.agendamentoId}`,
  };
}

export type OwnerDepositPushInfo = {
  /** Id da linha em payment_transactions: tag única por pagamento. */
  transactionId: string;
  amountCents: number;
  /** true = total pago antecipado (prepay); false = só o sinal. */
  paidFull: boolean;
  clientName: string | null;
  serviceName: string | null;
  startsAt: Date | null;
  timeZone?: string | null;
};

/**
 * Push pro dono quando o webhook confirma sinal/total antecipado. O
 * checkout aceita Pix/cartão conforme a conta Connect, então o texto não
 * crava o meio de pagamento. Tocar abre Dinheiro, onde fica o comprovante.
 */
export function ownerDepositPayload(info: OwnerDepositPushInfo): PushPayload {
  const amount = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Math.max(0, info.amountCents) / 100);
  const client = info.clientName?.trim() || "Cliente";
  const service = info.serviceName?.trim() || "Atendimento";
  const when =
    info.startsAt && !Number.isNaN(info.startsAt.getTime())
      ? ` · ${dateLabel(info.startsAt, info.timeZone)} às ${timeLabel(info.startsAt, info.timeZone)}`
      : "";
  return {
    title: info.paidFull
      ? `Pagamento antecipado recebido — ${amount}`
      : `Sinal recebido — ${amount}`,
    body: `${client} · ${service}${when}. Comprovante em Dinheiro.`,
    url: "/app/faturamento",
    tag: `zodyn-sinal-${info.transactionId}`,
  };
}

// ---------------------------------------------------------------------------
// base64url + validação da subscription vinda do navegador
// ---------------------------------------------------------------------------

export function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

/**
 * Allowlist de serviços de push (anti-SSRF): o endpoint vem do cliente e o
 * Worker faz POST nele com payload cifrado + JWT VAPID. Aceitar qualquer
 * https transformaria o Worker em cliente HTTP para URL arbitrária
 * (incl. serviços internos alcançáveis do edge). Só os push services
 * reais dos navegadores: FCM (Chrome/Android), Mozilla autopush
 * (Firefox), Apple (Safari) e WNS (Edge/Windows).
 */
const PUSH_ENDPOINT_HOSTS: readonly { exact?: string; suffix?: string }[] = [
  { exact: "fcm.googleapis.com" },
  { exact: "push.services.mozilla.com" },
  { suffix: ".push.services.mozilla.com" },
  { exact: "web.push.apple.com" },
  { suffix: ".push.apple.com" },
  { suffix: ".notify.windows.com" },
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  // Sem credenciais embutidas, sem porta fora da 443, sem fragmento:
  // endpoint legítimo de PushManager nunca traz nenhum dos três.
  if (url.username || url.password || url.hash) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_ENDPOINT_HOSTS.some((rule) =>
    rule.exact ? host === rule.exact : host.endsWith(rule.suffix ?? "\0"),
  );
}

/** Valida formato da subscription (endpoint allowlisted + chaves nos tamanhos certos). */
export function parsePushSubscription(value: unknown): PushSubscriptionInput | null {
  if (!value || typeof value !== "object") return null;
  const sub = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof sub.endpoint !== "string" || sub.endpoint.length > 2048) return null;
  if (!isAllowedPushEndpoint(sub.endpoint)) return null;
  const p256dh = sub.keys?.p256dh;
  const auth = sub.keys?.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    const p256dhBytes = base64UrlToBytes(p256dh);
    const authBytes = base64UrlToBytes(auth);
    // Ponto P-256 não comprimido = 65 bytes começando com 0x04; auth = 16 bytes.
    if (p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04) return null;
    if (authBytes.length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint: sub.endpoint, keys: { p256dh, auth } };
}

// ---------------------------------------------------------------------------
// Cifragem do payload (RFC 8291 aes128gcm) — WebCrypto, sem dependência.
// Fica aqui (puro, sem secret) para o teste de round-trip rodar no Node;
// quem envia é push.server.ts com a chave privada VAPID.
// ---------------------------------------------------------------------------

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data as BufferSource));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Cifra o payload para a subscription (aes128gcm). Exportado para teste
 * de round-trip; o envio em si é `sendPush`.
 */
export async function encryptPushPayload(
  subscription: PushSubscriptionInput,
  payload: string,
): Promise<Uint8Array> {
  const uaPublic = base64UrlToBytes(subscription.keys.p256dh);
  const authSecret = base64UrlToBytes(subscription.keys.auth);

  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256),
  );

  // RFC 8291 §3.3: IKM a partir do segredo ECDH + auth + chaves públicas.
  const encoder = new TextEncoder();
  const prk = await hmacSha256(authSecret, sharedSecret);
  const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = (await hmacSha256(prk, concatBytes(keyInfo, new Uint8Array([1])))).slice(0, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk2 = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk2,
      concatBytes(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])),
    )
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(
      prk2,
      concatBytes(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([1])),
    )
  ).slice(0, 12);

  // Delimitador final 0x02 (último registro, sem padding extra).
  const plaintext = concatBytes(encoder.encode(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      plaintext as BufferSource,
    ),
  );

  // Cabeçalho aes128gcm: salt(16) || rs(4, BE) || idlen(1) || keyid(as_public)
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concatBytes(header, ciphertext);
}
