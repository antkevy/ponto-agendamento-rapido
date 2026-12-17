import type { ReactNode } from "react";
import { CalendarClock, CreditCard } from "lucide-react";
import { formatBRL } from "@/lib/booking";
import { displayPhoneBR } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  remainingAllowance,
  subscriptionStatus,
  type SubscriptionView,
} from "@/lib/subscription-model";

const date = (value: string | null) => (value ? new Date(value).toLocaleDateString("pt-BR") : "—");
const paymentLabels: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Pago",
  overdue: "Atrasado",
  refunded: "Reembolsado",
  cancelled: "Cancelado",
};

export function SubscriptionCard({
  subscription: sub,
  customer = false,
  action,
}: {
  subscription: SubscriptionView;
  customer?: boolean;
  action?: ReactNode;
}) {
  const status = subscriptionStatus[sub.status] ?? {
    label: "Em atualização",
    tone: "bg-muted text-muted-foreground",
  };
  const now = Date.now();
  const current = sub.periods.find(
    (p) => Date.parse(p.period_start) <= now && Date.parse(p.period_end) > now,
  );
  return (
    <article className="rounded-lg border border-border bg-card p-4 sm:p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap justify-between gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="font-bold break-words">{customer ? sub.plan_name : sub.client_name}</h2>
          <p className="text-xs text-muted-foreground break-words mt-1">
            {customer
              ? sub.professional_business_name
              : `${displayPhoneBR(sub.client_phone)} · ${sub.plan_name}`}
          </p>
        </div>
        <span
          className={cn("text-xs font-semibold px-2.5 py-1 rounded-md self-start", status.tone)}
        >
          {status.label}
        </span>
      </div>
      <div className="text-xs flex items-center gap-2 text-muted-foreground">
        <CalendarClock className="h-4 w-4 shrink-0" />
        <span>
          {sub.cancel_at
            ? "Encerra em"
            : sub.status === "canceled"
              ? "Último período até"
              : "Próxima renovação"}
          : {date(sub.cancel_at ?? sub.current_period_end)} ·{" "}
          {sub.plan_periodicity === "annually" ? "Anual" : "Mensal"}
        </span>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold">Benefícios do ciclo atual</p>
        {!current ? (
          <p className="text-xs text-muted-foreground">Sem ciclo vigente.</p>
        ) : (
          <ul className="space-y-3">
            {current.benefits.map((benefit) => (
              <li key={benefit.service_id} className="text-xs space-y-1.5">
                <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
                  <span className="font-medium break-words">{benefit.name}</span>
                  <span className="text-muted-foreground">
                    {benefit.used}/{benefit.quantity} usados ·{" "}
                    {remainingAllowance(benefit.quantity, benefit.used)} restantes
                  </span>
                </div>
                <progress
                  aria-label={`Consumo de ${benefit.name}`}
                  className="subscription-progress w-full h-1.5"
                  value={Math.min(benefit.quantity, benefit.used)}
                  max={benefit.quantity}
                />
              </li>
            ))}
          </ul>
        )}
        {!sub.usage_allowed && current && (
          <p className="text-xs text-muted-foreground">
            Benefícios indisponíveis para novos agendamentos.
          </p>
        )}
      </div>
      <details className="text-xs border-t border-border">
        <summary className="cursor-pointer min-h-11 flex items-center gap-2 font-semibold">
          <CreditCard className="h-4 w-4" /> Últimos pagamentos
        </summary>
        {sub.payments.length === 0 ? (
          <p className="text-muted-foreground">Nenhum pagamento registrado.</p>
        ) : (
          <ul className="divide-y divide-border">
            {sub.payments.map((payment) => (
              <li key={payment.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span>{date(payment.created_at)}</span>
                <span>
                  {formatBRL(payment.amount_cents)} ·{" "}
                  {paymentLabels[payment.status] ?? "Em atualização"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>
      {sub.periods.length > 0 && (
        <details className="text-xs border-t border-border">
          <summary className="cursor-pointer min-h-11 flex items-center font-semibold">
            Histórico de benefícios
          </summary>
          <ul className="space-y-3">
            {sub.periods.map((period) => (
              <li key={period.id} className="space-y-1">
                <p className="font-medium">
                  {date(period.period_start)} — {date(period.period_end)}
                </p>
                {period.benefits.map((b) => (
                  <p key={b.service_id} className="text-muted-foreground break-words">
                    {b.name} · {b.used}/{b.quantity} utilizados
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {action}
    </article>
  );
}
