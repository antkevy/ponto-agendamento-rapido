import { supabase } from "@/integrations/supabase/client";

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { authorization: `Bearer ${token}` } : {};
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

export type StripeConnectStatus = {
  connected: boolean;
  status?: string;
  chargesEnabled?: boolean;
  applicationFeeAmount?: number;
};

export async function getStripeConnectStatus(): Promise<StripeConnectStatus> {
  const response = await fetch("/api/stripe/connect/status", { headers: await authHeaders() });
  const payload = (await response.json().catch(() => ({}))) as StripeConnectStatus & {
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível consultar o Stripe.");
  return payload;
}

export function startStripeOnboarding(body: {
  entity_type?: "individual" | "company";
  contact_email?: string;
}): Promise<{ url: string; accountId: string }> {
  return post("/api/stripe/connect/start", body);
}

export function updateStripeFee(body: { amount_cents: number }): Promise<{ ok: true }> {
  return post("/api/stripe/connect/fee", body);
}

export function publishStripePlans(body: { plan_ids?: string[] } = {}): Promise<{
  ok: true;
  pricesCreated: number;
  portalConfigurationId: string;
}> {
  return post("/api/stripe/plans/publish", body);
}

export function startPlanCheckout(body: {
  plan_id: string;
  name: string;
  phone: string;
  email?: string;
}): Promise<{ url: string; sessionId: string }> {
  return post("/api/stripe/checkout", body);
}

export function openCustomerPortal(body: {
  subscription_id: string;
  code: string;
  /** Contato do cliente (telefone ou e-mail), validado junto com o código. */
  contact: string;
}): Promise<{ url: string }> {
  return post("/api/stripe/portal", body);
}

/**
 * Agenda a troca de plano para a próxima renovação. O Stripe é atualizado
 * antes do banco local; o novo snapshot de benefícios é aplicado no novo ciclo.
 */
export function requestPlanChange(body: {
  subscription_id: string;
  plan_id: string;
  code: string;
  contact: string;
}): Promise<{
  scheduled: boolean;
  plan_name?: string;
  effective_at?: string | null;
  already?: boolean;
}> {
  return post("/api/stripe/plan-change", body);
}

export type CheckoutStatus = {
  status: string;
  paymentStatus: string;
  usageAllowed: boolean;
  currentPeriodEnd: string | null;
};

/**
 * Consulta o estado real no Stripe após o retorno do Checkout. A presença do
 * parâmetro checkout=success na URL nunca é tratada como prova de pagamento.
 */
export async function getCheckoutStatus(sessionId: string, slug: string): Promise<CheckoutStatus> {
  const params = new URLSearchParams({ session_id: sessionId, slug });
  const response = await fetch(`/api/stripe/checkout-status?${params.toString()}`);
  const payload = (await response.json().catch(() => ({}))) as CheckoutStatus & {
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível confirmar a assinatura.");
  return payload;
}

export type SubscriptionBenefit = {
  subscriptionId: string;
  planId: string;
  planName: string;
  serviceId: string;
  serviceName: string;
  quantity: number;
  used: number;
  remaining: number;
  currentPeriodEnd: string | null;
  status: string;
};

/** Benefícios emitidos pelo servidor após validar contato + código de acesso. */
export function getSubscriptionBenefits(body: {
  slug: string;
  contact: string;
  code: string;
}): Promise<{ benefits: SubscriptionBenefit[] }> {
  return post("/api/subscriptions/benefits", body);
}

export function bookWithSubscription(body: {
  slug: string;
  contact: string;
  code: string;
  subscription_id: string;
  service_id: string;
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  client_name: string;
  client_phone: string;
  client_email?: string | null;
  notes?: string | null;
  captchaToken?: string | null;
}): Promise<{ id: string; accessCode: string }> {
  return post("/api/subscriptions/book", body);
}
