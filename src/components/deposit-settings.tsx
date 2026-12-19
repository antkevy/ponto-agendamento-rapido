import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Wallet } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
import {
  DEPOSIT_DISABLED,
  depositAmountCents,
  parseDepositConfig,
  parsePriceBRL,
  type DepositConfig,
  type DepositType,
} from "@/lib/deposit";
import { Switch } from "@/components/ui/switch";
import { formatBRL } from "@/lib/booking";
import { cn } from "@/lib/utils";

const TYPE_OPTIONS: Array<{ value: DepositType; label: string }> = [
  { value: "percent", label: "Porcentagem" },
  { value: "fixed", label: "Valor fixo" },
  { value: "full", label: "Valor total" },
];

function parsedValue(type: DepositType, text: string): number | null {
  if (type === "full") return 0;
  if (type === "percent") {
    const n = Number(text.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0 || n > 100) return null;
    return Math.round(n);
  }
  return parsePriceBRL(text);
}

export function DepositSettings() {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [config, setConfig] = useState<DepositConfig | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [valueText, setValueText] = useState("30");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!pro?.id) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await untypedFrom<Record<string, unknown>[]>("profissionais")
        .select("deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours")
        .eq("id", pro.id)
        .limit(1);
      if (cancelled) return;
      if (error) {
        setInstalled(isMissingSchemaError(error) ? false : null);
        setConfig({ ...DEPOSIT_DISABLED });
        return;
      }
      setInstalled(true);
      const parsed = parseDepositConfig(data?.[0]);
      setConfig(parsed);
      setValueText(
        parsed.type === "percent"
          ? String(parsed.value)
          : (parsed.value / 100).toFixed(2).replace(".", ","),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [pro?.id]);

  async function save() {
    if (!pro?.id || !config) return;
    const value = parsedValue(config.type, valueText);
    if (value === null) {
      toast.error(
        config.type === "percent"
          ? "Informe uma porcentagem entre 1 e 100."
          : "Informe um valor válido, por exemplo 20,00.",
      );
      return;
    }
    setSaving(true);
    try {
      const { error } = await untypedFrom("profissionais")
        .update({
          deposit_enabled: config.enabled,
          deposit_type: config.type,
          deposit_value: value,
          deposit_cancel_hours: Math.min(720, Math.max(0, Math.round(config.cancelHours))),
        })
        .eq("id", pro.id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["deposit-config"] });
      setConfig({ ...config, value });
      toast.success("Configuração do sinal salva.");
    } catch {
      toast.error("Não foi possível salvar. O recurso pode não estar instalado no banco.");
    } finally {
      setSaving(false);
    }
  }

  if (!config) return null;
  const disabled = installed === false;
  const previewCents = depositAmountCents(
    { ...config, value: parsedValue(config.type, valueText) ?? 0 },
    10_000,
  );

  return (
    <div id="config-sinal" className="card-elevated scroll-mt-24 space-y-4 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 font-bold">
            <Wallet className="h-4 w-4 ui-icon-color" /> Sinal via Pix
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Cobre um sinal no agendamento para reduzir faltas. O cliente paga pelo Stripe (Pix)
            antes do horário ser confirmado; o valor cai na sua conta Connect.
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled}
          onCheckedChange={(checked: boolean) => setConfig({ ...config, enabled: checked })}
          aria-label="Ativar sinal via Pix"
        />
      </div>

      {installed === false && (
        <p className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
          Recurso ainda não instalado no banco. Aplique <code>docs/sql/pix_deposit.sql</code> no
          Supabase para ativar.
        </p>
      )}

      {config.enabled && !disabled && (
        <>
          <div>
            <p className="mb-1.5 text-sm font-semibold">Como calcular o sinal</p>
            <div className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:gap-1">
              {TYPE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-selected={config.type === option.value}
                  onClick={() => {
                    setConfig({ ...config, type: option.value });
                    setValueText(
                      option.value === "percent" ? "30" : option.value === "fixed" ? "20,00" : "",
                    );
                  }}
                  disabled={option.value === "full" && false}
                  className="min-h-[44px] shrink-0 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground sm:px-4 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {config.type !== "full" && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold">
                {config.type === "percent" ? "Porcentagem (%)" : "Valor fixo (R$)"}
              </span>
              <input
                value={valueText}
                onChange={(e) => setValueText(e.target.value)}
                inputMode="decimal"
                placeholder={config.type === "percent" ? "30" : "20,00"}
                className="ui-field-input"
              />
            </label>
          )}

          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">
              Cancelamento com devolução (horas antes)
            </span>
            <input
              type="number"
              min={0}
              max={720}
              value={config.cancelHours}
              onChange={(e) => setConfig({ ...config, cancelHours: Number(e.target.value) })}
              className="ui-field-input"
            />
          </label>

          <p className="text-xs text-muted-foreground">
            Exemplo: em um atendimento de {formatBRL(10_000)}, o sinal será de{" "}
            <strong className="tabular-nums text-foreground">{formatBRL(previewCents)}</strong>.
          </p>
        </>
      )}

      <button
        type="button"
        onClick={save}
        disabled={saving || disabled}
        className={cn(
          "btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-6 sm:w-auto",
          (saving || disabled) && "opacity-60",
        )}
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {saving ? "Salvando..." : "Salvar sinal"}
      </button>
    </div>
  );
}
