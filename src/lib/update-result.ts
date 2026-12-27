/**
 * UPDATE/DELETE com RETURNING (.select("id")): sem ele, RLS que filtra
 * a linha devolve sucesso com 0 linhas afetadas e a UI mostra "salvo"
 * sem ter salvo. Lança se erro ou se nada foi afetado. Módulo puro.
 */
export function assertRowsAffected(
  result: { data: unknown; error: { message: string } | null },
  expected = 1,
): void {
  if (result.error) throw result.error;
  if (!Array.isArray(result.data) || result.data.length < expected) {
    throw new Error("save_not_applied");
  }
}
