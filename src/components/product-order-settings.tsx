import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bike, Layers, Loader2, QrCode, ShoppingBag } from "lucide-react";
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
import { discountConfigInstalled, trimPercent } from "@/lib/discounts";
import { formatBRL } from "@/lib/booking";
import { cn } from "@/lib/utils";
import { HelpLabel } from "@/components/help-tip";
import { formatPriceOnBlur, maskPercentInput, maskPriceInput } from "@/lib/money-input";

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

export function ProductOrderSettings({
  hideMainToggle = false,
}: { hideMainToggle?: boolean } = {}) {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [config, setConfig] = useState<ProductSaleConfig | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [feeText, setFeeText] = useState("0,00");
  const [freeAboveText, setFreeAboveText] = useState("");
  const [discountsInstalled, setDiscountsInstalled] = useState<boolean | null>(null);
  const [pixPercentText, setPixPercentText] = useState("");
  const [qtyMinText, setQtyMinText] = useState("");
  const [qtyValueText, setQtyValueText] = useState("");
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
      setDiscountsInstalled(discountConfigInstalled(row));
      const parsed = parseProductSaleConfig(row);
      setConfig(parsed);
      setFeeText(centsToText(parsed.deliveryFeeCents));
      setFreeAboveText(centsToText(parsed.deliveryFreeAboveCents));
      setPixPercentText(
        parsed.discounts.pixPercent ? trimPercent(parsed.discounts.pixPercent) : "",
      );
      setQtyMinText(parsed.discounts.qtyMinQuantity ? String(parsed.discounts.qtyMinQuantity) : "");
      setQtyValueText(
        parsed.discounts.qtyValue
          ? parsed.discounts.qtyType === "percent"
            ? trimPercent(parsed.discounts.qtyValue)
            : centsToText(parsed.discounts.qtyValue)
          : "",
      );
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
    // Descontos: percentual aceita casas decimais (ex.: 7,5); valor
    // fixo da quantidade é em reais. Só grava se a migração existir.
    const discounts = config.discounts;
    const parsePercent = (text: string): number | null => {
      const clean = text.trim().replace(",", ".");
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
      const value = Number(clean);
      return value > 0 && value <= 90 ? value : null;
    };
    let pixPercent = discounts.pixPercent;
    if (discounts.pixEnabled) {
      const parsed = parsePercent(pixPercentText);
      if (parsed === null) {
        toast.error("Informe o desconto Pix em %, por exemplo 10 ou 7,5 (até 90%).");
        return;
      }
      pixPercent = parsed;
    }
    let qtyMin = discounts.qtyMinQuantity;
    let qtyValue = discounts.qtyValue;
    if (discounts.qtyEnabled) {
      if (!/^\d{1,3}$/.test(qtyMinText.trim()) || Number(qtyMinText) < 2) {
        toast.error("Informe a quantidade mínima de unidades (2 ou mais).");
        return;
      }
      qtyMin = Number(qtyMinText);
      if (discounts.qtyType === "percent") {
        const parsed = parsePercent(qtyValueText);
        if (parsed === null) {
          toast.error("Informe o desconto por quantidade em %, por exemplo 10 (até 90%).");
          return;
        }
        qtyValue = parsed;
      } else {
        const parsed = parsePriceBRL(qtyValueText);
        if (parsed === null || parsed <= 0) {
          toast.error("Informe o desconto por quantidade em reais, por exemplo 15,00.");
          return;
        }
        qtyValue = parsed;
      }
    }
    setSaving(true);
    try {
      const { data: updatedRows, error } = await untypedFrom("profissionais")
        .update({
          product_sales_enabled: config.enabled,
          delivery_enabled: config.enabled && config.deliveryEnabled,
          delivery_fee_cents: fee,
          delivery_free_above_cents: freeAbove,
          delivery_eta_text: config.deliveryEtaText.trim().slice(0, 120),
          delivery_area_text: config.deliveryAreaText.trim().slice(0, 200),
          ...(discountsInstalled
            ? {
                pix_discount_enabled: config.enabled && discounts.pixEnabled,
                pix_discount_percent: pixPercent,
                qty_discount_enabled: config.enabled && discounts.qtyEnabled,
                qty_discount_min_quantity: qtyMin,
                qty_discount_type: discounts.qtyType,
                qty_discount_value: qtyValue,
              }
            : {}),
        })
        .eq("id", pro.id)
        .select("id");
      if (error) throw error;
      if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
        throw new Error("save_not_applied");
      }
      // RETURNING + relê pelo RPC e confirma que a chave gravou:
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
        discounts: {
          ...discounts,
          pixPercent,
          qtyMinQuantity: qtyMin,
          qtyValue,
        },
      });
      toast.success("Venda de produtos salva.");
    } catch {
      toast.error("Não foi possível salvar. Tente de novo em instantes.");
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
        {!hideMainToggle && (
          <Switch
            checked={config.enabled}
            disabled={disabled}
            className="disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
            onCheckedChange={(checked: boolean) => setConfig({ ...config, enabled: checked })}
            aria-label="Ativar venda de produtos na página pública"
          />
        )}
      </div>

      {installed === false && (
        <p className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
          Venda de produtos indisponível no momento. Tente de novo mais tarde.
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
                    onChange={(e) => setFeeText(maskPriceInput(e.target.value))}
                    onBlur={(e) => setFeeText(formatPriceOnBlur(e.target.value))}
                    inputMode="decimal"
                    placeholder="8,00"
                    className="ui-field-input w-full min-w-0 tabular-nums"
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
                    onChange={(e) => setFreeAboveText(maskPriceInput(e.target.value))}
                    onBlur={(e) => setFreeAboveText(formatPriceOnBlur(e.target.value))}
                    inputMode="decimal"
                    placeholder="80,00"
                    className="ui-field-input w-full min-w-0 tabular-nums"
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
                  className="ui-field-input w-full min-w-0 tabular-nums"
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
                  className="ui-field-input w-full min-w-0 tabular-nums"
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
          <div className="space-y-3">
            <p className="text-sm font-semibold">Descontos</p>
            {discountsInstalled === false ? (
              <p className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
                Descontos indisponíveis no momento. Tente de novo mais tarde.
              </p>
            ) : (
              <>
                <div className="rounded-2xl border border-border p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="inline-flex items-center gap-2 text-sm font-semibold">
                        <QrCode className="h-4 w-4 ui-icon-color" />
                        <HelpLabel
                          label="Desconto no Pix"
                          className="text-sm font-semibold"
                          purpose="quem escolhe pagar no Pix ganha o desconto; nos outros métodos paga o preço cheio."
                          how="ligue a chave e informe o percentual. No carrinho o cliente escolhe Pix com desconto ou outros métodos, e a tela de pagamento abre só com o método escolhido."
                        />
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Vale sobre o valor dos produtos já com os outros descontos. A taxa de
                        entrega não entra no desconto.
                      </p>
                    </div>
                    <Switch
                      checked={config.discounts.pixEnabled}
                      onCheckedChange={(checked: boolean) =>
                        setConfig({
                          ...config,
                          discounts: {
                            ...config.discounts,
                            pixEnabled: checked,
                          },
                        })
                      }
                      aria-label="Ativar desconto no Pix"
                    />
                  </div>
                  {config.discounts.pixEnabled && (
                    <label className="mt-3 block w-full sm:max-w-[220px]">
                      <span className="mb-1.5 block text-sm font-semibold">Desconto (%)</span>
                      <input
                        value={pixPercentText}
                        onChange={(e) => setPixPercentText(maskPercentInput(e.target.value))}
                        inputMode="decimal"
                        placeholder="10"
                        className="ui-field-input w-full min-w-0 tabular-nums"
                      />
                    </label>
                  )}
                </div>

                <div className="rounded-2xl border border-border p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="inline-flex items-center gap-2 text-sm font-semibold">
                        <Layers className="h-4 w-4 ui-icon-color" />
                        <HelpLabel
                          label="Desconto por quantidade"
                          className="text-sm font-semibold"
                          purpose="quem leva a quantidade mínima de unidades ganha desconto no carrinho."
                          how="ligue a chave, informe a quantidade mínima e o desconto em % ou valor fixo. O carrinho avisa quantas unidades faltam."
                        />
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Conta a soma das unidades do carrinho. É o primeiro desconto aplicado, antes
                        do cupom e do Pix.
                      </p>
                    </div>
                    <Switch
                      checked={config.discounts.qtyEnabled}
                      onCheckedChange={(checked: boolean) =>
                        setConfig({
                          ...config,
                          discounts: {
                            ...config.discounts,
                            qtyEnabled: checked,
                          },
                        })
                      }
                      aria-label="Ativar desconto por quantidade"
                    />
                  </div>
                  {config.discounts.qtyEnabled && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <label className="block">
                        <span className="mb-1.5 block text-sm font-semibold">
                          A partir de (unidades)
                        </span>
                        <input
                          value={qtyMinText}
                          onChange={(e) => setQtyMinText(e.target.value)}
                          inputMode="numeric"
                          placeholder="3"
                          className="ui-field-input w-full min-w-0 tabular-nums"
                        />
                      </label>
                      <div>
                        <span className="mb-1.5 block text-sm font-semibold">Tipo</span>
                        <div className="grid grid-cols-2 gap-1 rounded-full border border-border p-1">
                          {(
                            [
                              { id: "percent", label: "%" },
                              { id: "fixed", label: "R$" },
                            ] as const
                          ).map((option) => (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={config.discounts.qtyType === option.id}
                              onClick={() => {
                                setConfig({
                                  ...config,
                                  discounts: {
                                    ...config.discounts,
                                    qtyType: option.id,
                                  },
                                });
                                setQtyValueText("");
                              }}
                              className={cn(
                                "min-h-[40px] rounded-full text-sm font-semibold",
                                config.discounts.qtyType === option.id
                                  ? "bg-foreground text-background"
                                  : "text-muted-foreground",
                              )}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="block">
                        <span className="mb-1.5 block text-sm font-semibold">
                          {config.discounts.qtyType === "percent"
                            ? "Desconto (%)"
                            : "Desconto (R$)"}
                        </span>
                        <input
                          value={qtyValueText}
                          onChange={(e) =>
                            setQtyValueText(
                              config.discounts.qtyType === "percent"
                                ? maskPercentInput(e.target.value)
                                : maskPriceInput(e.target.value),
                            )
                          }
                          inputMode="decimal"
                          placeholder={config.discounts.qtyType === "percent" ? "10" : "15,00"}
                          className="ui-field-input w-full min-w-0 tabular-nums"
                        />
                      </label>
                    </div>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Ordem dos descontos: quantidade, depois cupom, depois Pix — sempre sobre o que
                  restou, sem descontar a entrega. Cupons você cria em Cupons, no menu.
                </p>
              </>
            )}
          </div>
        </>
      )}

      <button
        type="button"
        onClick={save}
        disabled={saving || disabled}
        className={cn(
          "btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-6 sm:w-auto",
          (saving || disabled) && "cursor-not-allowed opacity-40 saturate-50",
        )}
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {saving ? "Salvando..." : "Salvar venda de produtos"}
      </button>
    </div>
  );
}
