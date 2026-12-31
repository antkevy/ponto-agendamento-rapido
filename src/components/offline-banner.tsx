import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";

/**
 * Banner honesto de conexão: avisa quando o aparelho fica sem internet
 * (em vez de silêncio até o erro genérico da mutation) e, ao voltar,
 * refaz as consultas ativas. Sem contagem regressiva: não há retry
 * agendado por trás, então nenhum prazo é prometido.
 */
export function OfflineBanner() {
  const queryClient = useQueryClient();
  const [offline, setOffline] = useState(
    () => typeof navigator !== "undefined" && !navigator.onLine,
  );

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => {
      setOffline(false);
      // Voltou a conexão: dados em tela podem estar velhos; refetch das
      // consultas ativas (as inativas refazem ao montar, pelo staleTime).
      void queryClient.invalidateQueries({ refetchType: "active" });
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, [queryClient]);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-[var(--shadow-card)]"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="leading-snug">
        Sem conexão. Mostrando o que já carregou — atualizamos sozinhos quando a internet voltar.
      </p>
    </div>
  );
}
