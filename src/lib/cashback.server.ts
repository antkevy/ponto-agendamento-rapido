/**
 * Cashback no Worker (service_role): saldo para a página pública e
 * validação do débito nos checkouts.
 *
 * Identificação do cliente é só o telefone (exigir o código de acesso
 * quebraria o fluxo atual: quem acumulou cashback nem sempre tem o
 * código em mãos). Compensações: rate limit por IP na rota de saldo,
 * débito sempre recalculado aqui (saldo real + teto do pedido, nunca
 * valor vindo do cliente) e débito atômico no banco via migração
 * 20261228000000_rbac_tenant_cashback_atomico.sql (lock + conferência
 * de saldo dentro da transação, inclusive pedido pago).
 *
 * Schema ausente = saldo 0 / cashback desligado, como antes.
 */
import { cashbackBalanceCents, parseCashbackConfig } from "./cashback.ts";
import { normalizeBRNumber } from "./phone.ts";

function env(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}
function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function restRaw(
  path: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown } = {},
): Promise<{ ok: boolean; data: unknown }> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const base = env("SUPABASE_URL");
  if (!key || !base) return { ok: false, data: null };
  const url = new URL(`${base.replace(/\/$/, "")}/rest/v1/${path}`);
  for (const [n, v] of Object.entries(params)) url.searchParams.set(n, v);
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }).catch(() => null);
  if (!res) return { ok: false, data: null };
  const data = (await res.json().catch(() => null)) as unknown;
  return { ok: res.ok, data };
}

async function restList<T>(table: string, params: Record<string, string>): Promise<T[]> {
  const { ok, data } = await restRaw(table, params);
  return ok && Array.isArray(data) ? (data as T[]) : [];
}

/**
 * Saldo exato via RPC cashback_saldo (SUM no banco). O caminho antigo
 * somava no máximo 1000 movimentos no Worker: cliente com histórico
 * longo tinha saldo errado (a maior ou a menor). Fallback paginado
 * só se a RPC não existir no ambiente.
 */
export async function fetchCashbackBalanceCents(input: {
  professionalId: string;
  phone: string;
}): Promise<number> {
  const phone = normalizeBRNumber(input.phone);
  if (!input.professionalId || !/^[0-9]{10,11}$/.test(phone)) return 0;
  const rpc = await restRaw(
    "rpc/cashback_saldo",
    {},
    { method: "POST", body: { p_professional: input.professionalId, p_telefone: phone } },
  );
  if (rpc.ok && typeof rpc.data === "number" && Number.isFinite(rpc.data)) {
    return Math.max(0, Math.floor(rpc.data));
  }
  let balance = 0;
  const pageSize = 1000;
  for (let page = 0; page < 20; page += 1) {
    const movements = await restList<{ tipo: string; valor_cents: number }>("cashback_movimentos", {
      select: "tipo,valor_cents",
      professional_id: `eq.${input.professionalId}`,
      cliente_telefone: `eq.${phone}`,
      order: "created_at.asc,id.asc",
      limit: String(pageSize),
      offset: String(page * pageSize),
    });
    balance += cashbackBalanceCents(movements);
    if (movements.length < pageSize) break;
  }
  return Math.max(0, balance);
}

/**
 * Saldo utilizável num checkout: 0 se o dono desligou o cashback
 * (antes, chamar a API direto debitava mesmo desligado) ou se o
 * schema não existe. Quem chama aplica o teto do pedido.
 */
export async function fetchUsableCashbackBalanceCents(input: {
  professionalId: string;
  phone: string;
}): Promise<number> {
  const pros = await restList<Record<string, unknown>>("profissionais", {
    select: "cashback_enabled,cashback_percent",
    id: `eq.${input.professionalId}`,
    limit: "1",
  });
  if (!parseCashbackConfig(pros[0]).enabled) return 0;
  return fetchCashbackBalanceCents(input);
}

/** GET /api/cashback/balance?slug=&phone= */
export async function handleCashbackBalance(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const url = new URL(request.url);
  const slug = (url.searchParams.get("slug") ?? "").trim().slice(0, 120);
  const phone = normalizeBRNumber(url.searchParams.get("phone") ?? "");
  if (!slug || !/^[0-9]{10,11}$/.test(phone)) {
    return json({ enabled: false, percent: 0, balanceCents: 0 });
  }
  const pros = await restList<Record<string, unknown>>("profissionais", {
    select: "id,cashback_enabled,cashback_percent",
    slug: `eq.${slug}`,
    limit: "1",
  });
  const pro = pros[0];
  if (!pro || typeof pro.id !== "string")
    return json({ enabled: false, percent: 0, balanceCents: 0 });
  const config = parseCashbackConfig(pro);
  if (!config.enabled) return json({ enabled: false, percent: 0, balanceCents: 0 });
  return json({
    enabled: true,
    percent: config.percent,
    balanceCents: await fetchCashbackBalanceCents({ professionalId: pro.id, phone }),
  });
}
