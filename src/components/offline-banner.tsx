import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";
import {
  OFFLINE_CONFIRM_DELAY_MS,
  OFFLINE_RECHECK_MS,
  probeNetwork,
  shouldShowOfflineBanner,
} from "@/lib/offline-probe";

/**
 * Banner honesto de conexão: avisa quando o aparelho fica sem internet
 * (em vez de silêncio até o erro genérico da mutation) e, ao voltar,
 * refaz as consultas ativas. Sem contagem regressiva: não há retry
 * agendado por trás, então nenhum prazo é prometido.
 *
 * `navigator.onLine`/evento `offline` são só suspeita (mentem em
 * WebView/Android e troca de rede, e o `online` pode nunca vir): o
 * banner só aparece após debounce + sondagem same-origin falhando, e
 * some por recheck periódico/foco mesmo sem evento `online`.
 */
export function OfflineBanner() {
  const queryClient = useQueryClient();
  const [offline, setOffline] = useState(false);
  const offlineRef = useRef(false);
  const probingRef = useRef(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setOfflineBoth = useCallback((value: boolean) => {
    offlineRef.current = value;
    setOffline(value);
  }, []);

  const recover = useCallback(() => {
    if (!offlineRef.current) return;
    setOfflineBoth(false);
    // Voltou a conexão: dados em tela podem estar velhos; refetch das
    // consultas ativas (as inativas refazem ao montar, pelo staleTime).
    void queryClient.invalidateQueries({ refetchType: "active" });
  }, [queryClient, setOfflineBoth]);

  /** Sondagem real; exibe só com falha confirmada, esconde se responder. */
  const confirm = useCallback(async () => {
    if (probingRef.current) return;
    probingRef.current = true;
    try {
      const ok = await probeNetwork();
      if (ok) {
        recover();
      } else if (
        shouldShowOfflineBanner({
          suspectedOffline: true,
          probeConfirmedOffline: true,
          lastProbeOk: false,
        })
      ) {
        setOfflineBoth(true);
      }
    } finally {
      probingRef.current = false;
    }
  }, [recover, setOfflineBoth]);

  /** Suspeita de queda: espera o debounce (troca de rede se resolve) e confirma. */
  const suspect = useCallback(() => {
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = setTimeout(() => {
      confirmTimerRef.current = null;
      void confirm();
    }, OFFLINE_CONFIRM_DELAY_MS);
  }, [confirm]);

  useEffect(() => {
    // Estado inicial nunca exibe: onLine falso na abertura é só suspeita.
    if (!navigator.onLine) suspect();

    const onOffline = () => suspect();
    const onOnline = () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      void confirm();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && (offlineRef.current || !navigator.onLine)) {
        void confirm();
      }
    };
    const onFocus = () => {
      if (offlineRef.current || !navigator.onLine) void confirm();
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [confirm, suspect]);

  // Enquanto visível, recheck periódico: rede pode voltar sem evento online.
  useEffect(() => {
    if (!offline) return;
    const id = setInterval(() => void confirm(), OFFLINE_RECHECK_MS);
    return () => clearInterval(id);
  }, [offline, confirm]);

  if (!offline) return null;

  // Barra fina no topo, sem capturar toque: a versão anterior era um card
  // fixo embaixo e cobria a navegação inferior/botões de ação no mobile.
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-1.5 border-b border-border bg-card/95 px-3 pt-[env(safe-area-inset-top)] pb-1.5 text-xs text-foreground backdrop-blur animate-in slide-in-from-top duration-200"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="leading-tight">Sem conexão — atualizamos quando a internet voltar.</p>
    </div>
  );
}
