import { Turnstile } from "./turnstile";
import { publicRuntimeEnv } from "@/lib/runtime-env";

/**
 * Turnstile nas telas de autenticação (item 12 / B-07).
 *
 * Reusa o mesmo widget e a mesma site key do booking público. Sem
 * site key configurada, nada é renderizado e nenhum token é
 * enviado — login/cadastro/recuperação funcionam como hoje.
 *
 * O front só passa a enviar `captchaToken`; quem exige é o painel
 * do Supabase (Auth > Bot and Abuse Protection). Enviar o token com
 * a proteção ainda desligada no painel é inofensivo, então a ordem
 * segura é: publicar o front primeiro, ativar no painel depois.
 */
export function authTurnstileSiteKey(): string | null {
  const key =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
    publicRuntimeEnv().TURNSTILE_SITE_KEY ||
    null;
  return key && key.trim() ? key : null;
}

/** Opções de captcha para signIn/signUp/reset; vazio sem token. */
export function captchaOptions(token: string | null): { captchaToken?: string } {
  return token ? { captchaToken: token } : {};
}

export function AuthCaptcha({
  onToken,
  resetKey = 0,
}: {
  onToken: (token: string | null) => void;
  /**
   * Token do Turnstile é de uso único: incremente após cada
   * tentativa de autenticação para remontar o widget e gerar outro.
   */
  resetKey?: number;
}) {
  const siteKey = authTurnstileSiteKey();
  if (!siteKey) return null;
  return (
    <div className="py-1">
      <Turnstile key={resetKey} siteKey={siteKey} onToken={onToken} />
    </div>
  );
}
