import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BellRing, Loader2 } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useSaasStatus } from "@/hooks/use-saas-status";
import { assertRowsAffected, untypedFrom } from "@/lib/untyped-db";
import { pushGate } from "@/lib/push";
import { Switch } from "@/components/ui/switch";
import { HelpLabel } from "@/components/help-tip";

/**
 * Configurações > Mensagens: lembrete automático por notificação.
 * Recurso do Profissional (período grátis libera como demonstração);
 * Essencial vê upsell curto. Schema ausente não quebra a tela.
 */
export function PushReminderSettings({ hideToggle = false }: { hideToggle?: boolean } = {}) {
  const { data: pro } = useMyProfessional();
  const { data: saas } = useSaasStatus();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const loadedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pro?.id || loadedForRef.current === pro.id) return;
    loadedForRef.current = pro.id;
    const row = pro as unknown as Record<string, unknown>;
    if (!("push_reminders_enabled" in row)) {
      setInstalled(false);
      setEnabled(true);
      return;
    }
    setInstalled(true);
    setEnabled(row.push_reminders_enabled !== false);
  }, [pro]);

  if (!pro || !saas || enabled === null) {
    return (
      <div
        className="card-elevated space-y-4 p-5 sm:p-6"
        role="status"
        aria-label="Carregando lembretes"
      >
        <p className="inline-flex items-center gap-2 font-bold">
          <BellRing className="h-4 w-4 ui-icon-color" /> Lembretes por notificação
        </p>
        <div className="skeleton h-16 !rounded-[18px]" />
      </div>
    );
  }

  const gate = pushGate({
    planSlug: saas.subscription.planSlug,
    subscription: {
      status: saas.subscription.status,
      trial_ends_at: saas.subscription.trialEndsAt,
      current_period_end: saas.subscription.currentPeriodEnd,
      cancel_at: saas.subscription.cancelAt,
    },
    ownerEnabled: true,
  });

  if (!gate.allowed && gate.reason === "essencial") {
    return (
      <div className="card-elevated space-y-3 p-5 sm:p-6">
        <p className="inline-flex items-center gap-2 font-bold">
          <BellRing className="h-4 w-4 ui-icon-color" /> Lembretes por notificação
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          No plano Profissional, seu cliente recebe a confirmação e um lembrete 1h antes do horário,
          direto no celular — menos faltas, sem você precisar mandar mensagem.
        </p>
        <a
          href="/app/configuracoes?tab=plano"
          className="btn-pill-outline inline-flex min-h-[48px] items-center justify-center px-5"
        >
          Conhecer o Profissional
        </a>
      </div>
    );
  }

  async function toggle(next: boolean) {
    if (!pro?.id || installed === false) return;
    setSaving(true);
    const previous = enabled;
    setEnabled(next);
    try {
      assertRowsAffected(
        await untypedFrom("profissionais")
          .update({ push_reminders_enabled: next })
          .eq("id", pro.id)
          .select("id"),
      );
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      toast.success(next ? "Lembretes ativados." : "Lembretes desativados.");
    } catch {
      setEnabled(previous);
      toast.error("Não foi possível salvar. Tente de novo em instantes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card-elevated space-y-3 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 font-bold">
            <BellRing className="h-4 w-4 ui-icon-color" />
            <HelpLabel
              label="Lembretes por notificação"
              className="font-bold"
              purpose="o cliente que ativar recebe a confirmação do agendamento e um lembrete 1h antes, direto no celular."
              how="deixe ligado para oferecer na página pública após o agendamento; desligue para parar de oferecer e de enviar."
            />
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {gate.reason === "trial"
              ? "Incluído no seu período grátis para você testar. Depois, é recurso do plano Profissional."
              : "Seu cliente ativa após agendar e recebe confirmação + lembrete 1h antes."}
            {installed === false ? " Recurso sendo ativado — em instantes já funciona." : ""}
          </p>
        </div>
        {!hideToggle && (
          <span className="inline-flex shrink-0 items-center gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            <Switch
              checked={enabled}
              disabled={saving || installed === false}
              onCheckedChange={toggle}
              aria-label="Lembretes por notificação"
            />
          </span>
        )}
      </div>
    </div>
  );
}
