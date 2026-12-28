/**
 * Regras de acesso do plano da Zodyn (SaaS), puras e testáveis.
 *
 * Decisão do Antony (2026-12-21, revisada 2026-12-25): Essencial
 * R$ 27,90 e Profissional R$ 59,90, ambos com funcionários ilimitados,
 * 14 dias grátis. Único recurso exclusivo do Profissional hoje é o
 * lembrete automático (push) pro cliente; o restante é igual nos dois.
 * atraso com 7 dias de carência e depois painel em leitura + página
 * pública pausada até regularizar.
 */

export const SAAS_PLANS = [
  {
    slug: "essencial",
    name: "Essencial",
    description: "Agendamento online, página pública e equipe ilimitada para o seu negócio.",
    monthlyPriceCents: 2790,
    // null = plano anual NÃO oferecido. Nunca 0: um checkout anual
    // futuro lendo 0 cobraria R$ 0 por um ano (latente removido).
    annualPriceCents: null as number | null,
    trialDays: 14,
    maxEmployees: null as number | null,
    features: [
      "Funcionários ilimitados",
      "Agendamento online 24h",
      "Página pública do seu negócio",
      "Serviços, horários e bloqueios",
      "Planos e produtos para vender",
      "Faturamento e relatórios",
    ],
  },
  {
    slug: "profissional",
    name: "Profissional",
    description: "Tudo do Essencial, com lembrete automático pro cliente.",
    monthlyPriceCents: 5990,
    annualPriceCents: null as number | null,
    trialDays: 14,
    maxEmployees: null as number | null,
    features: [
      "Tudo do plano Essencial",
      "Confirmação automática no celular do cliente",
      "Lembrete automático antes do horário",
    ],
  },
] as const;

export type SaasPlanSlug = (typeof SAAS_PLANS)[number]["slug"];

export const SAAS_GRACE_DAYS = 7;

/**
 * Tolerância para assinatura `active` com o período já vencido: cobre
 * webhook de renovação atrasado/perdido por poucos dias sem pausar quem
 * pagou. Passou disso sem renovação confirmada, bloqueia (fail-closed) —
 * antes, `active` liberava para sempre, mesmo vencido há 30 dias.
 * A reconciliação com a Stripe no status (saas-billing.server.ts) tenta
 * atualizar o período antes de este limite bloquear alguém.
 */
export const SAAS_ACTIVE_PERIOD_TOLERANCE_DAYS = 3;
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
      message: "Escolha um plano da Zodyn para continuar usando o painel.",
    };
  }
  switch (sub.status) {
    case "trialing": {
      const left = daysUntil(sub.trial_ends_at, t);
      // Fail-closed: trial sem data (ou data inválida) não libera sem
      // prazo — antes era acesso grátis permanente se a gravação viesse
      // sem trial_ends_at.
      if (left === null || left <= 0) {
        return {
          allowed: false,
          publicPageActive: false,
          state: "trial_vencido",
          daysLeft: 0,
          message:
            left === null
              ? "Não foi possível confirmar o prazo do seu período grátis. Assine um plano para voltar a editar o painel e reativar sua página pública."
              : "Seu período grátis terminou. Assine um plano para voltar a editar o painel e reativar sua página pública.",
        };
      }
      return {
        allowed: true,
        publicPageActive: true,
        state: "trial",
        daysLeft: left,
        message: `Período grátis: faltam ${left} ${left === 1 ? "dia" : "dias"}. Assine para não pausar sua página.`,
      };
    }
    case "active": {
      const periodEndMs = sub.current_period_end ? new Date(sub.current_period_end).getTime() : NaN;
      const left = daysUntil(sub.current_period_end, t);
      // Fail-closed: sem fim de período válido, ou vencido além da
      // tolerância curta p/ webhook atrasado, não libera. Webhook de
      // cancelamento perdido não vira acesso grátis permanente.
      const overdueMs = Number.isNaN(periodEndMs) ? null : t - periodEndMs;
      if (overdueMs === null || overdueMs > SAAS_ACTIVE_PERIOD_TOLERANCE_DAYS * DAY_MS) {
        return {
          allowed: false,
          publicPageActive: false,
          state: "atraso_bloqueado",
          daysLeft: 0,
          message:
            "Não foi possível confirmar a renovação da sua assinatura. Regularize o pagamento para voltar a editar o painel e reativar sua página pública.",
        };
      }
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
      // Primeira data válida entre início do atraso e fim do período.
      const sinceMs = [sub.past_due_since, sub.current_period_end]
        .map((iso) => (iso ? new Date(iso).getTime() : NaN))
        .find((ms) => !Number.isNaN(ms));
      // Clamp: past_due_since no futuro (relógio/gravação errada) não
      // estica a carência além dos 7 dias decididos.
      const elapsedDays =
        sinceMs === undefined
          ? SAAS_GRACE_DAYS + 1
          : Math.max(0, Math.floor((t - sinceMs) / DAY_MS));
      const left = Math.min(SAAS_GRACE_DAYS, SAAS_GRACE_DAYS - elapsedDays);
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
        message: "Assinatura encerrada. Assine novamente para reativar a Zodyn.",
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
  return plan ? plan.maxEmployees : null;
}

export function canAddEmployee(
  slug: string | null | undefined,
  currentCount: number,
): { ok: boolean; message: string } {
  const max = maxEmployeesForPlan(slug);
  if (max === null || currentCount < max) return { ok: true, message: "" };
  return {
    ok: false,
    message: "Limite de funcionários do plano atingido.",
  };
}
