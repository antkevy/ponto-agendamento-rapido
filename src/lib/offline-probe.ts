/**
 * Confirmação real de rede para o banner offline.
 *
 * `navigator.onLine` e o evento `offline` mentem em WebView/Android e em
 * troca de rede (Wi-Fi ↔ dados): disparam sem queda real e, pior, o evento
 * `online` correspondente pode nunca vir — o banner ficava preso na tela
 * com conexão funcionando. Por isso nenhum dos dois exibe o banner sozinho:
 * só uma sondagem same-origin que falha de verdade confirma a queda.
 *
 * Qualquer resposta HTTP (mesmo 404/500) prova que a rede respondeu;
 * offline é só rejeição do fetch (sem rede/DNS) ou timeout.
 */

export const OFFLINE_CONFIRM_DELAY_MS = 2_500;
export const OFFLINE_RECHECK_MS = 12_000;
export const OFFLINE_PROBE_TIMEOUT_MS = 4_000;

/** Arquivo estático leve, sem cache de service worker (sw.js não tem fetch). */
export const OFFLINE_PROBE_PATH = "/robots.txt";

type FetchLike = (input: string, init?: RequestInit) => Promise<unknown>;

/** true = rede respondeu; false = sem rede confirmada pela sondagem. */
export async function probeNetwork(
  fetchFn: FetchLike = (input, init) => fetch(input, init),
  now: () => number = Date.now,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OFFLINE_PROBE_TIMEOUT_MS);
  try {
    await fetchFn(`${OFFLINE_PROBE_PATH}?ping=${now()}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decisão pura do banner: só mostra com queda confirmada por sondagem.
 * Suspeita (onLine falso/evento offline) sem confirmação nunca exibe;
 * sondagem ok sempre esconde, mesmo sem evento `online`.
 */
export function shouldShowOfflineBanner(state: {
  suspectedOffline: boolean;
  probeConfirmedOffline: boolean;
  lastProbeOk: boolean;
}): boolean {
  if (state.lastProbeOk) return false;
  return state.suspectedOffline && state.probeConfirmedOffline;
}
