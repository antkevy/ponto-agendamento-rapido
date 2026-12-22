/**
 * "Lembrar de mim" funcional (auditoria 2026-12-22, item 12 / B-07).
 *
 * O client do Supabase é único e criado na carga do módulo, então a
 * alternância não pode trocar o `storage` depois do login. Em vez
 * disso, o storage entregue ao client é este adaptador:
 *
 * - lembrar marcado (padrão): delega ao storage atual
 *   (localStorage/broker do preview Lovable) — sessão persiste
 *   entre visitas, como hoje;
 * - lembrar desmarcado: a sessão fica só no sessionStorage da aba.
 *   Fechar a aba/navegador encerra; recarregar a aba mantém (MFA e
 *   convite/recuperação seguem funcionando na mesma aba). Nada é
 *   gravado no storage persistente e uma cópia antiga de lá é
 *   removida ao gravar/ler sem sessão de aba.
 *
 * A preferência é gravada no login (antes do signIn) numa chave
 * própria do localStorage; sem preferência salva, o padrão é
 * lembrar (comportamento atual, ninguém é deslogado pela mudança).
 */

export interface AuthStorageLike {
  getItem: (key: string) => string | null | Promise<string | null>;
  setItem: (key: string, value: string) => void | Promise<void>;
  removeItem: (key: string) => void | Promise<void>;
}

export const REMEMBER_PREFERENCE_KEY = "agendai_remember_me";

/** Sem preferência salva (ou ilegível) o padrão é lembrar. */
export function parseRememberPreference(raw: string | null | undefined): boolean {
  return raw !== "0";
}

export function readRememberPreference(): boolean {
  try {
    return parseRememberPreference(localStorage.getItem(REMEMBER_PREFERENCE_KEY));
  } catch {
    return true;
  }
}

export function saveRememberPreference(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_PREFERENCE_KEY, remember ? "1" : "0");
  } catch {
    // Storage bloqueado: a sessão já fica só em memória no client.
  }
}

function safeSessionStorage(): Storage | undefined {
  try {
    const storage = sessionStorage;
    storage.getItem("__agendai_storage_probe__");
    return storage;
  } catch {
    return undefined;
  }
}

/**
 * Adaptador testável: storages e leitura da preferência injetáveis.
 * `persistent` é o storage de hoje (broker/localStorage) ou
 * undefined quando o navegador bloqueia — nesse caso delega para
 * sessionStorage/memória conforme o Supabase já trata undefined.
 */
export function createRememberMeStorage(deps: {
  persistent: AuthStorageLike | undefined;
  session: AuthStorageLike | undefined;
  remember: () => boolean;
}): AuthStorageLike | undefined {
  const { persistent, session, remember } = deps;
  if (!persistent && !session) return undefined;

  return {
    getItem: async (key) => {
      if (!remember()) {
        const fromSession = session?.getItem(key) ?? null;
        if (fromSession !== null && fromSession !== undefined) return fromSession;
        // Sem sessão nesta aba e "não lembrar": não ressuscita a
        // cópia persistente de um login anterior; limpa e exige login.
        await persistent?.removeItem(key);
        return null;
      }
      return (await persistent?.getItem(key)) ?? session?.getItem(key) ?? null;
    },
    setItem: async (key, value) => {
      if (!remember()) {
        session?.setItem(key, value);
        await persistent?.removeItem(key);
        return;
      }
      session?.removeItem(key);
      await persistent?.setItem(key, value);
    },
    removeItem: async (key) => {
      session?.removeItem(key);
      await persistent?.removeItem(key);
    },
  };
}

/** Storage final entregue ao client do Supabase. */
export function rememberMeStorage(
  persistent: AuthStorageLike | undefined,
): AuthStorageLike | undefined {
  if (typeof window === "undefined") return persistent;
  return createRememberMeStorage({
    persistent,
    session: safeSessionStorage(),
    remember: readRememberPreference,
  });
}
