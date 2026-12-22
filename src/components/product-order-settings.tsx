import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bike, Loader2, ShoppingBag } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { untypedFrom } from "@/lib/untyped-db";
import { supabase } from "@/integrations/supabase/client";
import { parsePriceBRL } from "@/lib/deposit";
import {
  parseProductSaleConfig,
  PRODUCT_SALE_DISABLED,
  type ProductSaleConfig,
} from "@/lib/product-orders";
import { Switch } from "@/components/ui/switch";
import { formatBRL } from "@/lib/booking";
import { cn } from "@/lib/utils";
import { HelpLabel } from "@/components/help-tip";

/**
 * Linha completa do dono via RPC get_my_professional (SECURITY DEFINER).
 * Ler as colunas de venda direto de profissionais falhava para o papel
 * authenticated (grant só para anon + allowlist de colunas públicas):
 * a tela abria como "desligado" mesmo com a venda ativada.
 */
async function readMyProfessionalRow(): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.rpc("get_my_professional");
  if (error) return null;
  const rows = data as unknown as Record<string, unknown>[] | null;
  return rows?.[0] ?? null;
}

function centsToText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}

export function ProductOrderSettings() {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [config, setConfig] = useState<ProductSaleConfig | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [feeText, setFeeText] = useState("0,00");
  const [freeAboveText, setFreeAboveText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!pro?.id) return;
    let cancelled = false;
    void (async () => {
      // pro já vem do RPC (linha completa); se as colunas de venda não
      // estiverem nele, a migração ainda não foi aplicada.
      const row = (pro as unknown as Record<string, unknown>) ?? (await readMyProfessionalRow());
      if (cancelled) return;
      if (!row || !("product_sales_enabled" in row)) {
        setInstalled(false);
        setConfig({ ...PRODUCT_SALE_DISABLED });
        return;
      }
      setInstalled(true);
      const parsed = parseProductSaleConfig(row);
      setConfig(parsed);
      setFeeText(centsToText(parsed.deliveryFeeCents));
      setFreeAboveText(centsToText(parsed.deliveryFreeAboveCents));
    })();
    return () => {
      cancelled = true;
    };
  }, [pro]);

  async function save() {
    if (!pro?.id || !config) return;
    const fee = feeText.trim() === "" ? 0 : parsePriceBRL(feeText);
    if (fee === null) {
      toast.error("Informe uma taxa de entrega válida, por exemplo 8,00 (ou 0,00 para grátis).");
      return;
    }
    const freeAbove = freeAboveText.trim() === "" ? null : parsePriceBRL(freeAboveText);
    if (freeAboveText.trim() !== "" && (freeAbove === null || freeAbove <= 0)) {
      toast.error("Informe um valor válido para entrega grátis, ou deixe em branco.");
      return;
    }
    setSaving(true);
    try {
      const { error } = await untypedFrom("profissionais")
        .update({
          product_sales_enabled: config.enabled,
          delivery_enabled: config.enabled && config.deliveryEnabled,
          delivery_fee_cents: fee,
          delivery_free_above_cents: freeAbove,
          delivery_eta_text: config.deliveryEtaText.trim().slice(0, 120),
          delivery_area_text: config.deliveryAreaText.trim().slice(0, 200),
        })
        .eq("id", pro.id);
      if (error) throw error;
      // UPDATE sem RETURNING pode afetar 0 linhas em silêncio (RLS):
      // relê pelo RPC e confirma que a chave gravou de verdade.
      const savedRow = await readMyProfessionalRow();
      if (
        savedRow &&
        "product_sales_enabled" in savedRow &&
        (savedRow.product_sales_enabled === true) !== config.enabled
      ) {
        throw new Error("save_not_applied");
      }
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["public-store-config"] });
      setConfig({
        ...config,
        deliveryFeeCents: fee,
        deliveryFreeAboveCents: freeAbove,
      });
      toast.success("Venda de produtos salva.");
    } catch {
      toast.error("Não foi possível salvar. O recurso pode não estar instalado no banco.");
    } finally {
      setSaving(false);
    }
  }

  if (!config) return null;
  const disabled = installed === false;

  return (
    <div id="config-produtos" className="card-elevated scroll-mt-24 space-y-4 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 font-bold">
            <ShoppingBag className="h-4 w-4 ui-icon-color" />
            <HelpLabel
              label="Vender produtos na página pública"
              className="font-bold"
              purpose="o cliente compra seus produtos sozinho, sem precisar agendar um serviço, pagando Pix ou cartão pelo Stripe."
              how="ligue a chave, configure a entrega se quiser e toque em Salvar venda de produtos. Precisa da conta Stripe conectada. Os pedidos aparecem em Pedidos."
            />
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            O cliente compra o produto na sua página, paga pelo Stripe (Pix ou cartão) e o valor cai
            na sua conta Connect. Você acompanha em Pedidos.
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled}
          onCheckedChange={(checked: boolean) => setConfig({ ...config, enabled: checked })}
          aria-label="Ativar venda de produtos na página pública"
        />
      </div>

      {installed === false && (
        <p className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
          Recurso ainda não instalado no banco. Aplique a migração de pedidos de produto no Supabase
          para ativar.
        </p>
      )}

      {config.enabled && !disabled && (
        <>
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-border p-4">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-2 text-sm font-semibold">
                <Bike className="h-4 w-4 ui-icon-color" />
                <HelpLabel
                  label="Entrega"
                  className="text-sm font-semibold"
                  purpose="além da retirada no local, o cliente pode pedir entrega e informar o endereço."
                  how="ligue a chave e informe taxa, prazo e área atendida. A taxa entra no total do pedido."
                />
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Sem entrega, o cliente só retira no estabelecimento.
              </p>
            </div>
            <Switch
              checked={config.deliveryEnabled}
              onCheckedChange={(checked: boolean) =>
                setConfig({ ...config, deliveryEnabled: checked })
              }
              aria-label="Ativar entrega de produtos"
            />
          </div>

          {config.deliveryEnabled && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block">
                    <HelpLabel
                      label="Taxa de entrega (R$)"
                      className="text-sm font-semibold"
                      purpose="valor somado ao pedido quando o cliente escolhe entrega."
                      how="digite em reais, ex.: 8,00. Use 0,00 para entrega sempre grátis."
                    />
                  </span>
                  <input
                    value={feeText}
                    onChange={(e) => setFeeText(e.target.value)}
                    inputMode="decimal"
                    placeholder="8,00"
                    className="ui-field-input"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block">
                    <HelpLabel
                      label="Entrega grátis acima de (R$, opcional)"
                      className="text-sm font-semibold"
                      purpose="pedidos a partir deste valor não pagam a taxa de entrega."
                      how="digite em reais, ex.: 80,00. Deixe em branco para não ter essa regra."
                    />
                  </span>
                  <input
                    value={freeAboveText}
                    onChange={(e) => setFreeAboveText(e.target.value)}
                    inputMode="decimal"
                    placeholder="80,00"
                    className="ui-field-input"
                  />
                </label>
              </div>
              <label className="block">
                <span className="mb-1.5 block">
                  <HelpLabel
                    label="Prazo de entrega"
                    className="text-sm font-semibold"
                    purpose="texto mostrado ao cliente antes de pagar."
                    how="ex.: Hoje até 18h, ou 1 dia útil."
                  />
                </span>
                <input
                  value={config.deliveryEtaText}
                  onChange={(e) => setConfig({ ...config, deliveryEtaText: e.target.value })}
                  maxLength={120}
                  placeholder="Hoje até 18h"
                  className="ui-field-input"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block">
                  <HelpLabel
                    label="Área atendida"
                    className="text-sm font-semibold"
                    purpose="bairros ou região onde você entrega, mostrado ao cliente."
                    how="ex.: Centro e bairros próximos, até 5 km."
                  />
                </span>
                <input
                  value={config.deliveryAreaText}
                  onChange={(e) => setConfig({ ...config, deliveryAreaText: e.target.value })}
                  maxLength={200}
                  placeholder="Centro e bairros próximos"
                  className="ui-field-input"
                />
              </label>
              <p className="text-xs text-muted-foreground">
                Exemplo: produto de {formatBRL(5_000)} com entrega sai por{" "}
                <strong className="tabular-nums text-foreground">
                  {formatBRL(5_000 + (parsePriceBRL(feeText) ?? 0))}
                </strong>
                {freeAboveText.trim() !== "" && parsePriceBRL(freeAboveText)
                  ? `, e grátis a partir de ${formatBRL(parsePriceBRL(freeAboveText)!)} em produtos.`
                  : "."}
              </p>
            </div>
          )}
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
        {saving ? "Salvando..." : "Salvar venda de produtos"}
      </button>
    </div>
  );
}
