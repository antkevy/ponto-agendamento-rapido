import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Wallet } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { assertRowsAffected, isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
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
import { HelpLabel } from "@/components/help-tip";
import { formatPriceOnBlur, maskPriceInput } from "@/lib/money-input";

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

export function DepositSettings({ hidePrepayToggle = false }: { hidePrepayToggle?: boolean } = {}) {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [config, setConfig] = useState<DepositConfig | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [valueText, setValueText] = useState("30");
  const [saving, setSaving] = useState(false);
  const loadedForRef = useRef<string | null>(null);
  const loadedSignatureRef = useRef<string | null>(null);
  const configRef = useRef<DepositConfig | null>(null);
  configRef.current = config;

  useEffect(() => {
    if (!pro?.id) return;
    const row0 = pro as unknown as Record<string, unknown>;
    const parsed0 = parseDepositConfig(row0);
    const signature = JSON.stringify([
      parsed0.enabled,
      parsed0.type,
      parsed0.value,
      parsed0.cancelHours,
      parsed0.prepayEnabled,
    ]);
    if (loadedForRef.current === pro.id && loadedSignatureRef.current === signature) return;
    // Mudança externa (interruptor simples de Pagamentos): recarrega só
    // se não há edição local pendente, para não apagar o que foi digitado.
    if (
      loadedForRef.current === pro.id &&
      configRef.current &&
      JSON.stringify([
        configRef.current.enabled,
        configRef.current.type,
        configRef.current.value,
        configRef.current.cancelHours,
        configRef.current.prepayEnabled,
      ]) !== loadedSignatureRef.current
    ) {
      return;
    }
    loadedForRef.current = pro.id;
    loadedSignatureRef.current = signature;
    let cancelled = false;
    void (async () => {
      // pro vem do RPC get_my_professional (linha completa). Ler as
      // colunas deposit_* direto falhava para authenticated (grant só
      // para anon) e a tela abria como desligado.
      const row = pro as unknown as Record<string, unknown>;
      if (cancelled) return;
      if (!("deposit_enabled" in row)) {
        setInstalled(false);
        setConfig({ ...DEPOSIT_DISABLED });
        return;
      }
      setInstalled(true);
      const parsed = parseDepositConfig(row);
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
  }, [pro]);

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
      const base = {
        deposit_enabled: config.enabled,
        deposit_type: config.type,
        deposit_value: value,
        deposit_cancel_hours: Math.min(720, Math.max(0, Math.round(config.cancelHours))),
      };
      const first = await untypedFrom("profissionais")
        .update({ ...base, prepay_enabled: config.prepayEnabled })
        .eq("id", pro.id)
        .select("id");
      if (first.error && isMissingSchemaError(first.error)) {
        // Coluna nova ainda não instalada: salva o sinal sem o pagamento antecipado.
        assertRowsAffected(
          await untypedFrom("profissionais").update(base).eq("id", pro.id).select("id"),
        );
        if (config.prepayEnabled) {
          toast.error("Pagamento antecipado indisponível no momento. Sinal salvo.");
        }
      } else {
        assertRowsAffected(first);
      }
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["public-store-config"] });
      setConfig({ ...config, value });
      toast.success("Configuração do sinal salva.");
    } catch {
      toast.error("Não foi possível salvar o sinal. Tente de novo em instantes.");
    } finally {
      setSaving(false);
    }
  }

  if (!config)
    return (
      <div
        className="card-elevated space-y-4 p-5 sm:p-6"
        role="status"
        aria-label="Carregando sinal via Pix"
      >
        <p className="inline-flex items-center gap-2 font-bold">
          <Wallet className="h-4 w-4 ui-icon-color" /> Sinal via Pix
        </p>
        <div className="skeleton h-16 !rounded-[18px]" />
      </div>
    );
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
            <Wallet className="h-4 w-4 ui-icon-color" />
            <HelpLabel
              label="Sinal via Pix"
              className="font-bold"
              purpose="cobra parte do valor no agendamento para reduzir faltas; o horário só confirma depois do pagamento."
              how="ligue a chave, escolha como calcular, informe o valor e toque em Salvar sinal. Precisa da conta Stripe conectada."
            />
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            O cliente paga o sinal no Pix ao agendar e o horário só confirma depois do pagamento. O
            valor cai direto na sua conta Stripe.
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled}
          className="disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
          onCheckedChange={(checked: boolean) => setConfig({ ...config, enabled: checked })}
          aria-label="Ativar sinal via Pix"
        />
      </div>

      {installed === false && (
        <p className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
          Sinal via Pix indisponível no momento. Tente de novo mais tarde.
        </p>
      )}

      {config.enabled && !disabled && (
        <>
          <div>
            <p className="mb-1.5">
              <HelpLabel
                label="Como calcular o sinal"
                className="text-sm font-semibold"
                purpose="define quanto do preço do atendimento o cliente paga adiantado."
                how="Porcentagem cobra uma parte do preço, Valor fixo cobra sempre o mesmo valor e Valor total cobra o atendimento inteiro."
              />
            </p>
            <div className="grid w-full max-w-full grid-cols-3 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:flex sm:w-fit sm:gap-1">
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
                  className="min-h-[44px] min-w-0 shrink-0 whitespace-nowrap panel-btn px-1.5 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:px-4 sm:text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {config.type !== "full" && (
            <label className="block">
              <span className="mb-1.5 block">
                <HelpLabel
                  label={config.type === "percent" ? "Porcentagem (%)" : "Valor fixo (R$)"}
                  className="text-sm font-semibold"
                  purpose={
                    config.type === "percent"
                      ? "parte do preço do atendimento cobrada como sinal."
                      : "valor igual de sinal para qualquer atendimento."
                  }
                  how={
                    config.type === "percent"
                      ? "digite um número de 1 a 100, ex.: 30 cobra 30% do preço."
                      : "digite o valor em reais, ex.: 20,00 cobra R$ 20,00 de sinal."
                  }
                />
              </span>
              <input
                value={valueText}
                onChange={(e) =>
                  setValueText(
                    config.type === "percent"
                      ? e.target.value.replace(/\D/g, "").slice(0, 3)
                      : maskPriceInput(e.target.value),
                  )
                }
                onBlur={(e) => {
                  if (config.type !== "percent") setValueText(formatPriceOnBlur(e.target.value));
                }}
                inputMode="decimal"
                placeholder={config.type === "percent" ? "30" : "20,00"}
                className="ui-field-input w-full min-w-0 tabular-nums"
              />
            </label>
          )}

          <label className="block">
            <span className="mb-1.5 block">
              <HelpLabel
                label="Cancelamento com devolução (horas antes)"
                className="text-sm font-semibold"
                purpose="prazo mínimo para o cliente cancelar e receber o sinal de volta."
                how="digite as horas de antecedência, ex.: 24 devolve o sinal se cancelar até 1 dia antes. Use 0 para devolver até a hora do atendimento."
              />
            </span>
            <input
              type="number"
              min={0}
              max={720}
              value={config.cancelHours}
              onChange={(e) => setConfig({ ...config, cancelHours: Number(e.target.value) })}
              className="ui-field-input w-full min-w-0 tabular-nums"
            />
          </label>

          <p className="text-xs text-muted-foreground">
            Exemplo: em um atendimento de {formatBRL(10_000)}, o sinal será de{" "}
            <strong className="tabular-nums text-foreground">{formatBRL(previewCents)}</strong>.
          </p>
        </>
      )}

      {!hidePrepayToggle && (
        <div className="flex items-start justify-between gap-3 border-t border-border pt-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Pagamento antecipado do total</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              O cliente pode optar por pagar o valor total do serviço ao agendar (Pix ou cartão), em
              vez de pagar no local. Precisa da conta Stripe conectada.
            </p>
          </div>
          <Switch
            checked={config.prepayEnabled}
            disabled={disabled}
            onCheckedChange={(checked: boolean) => setConfig({ ...config, prepayEnabled: checked })}
            aria-label="Aceitar pagamento antecipado do total"
          />
        </div>
      )}

      <button
        type="button"
        onClick={save}
        disabled={saving || disabled}
        className={cn(
          "btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 panel-btn px-6 sm:w-auto",
          (saving || disabled) && "cursor-not-allowed opacity-40 saturate-50",
        )}
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {saving ? "Salvando..." : "Salvar"}
      </button>
    </div>
  );
}
