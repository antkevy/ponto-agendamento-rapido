import { supabase } from "@/integrations/supabase/client";

/** Cliente do admin da plataforma (Fase 1, somente leitura). */

export type AdminEstablishment = {
  id: string;
  businessName: string;
  slug: string;
  ownerName: string | null;
  /** Mascarado na lista (overview); completo só no detalhe. */
  ownerEmail: string | null;
  /** Mascarado na lista (overview); completo só no detalhe. */
  phone: string | null;
  city: string | null;
  category: string | null;
  createdAt: string;
  saasPlanName: string | null;
  saasStatus: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  failureCount: number;
  stripeStatus: string | null;
  stripeChargesEnabled: boolean;
  stripePayoutsEnabled: boolean;
  stripeAccountId: string | null;
  appointmentsMonth: number;
  lastAppointmentAt: string | null;
  active30: boolean;
};

export type AdminOverview = {
  overview: {
    totalEstablishments: number;
    newThisMonth: number;
    active30: number;
    subscriptionsByStatus: Record<string, number>;
    mrrCents: number;
    alerts: {
      stripeRestricted: number;
      webhookFailures: number;
      trialsEnding7d: number;
      pastDue: number;
    };
  };
  establishments: AdminEstablishment[];
  webhookFailures: Array<{
    id: number;
    type: string;
    status: string;
    attempts: number;
    lastError: string | null;
    createdAt: string;
  }>;
};

export type AdminDetail = {
  establishment: AdminEstablishment;
  counters: {
    services: number;
    employees: number;
    clients: number;
    appointments: number;
  };
  stripe: {
    accountId: string;
    status: string;
    chargesEnabled: boolean;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
    connectedAt: string | null;
    requirements: {
      currently_due: string[];
      past_due: string[];
      eventually_due: string[];
      disabled_reason: string | null;
    };
    lastError: string | null;
  } | null;
  webhookFailures: AdminOverview["webhookFailures"];
};

export class PlatformAdminApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function getJson<T>(path: string): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch(path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new PlatformAdminApiError(
      response.status,
      payload.error ?? "Não foi possível carregar o admin.",
    );
  }
  return payload;
}

export async function fetchIsPlatformAdmin(): Promise<boolean> {
  try {
    const data = await getJson<{ isPlatformAdmin: boolean }>("/api/platform-admin/me");
    return data.isPlatformAdmin === true;
  } catch {
    return false;
  }
}

export function fetchAdminOverview(): Promise<AdminOverview> {
  return getJson<AdminOverview>("/api/platform-admin/overview");
}

export function fetchAdminDetail(id: string): Promise<AdminDetail> {
  return getJson<AdminDetail>(`/api/platform-admin/detail?id=${encodeURIComponent(id)}`);
}

export type AdminUser = {
  id: string;
  /** Mascarado na lista de usuários. */
  email: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  emailConfirmed: boolean;
  role: string | null;
  isPlatformAdmin: boolean;
  businessName: string | null;
  businessSlug: string | null;
  link: string;
};

export type AdminSubscription = {
  id: string;
  businessName: string;
  businessSlug: string | null;
  planName: string;
  monthlyPriceCents: number | null;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  failureCount: number;
  canceledAt: string | null;
  createdAt: string;
};

export type AdminPayment = {
  id: string;
  businessName: string;
  businessSlug: string | null;
  status: string;
  amountCents: number;
  billingType: string | null;
  // Sem invoiceUrl: link hospedado da fatura Stripe é bearer token;
  // a fatura se abre pelo painel da Stripe, não pela lista.
  dueDate: string | null;
  paidAt: string | null;
  createdAt: string;
};

export type AdminPlan = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  monthlyPriceCents: number;
  annualPriceCents: number;
  trialDays: number;
  isActive: boolean;
  subscribers: number;
  createdAt: string;
};

export type AdminHealth = {
  stripeAccounts: Array<{
    businessName: string;
    businessSlug: string | null;
    accountId: string;
    status: string;
    chargesEnabled: boolean;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
    pendingRequirements: string[];
    connectedAt: string | null;
    updatedAt: string;
  }>;
  webhookFailures: Array<{
    id: number;
    provider: string;
    type: string;
    status: string;
    attempts: number;
    lastError: string | null;
    createdAt: string;
  }>;
};

export type AdminAuditEntry = {
  id: string;
  adminEmail: string | null;
  action: string;
  businessName: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type AdminPlatformAdmin = {
  email: string | null;
  createdAt: string;
  createdBy: string | null;
};

export function fetchAdminUsers(): Promise<{ users: AdminUser[] }> {
  return getJson("/api/platform-admin/users");
}

export function fetchAdminSubscriptions(): Promise<{ subscriptions: AdminSubscription[] }> {
  return getJson("/api/platform-admin/subscriptions");
}

export function fetchAdminPayments(): Promise<{
  payments: AdminPayment[];
  totals: { receivedCents: number; pendingCents: number; overdueCents: number };
}> {
  return getJson("/api/platform-admin/payments");
}

export function fetchAdminPlans(): Promise<{ plans: AdminPlan[] }> {
  return getJson("/api/platform-admin/plans");
}

export function fetchAdminHealth(): Promise<AdminHealth> {
  return getJson("/api/platform-admin/health");
}

export function fetchAdminAudit(): Promise<{ entries: AdminAuditEntry[] }> {
  return getJson("/api/platform-admin/audit");
}

export function fetchAdminAdmins(): Promise<{ admins: AdminPlatformAdmin[] }> {
  return getJson("/api/platform-admin/admins");
}
