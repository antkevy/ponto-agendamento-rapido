import { supabase } from "@/integrations/supabase/client";

/**
 * Acesso às tabelas de assinatura (plano_servicos, customer_subscriptions,
 * subscription_periods, subscription_usage, payment_transactions) que ainda não
 * estão nos tipos gerados porque a migração Stripe não foi aplicada.
 * RLS continua valendo: o cliente usa a sessão do usuário logado.
 */
type QueryResult<T> = PromiseLike<{
  data: T | null;
  error: { message: string; code?: string } | null;
}>;
type Builder<T> = QueryResult<T> & {
  select: (cols?: string) => Builder<T>;
  eq: (col: string, value: unknown) => Builder<T>;
  in: (col: string, values: unknown[]) => Builder<T>;
  order: (col: string, opts?: { ascending?: boolean }) => Builder<T>;
  limit: (n: number) => Builder<T>;
  insert: (rows: unknown) => Builder<T>;
  update: (row: unknown) => Builder<T>;
  delete: () => Builder<T>;
};

export function untypedFrom<T = unknown>(table: string): Builder<T> {
  return (supabase as unknown as { from: (t: string) => Builder<T> }).from(table);
}

/** true quando o erro indica tabela/coluna inexistente (migração não aplicada). */
export function isMissingSchemaError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    /does not exist|could not find/i.test(error.message ?? "")
  );
}
