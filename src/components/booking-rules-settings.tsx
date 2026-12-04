import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { untypedFrom } from "@/lib/untyped-db";
import { formatBRL } from "@/lib/booking";

type ProfessionalRules = {
  cancellation_window_hours: number;
  late_cancel_policy: "consume" | "release";
  no_show_policy: "consume" | "release";
  payment_grace_days: number;
};

type PlanGrace = {
  id: string;
  name: string;
  price_cents: number;
  grace_usage_days: number | null;
};

const DEFAULT_RULES: ProfessionalRules = {
  cancellation_window_hours: 24,
  late_cancel_policy: "consume",
  no_show_policy: "consume",
  payment_grace_days: 3,
};

/**
 * Configurações de cancelamento, no-show e tolerâncias (§14).
 * As colunas novas ainda não estão nos tipos gerados: acesso via untypedFrom
 * (RLS do dono continua valendo). Mudanças NÃO afetam contratos existentes:
 * cada assinatura guarda o snapshot contratado.
 */
export function BookingRulesSettings() {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [form, setForm] = useState<ProfessionalRules>(DEFAULT_RULES);

  const { data: rules } = useQuery({
    queryKey: ["booking-rules", pro?.id],
    enabled: !!pro?.id,
    queryFn: async () => {
      const { data, error } = await untypedFrom<ProfessionalRules[]>("profissionais")
        .select("cancellation_window_hours,late_cancel_policy,no_show_policy,payment_grace_days")
        .eq("id", pro!.id)
        .limit(1);
      if (error) throw error;
      return (data ?? [])[0] ?? null;
    },
  });

  useEffect(() => {
    if (rules) setForm({ ...DEFAULT_RULES, ...rules });
  }, [rules]);

  const save = useMutation({
    mutationFn: async (values: ProfessionalRules) => {
      const { error } = await untypedFrom("profissionais")
        .update({
          cancellation_window_hours: Math.max(0, Math.round(values.cancellation_window_hours)),
          late_cancel_policy: values.late_cancel_policy,
          no_show_policy: values.no_show_policy,
          payment_grace_days: Math.max(0, Math.round(values.payment_grace_days)),
        })
        .eq("id", pro!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Regras salvas!");
      qc.invalidateQueries({ queryKey: ["booking-rules"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const { data: plans } = useQuery({
    queryKey: ["plan-grace", pro?.id],
    enabled: !!pro?.id,
    queryFn: async () => {
      const { data, error } = await untypedFrom<PlanGrace[]>("planos")
        .select("id,name,price_cents,grace_usage_days")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("price_cents", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const saveGrace = useMutation({
    mutationFn: async ({ planId, days }: { planId: string; days: number }) => {
      const { error } = await untypedFrom("planos")
        .update({ grace_usage_days: Math.max(0, Math.round(days)) })
        .eq("id", planId)
        .eq("professional_id", pro!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Tolerância do plano salva!");
      qc.invalidateQueries({ queryKey: ["plan-grace"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-6">
      <section className="card-elevated p-4 space-y-4">
        <div>
          <h3 className="font-semibold">Cancelamento e não comparecimento</h3>
          <p className="text-xs text-muted-foreground">
            Valem para novos cancelamentos. Contratos já feitos mantêm os valores congelados no
            snapshot deles.
          </p>
        </div>
        <label className="block text-sm">
          Prazo mínimo de cancelamento (horas)
          <input
            type="number"
            min={0}
            max={720}
            value={form.cancellation_window_hours}
            onChange={(e) =>
              setForm((f) => ({ ...f, cancellation_window_hours: Number(e.target.value) }))
            }
            className="mt-1 block w-full min-h-[44px] rounded-xl border border-border bg-background px-3"
          />
        </label>
        <label className="block text-sm">
          Cancelamento tardio
          <select
            value={form.late_cancel_policy}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                late_cancel_policy: e.target.value as ProfessionalRules["late_cancel_policy"],
              }))
            }
            className="mt-1 block w-full min-h-[44px] rounded-xl border border-border bg-background px-3"
          >
            <option value="consume">Consumir o crédito</option>
            <option value="release">Devolver o crédito</option>
          </select>
        </label>
        <label className="block text-sm">
          Não comparecimento (no-show)
          <select
            value={form.no_show_policy}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                no_show_policy: e.target.value as ProfessionalRules["no_show_policy"],
              }))
            }
            className="mt-1 block w-full min-h-[44px] rounded-xl border border-border bg-background px-3"
          >
            <option value="consume">Consumir o crédito</option>
            <option value="release">Devolver o crédito</option>
          </select>
        </label>
        <label className="block text-sm">
          Tolerância para pagamento recusado (dias)
          <input
            type="number"
            min={0}
            max={30}
            value={form.payment_grace_days}
            onChange={(e) => setForm((f) => ({ ...f, payment_grace_days: Number(e.target.value) }))}
            className="mt-1 block w-full min-h-[44px] rounded-xl border border-border bg-background px-3"
          />
        </label>
        <button
          type="button"
          onClick={() => save.mutate(form)}
          disabled={save.isPending || !pro}
          className="btn-pill-primary min-h-[44px] disabled:opacity-60"
        >
          {save.isPending ? "Salvando…" : "Salvar regras"}
        </button>
      </section>

      <section className="card-elevated p-4 space-y-3">
        <div>
          <h3 className="font-semibold">Tolerância de utilização por plano</h3>
          <p className="text-xs text-muted-foreground">
            Dias extras após o fim do ciclo em que o benefício ainda pode ser usado. O valor é
            congelado em cada contratação.
          </p>
        </div>
        {(plans ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum plano ativo.</p>
        ) : (
          (plans ?? []).map((plan) => (
            <GraceRow
              key={plan.id}
              plan={plan}
              onSave={(days) => saveGrace.mutate({ planId: plan.id, days })}
            />
          ))
        )}
      </section>
    </div>
  );
}

function GraceRow({ plan, onSave }: { plan: PlanGrace; onSave: (days: number) => void }) {
  const [days, setDays] = useState(plan.grace_usage_days ?? 0);
  useEffect(() => setDays(plan.grace_usage_days ?? 0), [plan.grace_usage_days]);
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate text-sm">
        {plan.name} · <span className="text-muted-foreground">{formatBRL(plan.price_cents)}</span>
      </span>
      <input
        type="number"
        min={0}
        max={60}
        aria-label={`Tolerância de uso do plano ${plan.name}`}
        value={days}
        onChange={(e) => setDays(Number(e.target.value))}
        className="w-20 min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
      />
      <button
        type="button"
        onClick={() => onSave(days)}
        className="btn-pill-outline min-h-[44px] px-4 text-sm"
      >
        Salvar
      </button>
    </div>
  );
}
