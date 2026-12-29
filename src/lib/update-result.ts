/**
 * UPDATE/DELETE com RETURNING (.select("id")): sem ele, RLS que filtra
 * a linha devolve sucesso com 0 linhas afetadas e a UI mostra "salvo"
 * sem ter salvo. Lança se erro ou se nada foi afetado. Módulo puro.
 */
export function assertRowsAffected(
  result: { data: unknown; error: { message: string } | null },
  expected = 1,
  // Mensagem honesta para o toast quando 0 linhas voltam; o padrão
  // "save_not_applied" só serve onde o catch já mostra texto genérico.
  message = "save_not_applied",
): void {
  if (result.error) throw result.error;
  if (!Array.isArray(result.data) || result.data.length < expected) {
    throw new Error(message);
  }
}
