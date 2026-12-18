import { useSyncExternalStore } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type AuthState = {
  session: Session | null;
  user: User | null;
  loading: boolean;
};

// Cache em nível de módulo: sem layout /app persistente, cada aba remonta o
// AppShell e chamava useAuth do zero (loading=true + skeleton + nova
// assinatura disputando o lock de auth). Com o estado compartilhado, a
// troca de aba lê a sessão já conhecida de forma síncrona e não mostra
// skeleton. Nada aqui acessa window/localStorage no módulo: a assinatura
// só começa no primeiro subscribe, que só acontece no cliente.
const SERVER_STATE: AuthState = { session: null, user: null, loading: true };

let state: AuthState = SERVER_STATE;
let started = false;
const listeners = new Set<() => void>();

function setState(next: AuthState) {
  if (
    state.session === next.session &&
    state.user === next.user &&
    state.loading === next.loading
  ) {
    return;
  }
  state = next;
  listeners.forEach((listener) => listener());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;

  // Uma única assinatura compartilhada por todas as instâncias de useAuth.
  // Cobre login, logout, expiração e refresh de token: qualquer mudança
  // atualiza o cache e notifica quem estiver montado.
  supabase.auth.onAuthStateChange((_event, session) => {
    setState({ session, user: session?.user ?? null, loading: false });
  });

  // `onAuthStateChange` dispara INITIAL_SESSION antes de `getSession()`
  // resolver; não sobrescrevemos um valor mais recente com um mais antigo.
  void (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      setState({
        session: state.session ?? data.session,
        user: state.user ?? data.session?.user ?? null,
        loading: false,
      });
    } catch {
      setState({ session: null, user: null, loading: false });
    }
  })();
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  start();
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot(): AuthState {
  return state;
}

function getServerSnapshot(): AuthState {
  return SERVER_STATE;
}

export function useAuth() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
