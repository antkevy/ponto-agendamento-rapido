import { supabase } from "@/integrations/supabase/client";

export { assertRowsAffected } from "./update-result";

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
  gt: (col: string, value: unknown) => Builder<T>;
  gte: (col: string, value: unknown) => Builder<T>;
  lt: (col: string, value: unknown) => Builder<T>;
  lte: (col: string, value: unknown) => Builder<T>;
  in: (col: string, values: unknown[]) => Builder<T>;
  order: (col: string, opts?: { ascending?: boolean }) => Builder<T>;
  limit: (n: number) => Builder<T>;
  range: (from: number, to: number) => Builder<T>;
  insert: (rows: unknown) => Builder<T>;
  update: (row: unknown) => Builder<T>;
  delete: () => Builder<T>;
};

export function untypedFrom<T = unknown>(table: string): Builder<T> {
  return (supabase as unknown as { from: (t: string) => Builder<T> }).from(table);
}

/** Bridge only for prepared RPCs absent from the integration-managed types. */
export function preparedRpc<T>(
  name:
    | "save_customer_plan"
    | "client_subscription_dashboard"
    | "owner_subscription_dashboard"
    | "faturamento_overview"
    | "get_my_bloqueios"
    | "get_my_employee_bloqueios"
    | "get_my_employees",
  args: Record<string, unknown>,
): QueryResult<T> {
  return (
    supabase as unknown as {
      rpc: (name: string, args: Record<string, unknown>) => QueryResult<T>;
    }
  ).rpc(name, args);
}

/** true quando o erro indica tabela/coluna inexistente (migração não aplicada). */
export function isMissingSchemaError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    error.code === "PGRST202" ||
    /does not exist|could not find/i.test(error.message ?? "")
  );
}
