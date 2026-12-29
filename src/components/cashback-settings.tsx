import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Coins, Loader2 } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { assertRowsAffected, untypedFrom } from "@/lib/untyped-db";
import { cashbackBalanceCents, cashbackInstalled, parseCashbackConfig } from "@/lib/cashback";
import { formatBRL } from "@/lib/booking";
import { Switch } from "@/components/ui/switch";
import { HelpLabel } from "@/components/help-tip";
import { maskPercentInput } from "@/lib/money-input";

type ServiceRow = { id: string; name: string; cashback_percent: number | null };

function parsePercent(text: string): number | null {
  const v = Number(text.trim().replace(",", "."));
  return Number.isFinite(v) && v >= 0 && v <= 90 ? v : null;
}

/** Configurações > Pagamentos: cashback geral ou por serviço. */
export function CashbackSettings({
  hideMainToggle = false,
  embedded = false,
  forceEnabled = false,
  onSaved,
}: {
  hideMainToggle?: boolean;
  embedded?: boolean;
  forceEnabled?: boolean;
  onSaved?: () => void;
} = {}) {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [percentText, setPercentText] = useState("");
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [serviceTexts, setServiceTexts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [balances, setBalances] = useState<Array<{ phone: string; name: string; cents: number }>>(
    [],
  );

  useEffect(() => {
    if (!pro?.id) return;
    const row = pro as unknown as Record<string, unknown>;
    if (!cashbackInstalled(row)) {
      setInstalled(false);
      return;
    }
    setInstalled(true);
    const cfg = parseCashbackConfig(row);
    setEnabled(cfg.enabled);
    setPercentText(cfg.percent ? String(cfg.percent).replace(".", ",") : "");
    void untypedFrom<ServiceRow[]>("servicos")
      .select("id,name,cashback_percent")
      .eq("professional_id", pro.id)
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => {
        const rows = data ?? [];
        setServices(rows);
        setServiceTexts(
          Object.fromEntries(
            rows.map((s) => [
              s.id,
              s.cashback_percent === null ? "" : String(s.cashback_percent).replace(".", ","),
            ]),
          ),
        );
      });
    void untypedFrom<
      Array<{
        cliente_telefone: string;
        cliente_nome: string | null;
        tipo: string;
        valor_cents: number;
      }>
    >("cashback_movimentos")
      .select("cliente_telefone,cliente_nome,tipo,valor_cents")
      .eq("professional_id", pro.id)
      .limit(1000)
      .then(({ data }) => {
        const byPhone = new Map<
          string,
          { name: string; movements: Array<{ tipo: string; valor_cents: number }> }
        >();
        for (const m of data ?? []) {
          const entry = byPhone.get(m.cliente_telefone) ?? {
            name: m.cliente_nome ?? "",
            movements: [],
          };
          entry.movements.push(m);
          if (m.cliente_nome) entry.name = m.cliente_nome;
          byPhone.set(m.cliente_telefone, entry);
        }
        setBalances(
          [...byPhone.entries()]
            .map(([phone, e]) => ({
              phone,
              name: e.name,
              cents: cashbackBalanceCents(e.movements),
            }))
            .filter((b) => b.cents > 0)
            .sort((a, b) => b.cents - a.cents)
            .slice(0, 20),
        );
      });
  }, [pro]);

  async function save() {
    if (!pro?.id) return;
    const percent = percentText.trim() === "" ? 0 : parsePercent(percentText);
    if (percent === null || (forceEnabled && percent <= 0)) {
      toast.error("Informe um percentual entre 0 e 90, por exemplo 5 ou 7,5.");
      return;
    }
    for (const s of services) {
      const t = (serviceTexts[s.id] ?? "").trim();
      if (t !== "" && parsePercent(t) === null) {
        toast.error(`Percentual inválido em ${s.name} (0 a 90, ou em branco).`);
        return;
      }
    }
    setSaving(true);
    let error: unknown = null;
    try {
      assertRowsAffected(
        await untypedFrom("profissionais")
          .update({ cashback_enabled: forceEnabled || enabled, cashback_percent: percent })
          .eq("id", pro.id)
          .select("id"),
      );
      for (const s of services) {
        const t = (serviceTexts[s.id] ?? "").trim();
        assertRowsAffected(
          await untypedFrom("servicos")
            .update({ cashback_percent: t === "" ? null : parsePercent(t) })
            .eq("id", s.id)
            .select("id"),
        );
      }
    } catch (e) {
      error = e;
    }
    setSaving(false);
    if (error) toast.error("Não foi possível salvar o cashback. Tente de novo.");
    else {
      toast.success(forceEnabled ? "Cashback ativado." : "Cashback salvo.");
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["public-store-config"] });
      onSaved?.();
    }
  }

  if (!pro || installed === null) return null;
  const content = (
    <>
      {!embedded && (
        <h3 className="text-lg font-bold tracking-tight">
          <HelpLabel
            label="Cashback"
            className="text-lg font-bold tracking-tight"
            purpose="devolve parte do valor como saldo pro cliente usar no próximo agendamento ou produto."
            how="ative, escolha o percentual geral e, se quiser, um percentual diferente por serviço. Em branco usa o geral; 0 desliga naquele serviço."
          />
        </h3>
      )}
      {installed === false ? (
        <p className="text-sm text-muted-foreground">Cashback indisponível no momento.</p>
      ) : (
        <>
          {!hideMainToggle && (
            <label className="flex min-h-11 items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Coins className="h-4 w-4 ui-icon-color" /> Ativar cashback
              </span>
              <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Ativar cashback" />
            </label>
          )}
          <label className="block space-y-1">
            <span className="text-sm font-semibold">Percentual geral (%)</span>
            <input
              inputMode="decimal"
              value={percentText}
              onChange={(e) => setPercentText(maskPercentInput(e.target.value))}
              placeholder="Ex.: 5"
              className="min-h-11 w-full min-w-0 rounded-xl border bg-background px-3 text-base tabular-nums"
            />
          </label>
          {services.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">Por serviço (opcional)</p>
              {services.map((s) => (
                <label
                  key={s.id}
                  className="flex min-h-11 min-w-0 items-center justify-between gap-3"
                >
                  <span className="min-w-0 flex-1 break-words text-sm leading-snug">{s.name}</span>
                  <input
                    inputMode="decimal"
                    aria-label={`Cashback de ${s.name} em %`}
                    value={serviceTexts[s.id] ?? ""}
                    onChange={(e) =>
                      setServiceTexts({ ...serviceTexts, [s.id]: maskPercentInput(e.target.value) })
                    }
                    placeholder="geral"
                    className="min-h-11 w-[7.5rem] shrink-0 rounded-xl border bg-background px-3 text-right text-base tabular-nums sm:w-32"
                  />
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            O saldo entra quando o atendimento é concluído ou o pedido é pago, e o cliente usa como
            desconto na próxima compra. Sem saque em dinheiro.
          </p>
          {balances.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-semibold">Saldos dos clientes</p>
              {balances.map((b) => (
                <p
                  key={b.phone}
                  className="flex min-h-11 items-center justify-between gap-3 text-sm"
                >
                  <span className="min-w-0 truncate">{b.name || b.phone}</span>
                  <strong className="tabular-nums">{formatBRL(b.cents)}</strong>
                </p>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 panel-btn bg-primary px-5 font-semibold text-primary-foreground sm:w-auto disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Salvar cashback
          </button>
        </>
      )}
    </>
  );
  if (embedded) return <div className="space-y-4">{content}</div>;
  return (
    <section
      id="config-cashback"
      className="card-elevated scroll-mt-24 space-y-4 p-5 sm:p-6"
      aria-label="Cashback"
    >
      {content}
    </section>
  );
}
