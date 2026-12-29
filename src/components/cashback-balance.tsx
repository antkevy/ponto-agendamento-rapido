import { useEffect, useRef, useState } from "react";
import { Turnstile } from "@/components/turnstile";
import { formatBRL } from "@/lib/booking";
import { isValidPhoneBR } from "@/lib/phone";
import { publicRuntimeEnv } from "@/lib/runtime-env";

export type CashbackBalanceInfo = {
  enabled: boolean;
  percent: number;
  balanceCents: number;
};

/**
 * Saldo de cashback na página pública, logo abaixo do campo de
 * WhatsApp. Slug + telefone não provam posse do número, então o saldo
 * NÃO é consultado ao digitar (era enumeração: qualquer um lia o saldo
 * de qualquer telefone): só aparece após o cliente tocar em "Ver meu
 * saldo de cashback" e concluir um Turnstile dedicado, verificado no
 * servidor na mesma requisição (POST). Widget próprio, separado do
 * captcha do agendamento/checkout, para não consumir o token de uso
 * único da ação final nem esconder o saldo longe do campo.
 *
 * Trocar o telefone apaga o saldo revelado e exige nova ação +
 * verificação: um captcha não libera consulta a vários números.
 * A config pública (enabled/percent) vem do GET sem telefone.
 */
export function CashbackBalance({
  slug,
  phone,
  contextLabel,
  onBalance,
  useCashback,
  onUseCashbackChange,
}: {
  slug: string;
  phone: string;
  /** Ex.: "neste agendamento" / "neste pedido". */
  contextLabel: string;
  onBalance: (info: CashbackBalanceInfo | null) => void;
  useCashback: boolean;
  onUseCashbackChange: (use: boolean) => void;
}) {
  const [config, setConfig] = useState<{ enabled: boolean; percent: number } | null>(null);
  const [revealed, setRevealed] = useState<CashbackBalanceInfo | null>(null);
  const [requested, setRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remoteSiteKey, setRemoteSiteKey] = useState<string | null | undefined>(undefined);
  const onBalanceRef = useRef(onBalance);
  onBalanceRef.current = onBalance;
  const onUseRef = useRef(onUseCashbackChange);
  onUseRef.current = onUseCashbackChange;
  // Token de uso único: cada valor só dispara um POST (o widget chama
  // onToken(null) ao montar/expirar e com o token ao resolver).
  const spentTokenRef = useRef<string | null>(null);
  const phoneRef = useRef(phone);
  phoneRef.current = phone;

  const siteKey =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
    publicRuntimeEnv().TURNSTILE_SITE_KEY ||
    remoteSiteKey;
  const phoneValid = isValidPhoneBR(phone);

  useEffect(() => {
    let active = true;
    fetch(`/api/cashback/balance?slug=${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: CashbackBalanceInfo | null) => {
        if (!active || !d) return;
        setConfig({ enabled: d.enabled === true, percent: d.percent ?? 0 });
      })
      .catch(() => {});
    fetch("/api/site-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { turnstileSiteKey?: string | null } | null) => {
        if (active) setRemoteSiteKey(data?.turnstileSiteKey ?? null);
      })
      .catch(() => {
        if (active) setRemoteSiteKey(null);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  // Telefone (ou slug) mudou: saldo anterior não vale para o novo
  // número e o opt-in sai até revelar de novo.
  useEffect(() => {
    setRevealed(null);
    setRequested(false);
    setError(null);
    onUseRef.current(false);
  }, [phone, slug]);

  useEffect(() => {
    if (!config?.enabled) {
      onBalanceRef.current(null);
      return;
    }
    onBalanceRef.current(revealed ?? { enabled: true, percent: config.percent, balanceCents: 0 });
  }, [config, revealed]);

  async function reveal(captchaToken: string | null) {
    const forPhone = phone;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/cashback/balance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, phone, captchaToken: captchaToken ?? undefined }),
      });
      const data = (await res.json().catch(() => null)) as
        (CashbackBalanceInfo & { error?: string }) | null;
      // Telefone trocou durante a consulta: resposta é do número antigo.
      if (phoneRef.current !== forPhone) return;
      if (!res.ok || !data) {
        throw new Error(data?.error || "Não foi possível consultar seu cashback agora.");
      }
      setRevealed({
        enabled: data.enabled === true,
        percent: data.percent ?? 0,
        balanceCents: data.balanceCents ?? 0,
      });
      setRequested(false);
    } catch (e) {
      if (phoneRef.current !== forPhone) return;
      setError((e as Error).message);
      setRequested(false);
    } finally {
      setLoading(false);
    }
  }

  // Sem site key fora de produção (dev local): o servidor aceita sem
  // token, como no booking. Em produção sem site key, fail-closed:
  // nem botão, saldo não é revelado.
  const captchaUnavailable = import.meta.env.PROD && siteKey === null;

  if (!config?.enabled) return null;

  return (
    <div className="space-y-2">
      {config.percent > 0 && (
        <p className="text-xs text-muted-foreground">
          Você ganha {config.percent}% de cashback {contextLabel}.
        </p>
      )}
      {revealed && revealed.balanceCents > 0 ? (
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border p-4 text-sm">
          <span>
            Usar meu cashback de <strong>{formatBRL(revealed.balanceCents)}</strong> {contextLabel}
          </span>
          <input
            type="checkbox"
            checked={useCashback}
            onChange={(e) => onUseCashbackChange(e.target.checked)}
            className="h-5 w-5 shrink-0"
          />
        </label>
      ) : revealed ? (
        <p className="text-xs text-muted-foreground">
          Você ainda não tem saldo de cashback neste WhatsApp.
        </p>
      ) : phoneValid && !captchaUnavailable ? (
        requested && siteKey ? (
          <div className="rounded-2xl border border-border p-3">
            <p className="mb-2 text-center text-xs font-semibold text-muted-foreground">
              Verificação de segurança para ver seu saldo
            </p>
            <Turnstile
              siteKey={siteKey}
              onToken={(token) => {
                if (!token || spentTokenRef.current === token) return;
                spentTokenRef.current = token;
                void reveal(token);
              }}
            />
            {loading && (
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Consultando seu saldo…
              </p>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={loading || siteKey === undefined}
            onClick={() => {
              setError(null);
              if (siteKey) setRequested(true);
              else void reveal(null);
            }}
            className="min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-foreground disabled:opacity-60"
          >
            {loading ? "Consultando seu saldo…" : "Ver meu saldo de cashback"}
          </button>
        )
      ) : null}
      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
