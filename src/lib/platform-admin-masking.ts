/**
 * Mascaramento e sanitização dos payloads do admin da plataforma
 * (auditoria 2026-12-22, item 10 / C-03).
 *
 * Listas entregam e-mail/telefone mascarados; o detalhe de um
 * estabelecimento (clique explícito, leitura auditada) revela.
 * Funções puras, sem dependência de servidor, para teste unitário.
 */

/** "joao.silva@exemplo.com" -> "j***a@exemplo.com". Inválido -> "***". */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return "***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.length <= 2 ? `${local[0]}***` : `${local[0]}***${local[local.length - 1]}`;
  return `${visible}@${domain}`;
}

/**
 * Telefone mascarado mantendo DDD e os 2 últimos dígitos:
 * "+55 (85) 99988-7766" -> "(85) *****-**66". Sem dígitos suficientes -> "***".
 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return "***";
  const last2 = digits.slice(-2);
  // DDD: 2 dígitos após o código do país (55) quando presente.
  const national = digits.length >= 12 && digits.startsWith("55") ? digits.slice(2) : digits;
  const ddd = national.length >= 10 ? national.slice(0, 2) : null;
  return ddd ? `(${ddd}) *****-**${last2}` : `*****-**${last2}`;
}

const URL_RE = /https?:\/\/[^\s"'<>]+/gi;
const EMAIL_RE = /[^\s"'<>@]+@[^\s"'<>@]+\.[^\s"'<>@]+/g;

/**
 * Erro livre (webhook/Stripe) truncado e sem URL/e-mail crus:
 * URL de fatura hospedada funciona como bearer token, não pode vazar
 * nem dentro de mensagem de erro.
 */
export function sanitizeErrorText(value: unknown, maxLength = 300): string | null {
  if (value === null || value === undefined || value === "") return null;
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else if (value instanceof Error) {
    text = value.message;
  } else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  text = text
    .replace(URL_RE, "[url removida]")
    .replace(EMAIL_RE, (match) => maskEmail(match) ?? "***")
    .trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

const SENSITIVE_KEY_RE =
  /(token|secret|password|senha|api[_-]?key|authorization|invoice_url|hosted_invoice|receipt_url|url$|_url$)/i;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 3) return "[truncado]";
  if (typeof value === "string") return sanitizeErrorText(value, 200) ?? "";
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? "[removido]" : sanitizeValue(item, depth + 1);
    }
    return out;
  }
  return String(value).slice(0, 200);
}

/**
 * `details` da auditoria: JSON arbitrário vira objeto limitado —
 * chaves sensíveis removidas, strings truncadas/sem URL, profundidade
 * e quantidade de itens com teto.
 */
export function sanitizeAuditDetails(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return sanitizeValue(value, 0) as Record<string, unknown>;
}

export type SanitizedRequirements = {
  currently_due: string[];
  past_due: string[];
  eventually_due: string[];
  disabled_reason: string | null;
};

function requirementList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .slice(0, 20)
    .map((item) => item.slice(0, 120));
}

/**
 * `requirements` cru da conta Stripe Connect pode crescer e trazer
 * campos internos; o admin só precisa das listas de pendências e do
 * motivo de desativação, com teto.
 */
export function sanitizeRequirements(value: unknown): SanitizedRequirements {
  const req =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    currently_due: requirementList(req.currently_due),
    past_due: requirementList(req.past_due),
    eventually_due: requirementList(req.eventually_due),
    disabled_reason: sanitizeErrorText(req.disabled_reason, 200),
  };
}

/** IP do cliente atrás do Cloudflare, sem confiar em cadeia longa de proxies. */
export function clientIpFromHeaders(headers: Headers): string | null {
  const cf = headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf.slice(0, 64);
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ? forwarded.slice(0, 64) : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return !!value && UUID_RE.test(value);
}
