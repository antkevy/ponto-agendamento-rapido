import { z } from "zod";

export const planDraftSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000).nullable(),
  price_cents: z.number().int().positive().max(999999999),
  periodicity: z.enum(["monthly", "annually"]),
  is_active: z.boolean(),
  services: z
    .array(
      z.object({
        servico_id: z.string().uuid(),
        quantidade: z.number().int().min(1).max(10000),
      }),
    )
    .min(1)
    .max(100)
    .refine(
      (items) => new Set(items.map((item) => item.servico_id)).size === items.length,
      "Selecione cada serviço apenas uma vez.",
    ),
});
export type PlanBenefitDraft = z.infer<typeof planDraftSchema>["services"];
export type SubscriptionView = {
  id: string;
  client_name: string;
  client_phone: string;
  professional_business_name: string;
  plan_name: string;
  plan_periodicity: string;
  status: string;
  usage_allowed: boolean;
  current_period_end: string | null;
  cancel_at: string | null;
  periods: {
    id: string;
    period_start: string;
    period_end: string;
    benefits: {
      service_id: string;
      name: string;
      quantity: number;
      used: number;
      remaining: number;
    }[];
  }[];
  payments: { id: string; amount_cents: number; status: string; created_at: string }[];
};
export type SubscriptionDashboard = {
  items: SubscriptionView[];
  total: number;
  active: number;
  overdue: number;
  received_cents: number;
};

export const subscriptionStatus: Record<string, { label: string; tone: string }> = {
  active: { label: "Ativa", tone: "bg-success/15 text-success" },
  trialing: { label: "Período de teste", tone: "bg-primary/10 text-primary" },
  past_due: { label: "Pagamento pendente", tone: "bg-warning/15 text-foreground" },
  unpaid: { label: "Não paga", tone: "bg-destructive/10 text-destructive" },
  canceled: { label: "Cancelada", tone: "bg-muted text-muted-foreground" },
  incomplete: { label: "Aguardando pagamento", tone: "bg-muted text-muted-foreground" },
  incomplete_expired: { label: "Expirada", tone: "bg-muted text-muted-foreground" },
};

/** Reports consumption from the contracted cycle, never the edited plan. */
export function remainingAllowance(quantity: number, used: number): number {
  return Math.max(0, quantity - used);
}

/**
 * O código de um cliente novo só pode ser revelado após uma compra confirmada.
 * Clientes existentes nunca recebem o código apenas por informarem um telefone.
 */
export function canRevealNewClientAccessCode(input: {
  newClient: boolean;
  paymentStatus: string;
  usageAllowed: boolean;
}): boolean {
  return (
    input.newClient &&
    input.usageAllowed &&
    (input.paymentStatus === "paid" || input.paymentStatus === "no_payment_required")
  );
}
