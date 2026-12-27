import { useEffect, useState } from "react";
import { Turnstile } from "./turnstile";
import { publicRuntimeEnv } from "@/lib/runtime-env";

/**
 * Turnstile reutilizável dos fluxos públicos que criam checkout/portal
 * (mesmo padrão do agendamento e do checkout de produtos): site key do
 * build, do runtime ou de /api/site-config; token de uso único vai na
 * mesma requisição e o servidor verifica lá. Sem site key, nada é
 * renderizado — em produção o servidor recusa sem token (fail-closed).
 */
export function CaptchaField({
  onToken,
  resetKey = 0,
}: {
  onToken: (token: string | null) => void;
  /** Incremente após cada tentativa para gerar um token novo. */
  resetKey?: number;
}) {
  const [remoteSiteKey, setRemoteSiteKey] = useState<string | undefined>();
  useEffect(() => {
    let active = true;
    fetch("/api/site-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { turnstileSiteKey?: string | null } | null) => {
        if (active && typeof data?.turnstileSiteKey === "string" && data.turnstileSiteKey) {
          setRemoteSiteKey(data.turnstileSiteKey);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const siteKey =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
    publicRuntimeEnv().TURNSTILE_SITE_KEY ||
    remoteSiteKey;
  if (!siteKey) return null;
  return (
    <div className="rounded-2xl border border-border p-3">
      <p className="mb-2 text-center text-xs font-semibold text-muted-foreground">
        Verificação de segurança
      </p>
      <Turnstile key={resetKey} siteKey={siteKey} onToken={onToken} />
    </div>
  );
}
