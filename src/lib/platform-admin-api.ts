import { supabase } from "@/integrations/supabase/client";

/** Cliente do admin da plataforma (Fase 1, somente leitura). */

export type AdminEstablishment = {
  id: string;
  businessName: string;
  slug: string;
  ownerName: string | null;
  ownerEmail: string | null;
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
    requirements: Record<string, unknown>;
    lastError: unknown;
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
