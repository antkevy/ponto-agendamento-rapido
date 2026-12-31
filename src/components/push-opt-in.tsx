import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellRing, Loader2 } from "lucide-react";
import { base64UrlToBytes } from "@/lib/push";

type PushConfig = { enabled: boolean; vapidPublicKey: string };

export async function fetchPushConfig(slug: string): Promise<PushConfig> {
  const response = await fetch(`/api/push/config?slug=${encodeURIComponent(slug)}`);
  // !ok lança (não vira "desligado"): com retry, um erro transitório do
  // servidor não esconde o opt-in para sempre nesta tela.
  if (!response.ok) throw new Error(`push config ${response.status}`);
  return (await response.json()) as PushConfig;
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/**
 * Oferta de notificações após agendar (página pública). Só aparece se o
 * servidor liberar (plano Profissional ou período grátis, dono não
 * desligou, push configurado). Permissão só é pedida no clique.
 */
export function PushOptIn({
  slug,
  agendamentoId,
  accessCode,
}: {
  slug: string;
  agendamentoId: string;
  accessCode: string | null;
}) {
  const { data: config } = useQuery({
    queryKey: ["push-config", slug],
    queryFn: () => fetchPushConfig(slug),
    staleTime: 5 * 60 * 1000,
    retry: 2,
  });
  const [state, setState] = useState<"idle" | "loading" | "done" | "denied">("idle");
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    setSupported(
      "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    );
    if ("Notification" in window && Notification.permission === "denied") setState("denied");
  }, []);

  if (!config?.enabled || supported === null) return null;

  // iOS: Web Push só funciona com o site instalado na tela inicial
  // (iOS 16.4+). Fora disso, texto honesto em vez de botão que falha.
  if ((isIos() && !isStandalone()) || !supported) {
    return (
      <div className="ui-card mx-auto mt-4 max-w-sm rounded-[1.75rem] p-5 text-left">
        <p className="flex items-start gap-1.5 font-bold text-foreground">
          <Bell className="mt-1 h-4 w-4 shrink-0 ui-icon-color" /> Confirmação e lembrete 1h antes
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {isIos()
            ? "No iPhone, as notificações funcionam com esta página instalada na tela inicial: toque em Compartilhar e depois em “Adicionar à Tela de Início”. Depois, abra por lá para ativar."
            : "Este navegador não suporta notificações. Guarde seu código de confirmação para consultar o agendamento."}
        </p>
      </div>
    );
  }

  async function activate() {
    if (!config) return;
    setState("loading");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState("denied");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(config.vapidPublicKey) as BufferSource,
      });
      const response = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug,
          agendamento_id: agendamentoId,
          access_code: accessCode,
          subscription: subscription.toJSON(),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível ativar.");
      setState("done");
      toast.success("Notificações ativadas!");
    } catch (error) {
      setState("idle");
      toast.error(
        error instanceof Error ? error.message : "Não foi possível ativar as notificações.",
      );
    }
  }

  return (
    <div className="ui-card mx-auto mt-4 max-w-sm rounded-[1.75rem] p-5 text-left">
      <p className="flex items-start gap-1.5 font-bold text-foreground">
        {state === "done" ? (
          <BellRing className="mt-1 h-4 w-4 shrink-0 ui-icon-color" />
        ) : (
          <Bell className="mt-1 h-4 w-4 shrink-0 ui-icon-color" />
        )}{" "}
        Receber confirmação e lembrete 1h antes
      </p>
      {state === "done" ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Pronto! Você recebe a confirmação agora e um lembrete 1h antes do horário, direto neste
          aparelho.
        </p>
      ) : state === "denied" ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          As notificações estão bloqueadas para este site no seu navegador. Para ativar, libere nas
          configurações do navegador e tente de novo.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Ative para receber a confirmação agora e um lembrete 1h antes do horário. Sem cadastro e
            sem custo.
          </p>
          <button
            type="button"
            onClick={activate}
            disabled={state === "loading"}
            className="btn-gradient mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full disabled:opacity-60"
          >
            {state === "loading" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
            {state === "loading" ? "Ativando notificações…" : "Ativar notificações"}
          </button>
        </>
      )}
    </div>
  );
}
