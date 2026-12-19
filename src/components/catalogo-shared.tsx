import { Search, X } from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { isValidTimeZone, zonedTimeToDate } from "@/lib/booking";
import { cn } from "@/lib/utils";

/*
 * Peças compartilhadas entre Catálogo (/app/servicos), Disponibilidade
 * (/app/disponibilidade) e Equipe (/app/equipe), que antes viviam juntas
 * nas 6 abas internas da tela de Serviços.
 *
 * Linguagem visual (repaginada): bento arejado, superfícies neutras
 * tokenizadas (branco no claro), cards bem arredondados, abas/busca/
 * botões em pílula e preto/branco (--medal) só no selecionado/destaque.
 */

export type Pro = NonNullable<NonNullable<ReturnType<typeof useMyProfessional>>["data"]>;

/** Classe padrão dos inputs dos formulários de Catálogo, Disponibilidade e Equipe. */
export const inputCls =
  "mt-1 min-h-[48px] w-full min-w-0 max-w-full rounded-2xl border border-border bg-card px-3.5 py-2 text-base text-foreground sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

/** Botão primário sólido em pílula (novo item, salvar). */
export const solidPillCls =
  "btn-brand inline-flex min-h-[44px] items-center justify-center gap-2 !rounded-full disabled:opacity-60";

/** Botão secundário em pílula (editar, publicar, adicionar faixa). */
export const outlinePillCls =
  "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

/** Lista de abas internas em pílula, igual ao seletor do Faturamento. */
export const pillTabsListCls =
  "h-auto w-full justify-start gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-auto sm:gap-1";

/** Aba interna em pílula; selecionada em destaque sólido. */
export const pillTabsTriggerCls =
  "min-h-[44px] min-w-0 flex-1 truncate rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground sm:flex-none sm:px-4 data-[state=active]:bg-medal data-[state=active]:text-medal-foreground data-[state=active]:shadow-none data-[state=active]:hover:text-medal-foreground";

/** Superfície única de card/linha das listas. */
export const surfaceCls =
  "min-w-0 rounded-3xl border border-border bg-card text-card-foreground shadow-[var(--shadow-card)]";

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
    <div className="rounded-3xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-4 py-3 text-sm">
      Você está em modo somente leitura. Apenas o administrador pode criar ou editar itens.
    </div>
  );
}

/** Pill discreta de status/meta (duração, periodicidade, ativo/inativo). */
export function MetaPill({
  children,
  tone = "muted",
  className,
}: {
  children: React.ReactNode;
  tone?: "muted" | "active" | "inactive";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums",
        tone === "active" ? "bg-muted text-foreground" : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {tone !== "muted" && (
        <span
          aria-hidden
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            tone === "active" ? "bg-success" : "bg-muted-foreground/60",
          )}
        />
      )}
      {children}
    </span>
  );
}

/** Inicial do nome quando não há foto (serviço, plano, produto, funcionário). */
export function InitialBadge({
  name,
  className,
  textClassName,
}: {
  name: string;
  className?: string;
  textClassName?: string;
}) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center border border-border bg-muted text-muted-foreground",
        className,
      )}
    >
      <span className={cn("font-bold", textClassName)}>{initial}</span>
    </span>
  );
}

/** Busca em pílula com limpar, igual à de Agendamentos. */
export function SearchPill({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}) {
  return (
    <div className={cn("relative min-w-0 flex-1 sm:max-w-xs", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="h-[48px] w-full min-w-0 rounded-full border border-border bg-card pl-10 pr-11 text-base text-foreground sm:h-[44px] sm:text-sm shadow-[var(--shadow-card)] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Limpar busca"
          className="absolute right-0 top-1/2 grid min-h-[44px] min-w-[44px] -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Skeleton de lista na forma das linhas reais (foto/inicial + texto + preço). */
export function ListSkeleton({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div className="grid gap-3" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={cn(surfaceCls, "flex items-center gap-3 p-3 sm:gap-4 sm:p-4")}>
          <div className="skeleton h-14 w-14 shrink-0 !rounded-2xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-4 w-2/5 max-w-full" />
            <div className="skeleton h-3 w-3/5 max-w-full" />
          </div>
          <div className="skeleton h-7 w-20 shrink-0 !rounded-full" />
        </div>
      ))}
    </div>
  );
}
