import { useEffect, useRef, useState } from "react";

type TurnstileAPI = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: (errorCode?: string) => void;
      theme?: "light" | "dark" | "auto";
      size?: "normal" | "compact" | "flexible";
      language?: string;
    },
  ) => string;
  remove: (widgetId?: string) => void;
  reset: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileAPI;
  }
}

/**
 * Widget do Cloudflare Turnstile. Renderização explícita, sem SDK npm.
 *
 * O tamanho normal é fixo em 300px e estoura o card de login no
 * celular (largura útil ~280px em telas de 360px), com o iframe
 * cortado/sobreposto pelo overflow do layout. Por isso o tamanho é
 * escolhido pela largura real do container: compacto (150px) quando
 * não cabem 300px, flexível nos demais casos.
 *
 * Erro do widget (ex.: 110200, hostname não autorizado na widget do
 * Cloudflare após troca de domínio) não some em silêncio: mostra a
 * causa e um botão para tentar de novo sem recarregar a página.
 */
export function Turnstile({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | undefined;
    const host = hostRef.current;
    const callbackName = `__zodynTurnstile_${Math.random().toString(36).slice(2)}`;
    const globalScope = window as unknown as Record<string, unknown>;

    const fail = (code?: string) => {
      if (cancelled) return;
      onTokenRef.current(null);
      setErrorCode(code && code.trim() ? code.trim() : "erro");
    };

    const render = () => {
      if (cancelled || !window.turnstile || !hostRef.current) return;
      onTokenRef.current(null);
      setErrorCode(null);
      const width = hostRef.current.clientWidth;
      try {
        widgetId = window.turnstile.render(hostRef.current, {
          sitekey: siteKey,
          callback: (token) => {
            setErrorCode(null);
            onTokenRef.current(token);
          },
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": fail,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          size: width > 0 && width < 300 ? "compact" : "flexible",
          language: "pt-BR",
        });
      } catch {
        fail();
      }
    };

    globalScope[callbackName] = render;
    if (window.turnstile) {
      render();
    } else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile="1"]');
      if (existing) {
        existing.addEventListener("load", render, { once: true });
        existing.addEventListener("error", () => fail(), { once: true });
      } else {
        const script = document.createElement("script");
        script.src = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=${callbackName}`;
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = "1";
        script.addEventListener("error", () => fail(), { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      delete globalScope[callbackName];
      if (widgetId) window.turnstile?.remove(widgetId);
      if (host) host.innerHTML = "";
    };
  }, [siteKey, attempt]);

  return (
    <div
      className="relative z-20 isolate w-full max-w-full"
      aria-label="Verificação de segurança"
      data-turnstile-widget
    >
      <div
        ref={hostRef}
        className="flex min-h-[65px] w-full max-w-full justify-center overflow-visible [&_iframe]:max-w-full"
      />
      {errorCode ? (
        <div className="mt-2 space-y-2 text-center" role="alert">
          <p className="text-sm text-destructive">
            {errorCode.startsWith("110200")
              ? "A verificação de segurança está bloqueada neste domínio. Tente novamente em instantes; se continuar, avise o suporte."
              : "Não foi possível carregar a verificação de segurança. Confira sua conexão e tente de novo."}
          </p>
          <button
            type="button"
            className="ui-link text-sm font-semibold"
            onClick={() => {
              setErrorCode(null);
              onTokenRef.current(null);
              setAttempt((n) => n + 1);
            }}
          >
            Tentar a verificação de novo
          </button>
        </div>
      ) : null}
    </div>
  );
}
