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
  const title = customer ? sub.plan_name : sub.client_name;
  return (
    <article className="min-w-0 space-y-4 rounded-3xl border-2 border-accent/30 border-l-8 border-l-accent bg-card p-4 text-card-foreground shadow-[var(--shadow-card)] sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-sm font-bold text-accent-foreground"
        >
          {title.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold tracking-tight" title={title}>
            {title}
          </h2>
          <p className="mt-0.5 truncate text-[13px] font-medium text-foreground/75">
            {customer
              ? sub.professional_business_name
              : `${displayPhoneBR(sub.client_phone)} · ${sub.plan_name}`}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-[11px] font-semibold",
            status.tone,
          )}
        >
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
          {status.label}
        </span>
      </div>
      <p className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold tabular-nums text-secondary-foreground">
        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">
          {sub.cancel_at
            ? "Encerra em"
            : sub.status === "canceled"
              ? "Último período até"
              : "Próxima renovação"}
          : {date(sub.cancel_at ?? sub.current_period_end)} ·{" "}
          {sub.plan_periodicity === "annually" ? "Anual" : "Mensal"}
        </span>
      </p>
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
                  <span className="tabular-nums text-muted-foreground">
                    {benefit.used}/{benefit.quantity} usados ·{" "}
                    {remainingAllowance(benefit.quantity, benefit.used)} restantes
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Consumo de ${benefit.name}`}
                  aria-valuemin={0}
                  aria-valuemax={benefit.quantity}
                  aria-valuenow={Math.min(benefit.quantity, benefit.used)}
                  className="h-2.5 overflow-hidden rounded-full bg-foreground/15"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-500"
                    style={{
                      width: `${
                        benefit.quantity > 0
                          ? Math.min(100, (benefit.used / benefit.quantity) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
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
                <span className="tabular-nums">{date(payment.created_at)}</span>
                <span className="tabular-nums">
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
