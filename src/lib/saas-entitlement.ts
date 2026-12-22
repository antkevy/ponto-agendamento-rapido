/**
 * Regras de acesso do plano do Agendaí (SaaS), puras e testáveis.
 *
 * Decisão do Antony (2026-12-21): Essencial R$ 29,90 (1 profissional),
 * Profissional R$ 59,90 (equipe ilimitada), 14 dias grátis sem cartão,
 * atraso com 7 dias de carência e depois painel em leitura + página
 * pública pausada até regularizar.
 */

export const SAAS_PLANS = [
  {
    slug: "essencial",
    name: "Essencial",
    description: "Para quem atende sozinho: agendamento online e página pública.",
    monthlyPriceCents: 2990,
    annualPriceCents: 0,
    trialDays: 14,
    maxEmployees: 1,
    features: ["1 profissional", "Agendamento online", "Página pública"],
  },
  {
    slug: "profissional",
    name: "Profissional",
    description: "Para equipes: funcionários ilimitados, planos, produtos e faturamento.",
    monthlyPriceCents: 5990,
    annualPriceCents: 0,
    trialDays: 14,
    maxEmployees: null as number | null,
    features: ["Equipe ilimitada", "Planos e produtos", "Faturamento completo"],
  },
] as const;

export type SaasPlanSlug = (typeof SAAS_PLANS)[number]["slug"];

export const SAAS_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SaasSubscriptionLike = {
  status: string;
  trial_ends_at?: string | null;
  current_period_end?: string | null;
  /** Quando o atraso começou (primeira falha). Sem isso, usa o fim do período. */
  past_due_since?: string | null;
  cancel_at?: string | null;
} | null;

export type SaasAccess = {
  /** Pode usar o painel normalmente (criar/editar). */
  allowed: boolean;
  /** Página pública aceita agendamentos. */
  publicPageActive: boolean;
  state:
    | "sem_assinatura"
    | "trial"
    | "trial_vencido"
    | "ativo"
    | "atraso_carencia"
    | "atraso_bloqueado"
    | "cancelado"
    | "pendente";
  /** Dias restantes de trial/carência/período, quando aplicável. */
  daysLeft: number | null;
  message: string;
};

function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - now) / DAY_MS);
}

export function saasAccess(sub: SaasSubscriptionLike, now: Date = new Date()): SaasAccess {
  const t = now.getTime();
  if (!sub) {
    return {
      allowed: false,
      publicPageActive: false,
      state: "sem_assinatura",
      daysLeft: null,
      message: "Escolha um plano do Agendaí para continuar usando o painel.",
    };
  }
  switch (sub.status) {
    case "trialing": {
      const left = daysUntil(sub.trial_ends_at, t);
      if (left !== null && left <= 0) {
        return {
          allowed: false,
          publicPageActive: false,
          state: "trial_vencido",
          daysLeft: 0,
          message:
            "Seu período grátis terminou. Assine um plano para voltar a editar o painel e reativar sua página pública.",
        };
      }
      return {
        allowed: true,
        publicPageActive: true,
        state: "trial",
        daysLeft: left,
        message:
          left === null
            ? "Você está no período grátis do Agendaí."
            : `Período grátis: faltam ${left} ${left === 1 ? "dia" : "dias"}. Assine para não pausar sua página.`,
      };
    }
    case "active": {
      const left = daysUntil(sub.current_period_end, t);
      return {
        allowed: true,
        publicPageActive: true,
        state: "ativo",
        daysLeft: left,
        message: sub.cancel_at
          ? "Assinatura ativa até o fim do período pago (cancelamento agendado)."
          : "Assinatura ativa.",
      };
    }
    case "past_due": {
      const since = sub.past_due_since ?? sub.current_period_end;
      const sinceMs = since ? new Date(since).getTime() : NaN;
      const elapsedDays = Number.isNaN(sinceMs)
        ? SAAS_GRACE_DAYS + 1
        : Math.floor((t - sinceMs) / DAY_MS);
      const left = SAAS_GRACE_DAYS - elapsedDays;
      if (left > 0) {
        return {
          allowed: true,
          publicPageActive: true,
          state: "atraso_carencia",
          daysLeft: left,
          message: `Pagamento em atraso. Você tem ${left} ${left === 1 ? "dia" : "dias"} de carência para regularizar antes da pausa.`,
        };
      }
      return {
        allowed: false,
        publicPageActive: false,
        state: "atraso_bloqueado",
        daysLeft: 0,
        message:
          "Pagamento em atraso além da carência. Regularize para voltar a editar o painel e reativar sua página pública.",
      };
    }
    case "canceled":
    case "expired": {
      // Cancelado mas ainda dentro do período pago: acesso até o fim.
      const left = daysUntil(sub.current_period_end, t);
      if (left !== null && left > 0) {
        return {
          allowed: true,
          publicPageActive: true,
          state: "ativo",
          daysLeft: left,
          message: "Assinatura cancelada, ativa até o fim do período pago.",
        };
      }
      return {
        allowed: false,
        publicPageActive: false,
        state: "cancelado",
        daysLeft: 0,
        message: "Assinatura encerrada. Assine novamente para reativar o Agendaí.",
      };
    }
    default:
      return {
        allowed: false,
        publicPageActive: false,
        state: "pendente",
        daysLeft: null,
        message: "Assinatura pendente de confirmação de pagamento.",
      };
  }
}

/** Limite de funcionários do plano; null = ilimitado. */
export function maxEmployeesForPlan(slug: string | null | undefined): number | null {
  const plan = SAAS_PLANS.find((p) => p.slug === slug);
  return plan ? plan.maxEmployees : 1;
}

export function canAddEmployee(
  slug: string | null | undefined,
  currentCount: number,
): { ok: boolean; message: string } {
  const max = maxEmployeesForPlan(slug);
  if (max === null || currentCount < max) return { ok: true, message: "" };
  return {
    ok: false,
    message:
      "O plano Essencial inclui 1 profissional. Faça upgrade para o Profissional para adicionar mais pessoas à equipe.",
  };
}
