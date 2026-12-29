import { supabase } from "@/integrations/supabase/client";
import type { SaasAccess } from "./saas-entitlement";

export type SaasPlanInfo = {
  slug: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  trialDays: number;
  features: string[];
  maxEmployees: number | null;
};

export type SaasStatus = {
  testMode: boolean;
  /** Chave de teste em produção: cobrança bloqueada pela trava de modo. */
  stripeModeLock?: boolean;
  isPlatformAdmin: boolean;
  plans: SaasPlanInfo[];
  subscription: {
    planSlug: string | null;
    planName: string | null;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    cancelAt: string | null;
    hasStripeSubscription: boolean;
  };
  access: SaasAccess;
};

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { authorization: `Bearer ${token}` } : {};
}

export async function fetchSaasStatus(): Promise<SaasStatus> {
  const response = await fetch("/api/saas/status", { headers: await authHeaders() });
  const payload = (await response.json().catch(() => ({}))) as SaasStatus & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível consultar seu plano.");
  return payload;
}

async function post<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível concluir a operação.");
  return payload;
}

export function startSaasCheckout(planSlug: string): Promise<{
  url?: string;
  changed?: boolean;
  /** Troca de plano aguardando pagamento da proration (plano antigo vale). */
  pending?: boolean;
  /** Já estava neste plano na Stripe; nada foi cobrado. */
  already?: boolean;
  status?: string;
}> {
  return post("/api/saas/checkout", { planSlug });
}

/**
 * Retorno do Checkout: pede ao servidor para confirmar na Stripe e
 * ativar o plano (webhook pode atrasar/falhar). Sem sessionId, o
 * servidor procura a assinatura do SaaS do estabelecimento.
 */
export function reconcileSaasCheckout(
  sessionId?: string | null,
): Promise<{ reconciled: boolean; status?: string; reason?: string }> {
  return post("/api/saas/reconcile-checkout", sessionId ? { sessionId } : {});
}

export function openSaasPortal(): Promise<{ url: string }> {
  return post("/api/saas/portal");
}

export async function fetchPublicPagePaused(slug: string): Promise<boolean> {
  const response = await fetch(`/api/saas/public-status?slug=${encodeURIComponent(slug)}`);
  if (!response.ok) return false;
  const payload = (await response.json().catch(() => ({}))) as { paused?: boolean };
  return payload.paused === true;
}
