import { useMyProfessional } from "@/hooks/use-my-professional";
import { isValidTimeZone, zonedTimeToDate } from "@/lib/booking";

/*
 * Peças compartilhadas entre Catálogo (/app/servicos), Disponibilidade
 * (/app/disponibilidade) e Equipe (/app/equipe), que antes viviam juntas
 * nas 6 abas internas da tela de Serviços.
 */

export type Pro = NonNullable<NonNullable<ReturnType<typeof useMyProfessional>>["data"]>;

/** Classe padrão dos inputs dos formulários de Catálogo, Disponibilidade e Equipe. */
export const inputCls =
  "w-full min-h-[44px] px-3 py-2 rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-ring mt-1";

/**
 * Delete que não apaga nenhuma linha (RLS/trigger) não gera erro no
 * PostgREST sem retorno. Pedimos as linhas apagadas e tratamos 0 como
 * falha, para nunca mostrar "Removido" sem ter removido.
 */
export function assertDeleted(rows: unknown[] | null, label: string) {
  if (!rows || rows.length === 0) {
    throw new Error(`Não foi possível excluir ${label}. Recarregue a página e tente novamente.`);
  }
}

/** Interpreta um datetime-local no fuso do estabelecimento, não no do navegador. */
export function zonedLocalToIso(value: string, timeZone?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m || !isValidTimeZone(timeZone)) return new Date(value).toISOString();
  return zonedTimeToDate(
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]) * 60 + Number(m[5]),
    timeZone,
  ).toISOString();
}

export function ReadOnlyNotice() {
  return (
    <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-4 py-3 text-sm">
      Você está em modo somente leitura. Apenas o administrador pode criar ou editar itens.
    </div>
  );
}
