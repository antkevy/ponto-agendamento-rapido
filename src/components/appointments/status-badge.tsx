import type { Appt } from "./types";

/**
 * Pill de status discreta: superfície neutra tokenizada nos dois temas,
 * cor semântica só no pontinho (sem fundo/borda coloridos por status).
 */
export function StatusBadge({ status }: { status: Appt["status"] }) {
  const map = {
    confirmed: { label: "Agendado", dot: "bg-accent" },
    cancelled: { label: "Cancelado", dot: "bg-destructive" },
    completed: { label: "Concluído", dot: "bg-success" },
  } as const;
  const c = map[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-semibold text-foreground">
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${c.dot}`} />
      {c.label}
    </span>
  );
}
