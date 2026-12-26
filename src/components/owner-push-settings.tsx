import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellOff, BellRing, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { base64UrlToBytes } from "@/lib/push";

type PushConfig = { enabled: boolean; vapidPublicKey: string };

async function fetchPushConfig(slug: string): Promise<PushConfig> {
  const response = await fetch(`/api/push/config?slug=${encodeURIComponent(slug)}`);
  if (!response.ok) return { enabled: false, vapidPublicKey: "" };
  return (await response.json()) as PushConfig;
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { authorization: `Bearer ${token}` } : {};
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

type OwnerPushState = "checking" | "off" | "on" | "denied" | "unsupported" | "loading";

/**
 * Aviso no aparelho do dono quando sinal/total antecipado confirma.
 * Mesmo gate do lembrete do cliente (Profissional ou período grátis,
 * interruptor em Configurações > Mensagens): fora dele, o texto diz a
 * verdade e o comprovante + badge em Dinheiro continuam valendo.
 */
export function OwnerPushSettings({ slug }: { slug: string }) {
  const { data: config } = useQuery({
    queryKey: ["push-config", slug],
    queryFn: () => fetchPushConfig(slug),
    enabled: !!slug,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const [state, setState] = useState<OwnerPushState>("checking");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        if (!cancelled) setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        if (!cancelled) setState("denied");
        return;
      }
      try {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        if (!cancelled) {
          setState(subscription && Notification.permission === "granted" ? "on" : "off");
        }
      } catch {
        if (!cancelled) setState("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!config || state === "checking") return null;

  if (!config.enabled) {
    return (
      <p className="mt-3 flex items-start gap-1.5 text-sm leading-relaxed text-muted-foreground">
        <BellOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Aviso por notificação no seu aparelho não está ativo para a sua loja (plano Profissional ou
        período grátis, com notificações ligadas em Configurações &gt; Mensagens). O comprovante de
        cada sinal pago fica aqui e o menu Dinheiro ganha um aviso quando entrar um novo.
      </p>
    );
  }

  if (state === "unsupported" || (isIos() && !isStandalone())) {
    return (
      <p className="mt-3 flex items-start gap-1.5 text-sm leading-relaxed text-muted-foreground">
        <Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {isIos()
          ? "No iPhone, o aviso de sinal pago funciona com o painel instalado na tela inicial: toque em Compartilhar e depois em “Adicionar à Tela de Início”. Depois, abra por lá para ativar."
          : "Este navegador não suporta notificações. O comprovante de cada sinal pago fica aqui e o menu Dinheiro ganha um aviso quando entrar um novo."}
      </p>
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
      const response = await fetch("/api/push/owner-subscribe", {
        method: "POST",
        headers: { "content-type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível ativar.");
      setState("on");
      toast.success("Aviso de sinal pago ativado neste aparelho!");
    } catch (error) {
      setState("off");
      toast.error(
        error instanceof Error ? error.message : "Não foi possível ativar as notificações.",
      );
    }
  }

  async function deactivate() {
    setState("loading");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const response = await fetch("/api/push/owner-subscribe", {
          method: "DELETE",
          headers: { "content-type": "application/json", ...(await authHeaders()) },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Não foi possível desativar.");
        await subscription.unsubscribe().catch(() => undefined);
      }
      setState("off");
      toast.success("Aviso de sinal pago desativado neste aparelho.");
    } catch (error) {
      setState("on");
      toast.error(
        error instanceof Error ? error.message : "Não foi possível desativar as notificações.",
      );
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <p className="flex min-w-0 flex-1 items-start gap-1.5 text-sm leading-relaxed text-muted-foreground">
        {state === "on" ? (
          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-medal" aria-hidden />
        ) : (
          <Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        )}
        {state === "on"
          ? "Aviso ativo neste aparelho: sinal ou total antecipado pago toca na hora."
          : state === "denied"
            ? "As notificações estão bloqueadas para este site no seu navegador. Libere nas configurações do navegador e tente de novo."
            : "Ative para receber um aviso neste aparelho na hora em que um sinal ou total antecipado for pago."}
      </p>
      {state !== "denied" && (
        <button
          type="button"
          onClick={state === "on" ? deactivate : activate}
          disabled={state === "loading"}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-full border border-medal/60 px-4 text-sm font-semibold text-medal transition-colors duration-150 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {state === "loading" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {state === "on" ? "Desativar neste aparelho" : "Ativar neste aparelho"}
        </button>
      )}
    </div>
  );
}
