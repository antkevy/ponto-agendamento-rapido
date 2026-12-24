/** Saldo de cashback no Worker (service_role). Schema ausente = saldo 0. */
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
async function restList<T>(table: string, params: Record<string, string>): Promise<T[]> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const base = env("SUPABASE_URL");
  if (!key || !base) return [];
  const url = new URL(`${base.replace(/\/$/, "")}/rest/v1/${table}`);
  for (const [n, v] of Object.entries(params)) url.searchParams.set(n, v);
  const headers: Record<string, string> = { apikey: key };
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) return [];
  const rows = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(rows) ? (rows as T[]) : [];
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
  const movements = await restList<{ tipo: string; valor_cents: number }>("cashback_movimentos", {
    select: "tipo,valor_cents",
    professional_id: `eq.${pro.id}`,
    cliente_telefone: `eq.${phone}`,
    limit: "1000",
  });
  return json({
    enabled: true,
    percent: config.percent,
    balanceCents: Math.max(0, cashbackBalanceCents(movements)),
  });
}
