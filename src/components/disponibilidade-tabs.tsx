import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { preparedRpc } from "@/lib/untyped-db";
import { assertRowsAffected } from "@/lib/update-result";
import { WEEKDAYS_PT } from "@/lib/booking";
import {
  agruparDiasIdenticos,
  faixasComPausa,
  ordenarFaixas,
  pausasDoDia,
  rotuloGrupoDias,
} from "@/lib/pausa";
import {
  AlertTriangle,
  CalendarOff,
  Check,
  ChevronRight,
  Coffee,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  assertDeleted,
  inputCls,
  ListSkeleton,
  outlinePillCls,
  ReadOnlyNotice,
  solidPillCls,
  surfaceCls,
  zonedLocalToIso,
  type Pro,
} from "@/components/catalogo-shared";

type Block = { id: string; starts_at: string; ends_at: string; reason: string | null };
type HorarioRow = { id: string; weekday: number; start_time: string; end_time: string };

/** Faixa(s) em edição: uma faixa, ou as duas vizinhas de uma pausa
 *  (expediente inteiro + pausa pré-preenchida no mesmo formulário). */
export type EditandoHorario = {
  weekday: number;
  ids: string[];
  inicio: string;
  fim: string;
  pausaInicio?: string;
  pausaFim?: string;
};

/*
 * Horários da loja: uma linha por dia (dia + faixa + toggle), domingo
 * fechado quando não tem faixa. Ligar o toggle de um dia fechado abre o
 * formulário do horário — com a pausa como opção visível e opcional
 * logo ali, no mesmo salvar; editar uma faixa (lápis) abre o mesmo
 * formulário preenchido. Desligar pede confirmação e remove as faixas
 * do dia. Horários próprios de cada pessoa ficam só em Equipe, com o
 * mesmo formulário.
 */
export function HorariosTab({
  pro,
  readOnly,
  highlightWeekday,
}: {
  pro: Pro;
  readOnly?: boolean;
  /** Deep-link: dia da semana (0=dom..6=sáb) p/ rolar e destacar. */
  highlightWeekday?: number;
}) {
  const qc = useQueryClient();
  const [addingWeekday, setAddingWeekday] = useState<number | null>(null);
  const [editing, setEditing] = useState<EditandoHorario | null>(null);
  const [closingWeekday, setClosingWeekday] = useState<number | null>(null);
  /* Grupos de dias idênticos expandidos para edição dia a dia
     (chave = primeiro dia do grupo). */
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<number>>(new Set());

  const {
    data: rows,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["availability", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("*")
        .eq("professional_id", pro.id)
        .order("weekday")
        .order("start_time");
      if (error) throw error;
      return data as HorarioRow[];
    },
  });

  /*
   * Criar/editar horário com a pausa como opção do mesmo formulário
   * (HorarioForm): o salvar grava 1 faixa, ou 2 faixas com o vão da
   * pausa entre elas — sem tabela nova e sem etapa separada. A
   * página pública (computeSlots) e o servidor
   * (assertScheduleAvailable) já exigem o atendimento inteiro dentro
   * de uma faixa, então nada é oferecido nem aceito na pausa.
   */
  const add = useMutation({
    mutationFn: async (v: {
      weekday: number;
      faixas: Array<{ start_time: string; end_time: string }>;
    }) => {
      const { error } = await supabase
        .from(db.horarios)
        .insert(v.faixas.map((f) => ({ professional_id: pro.id, weekday: v.weekday, ...f })));
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["availability"] });
      setAddingWeekday(null);
      toast.success("Horário salvo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /* Editar substitui a(s) faixa(s) antiga(s) pela(s) nova(s) do
     formulário: insere as novas antes de apagar as antigas e, se o
     delete falhar, apaga as inseridas — erro no meio nunca deixa o
     dia sem horário. */
  const edit = useMutation({
    mutationFn: async (v: {
      weekday: number;
      ids: string[];
      faixas: Array<{ start_time: string; end_time: string }>;
    }) => {
      const { data: inserted, error } = await supabase
        .from(db.horarios)
        .insert(v.faixas.map((f) => ({ professional_id: pro.id, weekday: v.weekday, ...f })))
        .select("id");
      if (error) throw error;
      const insertedIds = ((inserted ?? []) as Array<{ id: string }>).map((r) => r.id);
      const { data: deleted, error: deleteError } = await supabase
        .from(db.horarios)
        .delete()
        .in("id", v.ids)
        .eq("professional_id", pro.id)
        .select("id");
      if (deleteError || !deleted || deleted.length !== v.ids.length) {
        if (insertedIds.length > 0) {
          await supabase
            .from(db.horarios)
            .delete()
            .in("id", insertedIds)
            .eq("professional_id", pro.id);
        }
        if (deleteError) throw deleteError;
        throw new Error("Não foi possível editar o horário. Tente novamente.");
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["availability"] });
      setEditing(null);
      toast.success("Horário salvo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await supabase
        .from(db.horarios)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o horário");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["availability"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  /* Remover a pausa funde as duas faixas vizinhas numa só. */
  const removePausa = useMutation({
    mutationFn: async (v: { antesId: string; depoisId: string; novoFim: string }) => {
      assertRowsAffected(
        await supabase
          .from(db.horarios)
          .update({ end_time: v.novoFim })
          .eq("id", v.antesId)
          .eq("professional_id", pro.id)
          .select("id"),
        1,
        "Não foi possível remover a pausa. Recarregue a página.",
      );
      const { data: deleted, error: deleteError } = await supabase
        .from(db.horarios)
        .delete()
        .eq("id", v.depoisId)
        .eq("professional_id", pro.id)
        .select("id");
      if (deleteError) throw deleteError;
      assertDeleted(deleted, "a faixa depois da pausa");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["availability"] });
      toast.success("Pausa removida.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Deep-link de dia: rola até a linha do dia uma vez, após carregar.
  const rolouParaDia = useRef(false);
  useEffect(() => {
    if (highlightWeekday === undefined || isLoading || rolouParaDia.current) return;
    rolouParaDia.current = true;
    document
      .getElementById(`horario-dia-${highlightWeekday}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightWeekday, isLoading]);

  if (isLoading) return <ListSkeleton rows={5} label="Carregando horários" />;
  if (isError) {
    return (
      <EmptyState
        icon={AlertTriangle}
        variant="error"
        title="Algo deu errado"
        description="Não foi possível carregar os horários de funcionamento."
        className="!rounded-[18px] py-12"
        action={
          <button type="button" onClick={() => refetch()} className={outlinePillCls}>
            Tentar novamente
          </button>
        }
      />
    );
  }

  /* Agrupa dias consecutivos (seg→dom, domingo incluído) com faixas
     idênticas — inclusive todos fechados — só na exibição: seg–sáb
     iguais + domingo igual é um grupo só ("Todos os dias"). Editar
     expande o grupo e cada dia, domingo incluído, volta a ter toggle,
     faixas editáveis/removíveis e "adicionar outra faixa" próprios:
     nada de edição se perde no agrupamento. */
  const groups = agruparDiasIdenticos(rows ?? []);
  const groupLabel = (days: number[]) => rotuloGrupoDias(days, WEEKDAYS_PT);

  const renderDay = (wd: number, className?: string) => {
    const label = WEEKDAYS_PT[wd];
    const dayRows = ordenarFaixas((rows ?? []).filter((r) => r.weekday === wd));
    const pausas = pausasDoDia(dayRows);
    const open = dayRows.length > 0;
    const adding = addingWeekday === wd;
    const editingDay = editing?.weekday === wd ? editing : null;
    const closing = closingWeekday === wd;
    /* Editar uma faixa abre o mesmo formulário de criar, preenchido;
       faixa vizinha de uma pausa edita o expediente inteiro com a
       pausa já selecionada. */
    const startEditing = (r: HorarioRow) => {
      const pausa = pausas.find((p) => p.antes.id === r.id || p.depois.id === r.id);
      setAddingWeekday(null);
      setClosingWeekday(null);
      setEditing(
        pausa
          ? {
              weekday: wd,
              ids: [pausa.antes.id, pausa.depois.id],
              inicio: pausa.antes.start_time.slice(0, 5),
              fim: pausa.depois.end_time.slice(0, 5),
              pausaInicio: pausa.inicio,
              pausaFim: pausa.fim,
            }
          : {
              weekday: wd,
              ids: [r.id],
              inicio: r.start_time.slice(0, 5),
              fim: r.end_time.slice(0, 5),
            },
      );
    };
    return (
      <section
        key={wd}
        id={`horario-dia-${wd}`}
        className={cn(
          surfaceCls,
          "scroll-mt-24 p-4 sm:px-5",
          wd === highlightWeekday && "ring-2 ring-warning ring-offset-2 ring-offset-background",
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-bold tracking-tight text-foreground">{label}</h3>
            {open ? (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
                {dayRows.map((r, i) => (
                  <span key={r.id} className="inline-flex items-center">
                    {i > 0 && (
                      <span aria-hidden className="mr-1">
                        ·
                      </span>
                    )}
                    <span className="font-medium tabular-nums">
                      {r.start_time.slice(0, 5)}–{r.end_time.slice(0, 5)}
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => startEditing(r)}
                        aria-label={`Editar horário das ${r.start_time.slice(0, 5)} de ${label}`}
                        className="-my-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => remove.mutate(r.id)}
                        aria-label={`Remover faixa das ${r.start_time.slice(0, 5)} de ${label}`}
                        className="-my-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                ))}
                {pausas.map((pausa) => (
                  <span
                    key={`${pausa.antes.id}-${pausa.depois.id}`}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground"
                  >
                    <Coffee aria-hidden className="h-3 w-3" />
                    Pausa {pausa.inicio}–{pausa.fim}
                    {!readOnly && (
                      <button
                        type="button"
                        disabled={removePausa.isPending}
                        onClick={() =>
                          removePausa.mutate({
                            antesId: pausa.antes.id,
                            depoisId: pausa.depois.id,
                            novoFim: pausa.depois.end_time,
                          })
                        }
                        aria-label={`Remover pausa das ${pausa.inicio} às ${pausa.fim} de ${label}`}
                        className="-my-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                ))}
              </p>
            ) : (
              <p className="mt-0.5 text-sm text-muted-foreground">Fechado</p>
            )}
          </div>
          <Switch
            checked={open || adding}
            disabled={readOnly || remove.isPending}
            onCheckedChange={(checked: boolean) => {
              if (checked && !open) {
                setClosingWeekday(null);
                setEditing(null);
                setAddingWeekday(wd);
              } else if (!checked && adding) {
                setAddingWeekday(null);
              } else if (!checked && open) {
                setAddingWeekday(null);
                setEditing(null);
                setClosingWeekday(wd);
              }
            }}
            aria-label={`${label}: ${open ? "aberto" : "fechado"}`}
            className="origin-right shrink-0 scale-125 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
          />
        </div>

        {open && !adding && !editingDay && !closing && !readOnly && (
          <div className="-mb-1 mt-1 flex flex-wrap items-center gap-x-4">
            <button
              type="button"
              onClick={() => setAddingWeekday(wd)}
              className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-primary transition-opacity duration-150 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" /> Adicionar outra faixa
            </button>
          </div>
        )}

        {adding && !readOnly && (
          <HorarioForm
            saving={add.isPending}
            onCancel={() => setAddingWeekday(null)}
            onSave={(faixas) => add.mutate({ weekday: wd, faixas })}
          />
        )}

        {editingDay && !readOnly && (
          <HorarioForm
            key={editingDay.ids.join("-")}
            initial={editingDay}
            saving={edit.isPending}
            onCancel={() => setEditing(null)}
            onSave={(faixas) => edit.mutate({ weekday: wd, ids: editingDay.ids, faixas })}
          />
        )}

        {closing && !readOnly && (
          <div className="mt-3 grid grid-cols-2 items-center gap-2 rounded-[18px] border border-border bg-muted/50 p-3 sm:flex sm:flex-wrap">
            <p className="col-span-2 min-w-0 flex-1 text-sm text-foreground sm:col-span-1">
              Fechar {label.toLowerCase()}? As faixas desse dia serão removidas.
            </p>
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => {
                dayRows.forEach((r) => remove.mutate(r.id));
                setClosingWeekday(null);
                toast.success(`${label} fechado.`);
              }}
              className={cn(solidPillCls, "px-4")}
            >
              Fechar dia
            </button>
            <button
              type="button"
              onClick={() => setClosingWeekday(null)}
              className={outlinePillCls}
            >
              Voltar
            </button>
          </div>
        )}
      </section>
    );
  };

  /* Desktop em 2 colunas: grupo ocupa a fileira toda; dia único que
     ficaria sozinho na fileira (ex.: domingo fechado depois do grupo
     seg–sáb, ou último dia ímpar) também ocupa a largura toda, sem
     meia largura torta com vazio ao lado. */
  const fullWidthDays = new Set<number>();
  let column = 0;
  groups.forEach((days, i) => {
    if (days.length > 1) {
      column = 0;
      return;
    }
    const next = groups[i + 1];
    if (column === 0 && (!next || next.length > 1)) fullWidthDays.add(days[0]);
    column = column === 0 ? 1 : 0;
  });

  return (
    <div className="space-y-3">
      {readOnly && <ReadOnlyNotice />}
      <div className="grid gap-2.5 lg:grid-cols-2">
        {groups.map((days) => {
          if (days.length === 1)
            return renderDay(days[0], fullWidthDays.has(days[0]) ? "lg:col-span-2" : undefined);
          const key = days[0];
          const expanded =
            expandedGroups.has(key) ||
            (highlightWeekday !== undefined && days.includes(highlightWeekday)) ||
            (addingWeekday !== null && days.includes(addingWeekday)) ||
            (editing !== null && days.includes(editing.weekday)) ||
            (closingWeekday !== null && days.includes(closingWeekday));
          const dayRows = (rows ?? []).filter((r) => r.weekday === key);
          return (
            <section key={key} className={cn(surfaceCls, "p-4 sm:px-5 lg:col-span-2")}>
              <div className="flex min-w-0 items-center gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-base font-bold tracking-tight text-foreground">
                    {groupLabel(days)}
                  </h3>
                  <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
                    {dayRows.length === 0
                      ? "Fechado"
                      : [
                          ...ordenarFaixas(dayRows).map(
                            (r) => `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`,
                          ),
                          ...pausasDoDia(dayRows).map(
                            (pausa) => `Pausa ${pausa.inicio}–${pausa.fim}`,
                          ),
                        ].join(" · ")}
                  </p>
                </div>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() =>
                    setExpandedGroups((current) => {
                      const next = new Set(current);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-sm font-semibold text-primary transition-opacity duration-150 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {expanded ? "Recolher" : readOnly ? "Ver dias" : "Editar dias"}
                  <ChevronRight
                    className={cn(
                      "h-4 w-4 transition-transform duration-150",
                      expanded && "rotate-90",
                    )}
                  />
                </button>
              </div>
              {expanded && (
                <div className="mt-3 grid gap-2.5 border-t border-border pt-3 lg:grid-cols-2">
                  {days.map((wd, i) =>
                    renderDay(
                      wd,
                      days.length % 2 === 1 && i === days.length - 1 ? "lg:col-span-2" : undefined,
                    ),
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/*
 * Card "Bloquear um dia" logo abaixo dos horários: tocar abre o
 * formulário; bloqueios já criados aparecem embaixo do card. Sem botão
 * "Novo bloqueio" repetido nem estado vazio duplicando o card.
 */
export function BloqueiosTab({
  pro,
  readOnly,
  defaultOpen = false,
}: {
  pro: Pro;
  readOnly?: boolean;
  defaultOpen?: boolean;
}) {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(defaultOpen);

  const {
    data: blocks,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["blocks", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      // RPC definer: reason não é mais legível direto da tabela.
      const rpc = await preparedRpc<Block[]>("get_my_bloqueios", {
        p_professional_id: pro.id,
      });
      if (!rpc.error) return rpc.data as Block[];
      const { data, error } = await supabase
        .from(db.bloqueios)
        .select("*")
        .eq("professional_id", pro.id)
        .order("starts_at");
      if (error) throw error;
      return data as Block[];
    },
  });

  const add = useMutation({
    mutationFn: async (v: { starts_at: string; ends_at: string; reason: string | null }) => {
      const { error } = await supabase.from(db.bloqueios).insert({ professional_id: pro.id, ...v });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["blocks"] });
      setShowForm(false);
      toast.success("Bloqueio adicionado.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await supabase
        .from(db.bloqueios)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o bloqueio");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const header = (
    <>
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
        <CalendarOff aria-hidden className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold tracking-tight text-foreground">
          Bloquear um dia
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          Feriado ou folga? Bloqueie a data.
        </span>
      </span>
      {!readOnly && (
        <ChevronRight
          aria-hidden
          className={cn(
            "h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-150",
            showForm && "rotate-90",
          )}
        />
      )}
    </>
  );

  return (
    <div className="space-y-2.5">
      {readOnly ? (
        <div className={cn(surfaceCls, "flex items-center gap-3 p-4 sm:px-5")}>{header}</div>
      ) : (
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          aria-expanded={showForm}
          className={cn(
            surfaceCls,
            "flex w-full items-center gap-3 p-4 text-left transition-colors duration-150 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5",
          )}
        >
          {header}
        </button>
      )}

      {isLoading ? (
        <ListSkeleton rows={1} label="Carregando bloqueios" />
      ) : isError ? (
        <EmptyState
          icon={AlertTriangle}
          variant="error"
          title="Algo deu errado"
          description="Não foi possível carregar os bloqueios."
          className="!rounded-[18px] py-10"
          action={
            <button type="button" onClick={() => refetch()} className={outlinePillCls}>
              Tentar novamente
            </button>
          }
        />
      ) : (blocks ?? []).length > 0 ? (
        <ul className="grid gap-2.5 lg:grid-cols-2">
          {(blocks ?? []).map((b, i) => (
            <li
              key={b.id}
              className={cn(
                surfaceCls,
                "flex items-center gap-3 p-4 sm:px-5",
                (blocks ?? []).length % 2 === 1 &&
                  i === (blocks ?? []).length - 1 &&
                  "lg:col-span-2",
              )}
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                <CalendarOff aria-hidden className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold tabular-nums text-foreground">
                  {new Date(b.starts_at).toLocaleString("pt-BR")} →{" "}
                  {new Date(b.ends_at).toLocaleString("pt-BR")}
                </p>
                {b.reason && (
                  <p className="mt-0.5 break-words text-sm text-muted-foreground">{b.reason}</p>
                )}
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => remove.mutate(b.id)}
                  aria-label="Excluir bloqueio"
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {showForm && !readOnly && (
        <BlockForm onSubmit={(v) => add.mutate(v)} saving={add.isPending} timeZone={pro.timezone} />
      )}
      {!showForm && !readOnly && (blocks ?? []).length > 0 && (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="panel-btn flex min-h-[56px] w-full items-center justify-center gap-2 border border-border bg-card px-5 text-[15px] font-semibold text-foreground shadow-[var(--shadow-card)] transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" /> Novo bloqueio
        </button>
      )}
    </div>
  );
}

/*
 * Formulário único de criar/editar horário, reusado em Horários e no
 * horário próprio de Equipe. A pausa é uma opção visível e opcional
 * logo ao colocar o horário — selecionar abre os campos da pausa ali
 * mesmo e um único Salvar grava tudo (1 faixa, ou 2 com o vão da
 * pausa). Nada de etapa separada escondida depois de salvar.
 */
export function HorarioForm({
  initial,
  onSave,
  onCancel,
  saving = false,
}: {
  initial?: { inicio: string; fim: string; pausaInicio?: string; pausaFim?: string };
  onSave: (faixas: Array<{ start_time: string; end_time: string }>) => void;
  onCancel: () => void;
  saving?: boolean;
}) {
  const [start, setStart] = useState(initial?.inicio ?? "08:00");
  const [end, setEnd] = useState(initial?.fim ?? "18:00");
  const [comPausa, setComPausa] = useState(!!initial?.pausaInicio);
  const [pausaInicio, setPausaInicio] = useState(initial?.pausaInicio ?? "12:00");
  const [pausaFim, setPausaFim] = useState(initial?.pausaFim ?? "13:00");

  const timeInputCls =
    "min-h-[44px] min-w-0 w-full panel-btn border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none";

  return (
    <div className="mt-3 grid grid-cols-2 items-center gap-2 rounded-[18px] border border-border bg-muted/50 p-3 sm:flex sm:flex-wrap">
      <input
        type="time"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        aria-label="Início do horário"
        className={timeInputCls}
      />
      <span className="hidden text-muted-foreground sm:inline">–</span>
      <input
        type="time"
        value={end}
        onChange={(e) => setEnd(e.target.value)}
        aria-label="Fim do horário"
        className={timeInputCls}
      />
      <label className="col-span-2 flex min-h-[44px] min-w-0 cursor-pointer items-center gap-2.5 sm:basis-full">
        <Switch
          checked={comPausa}
          onCheckedChange={(checked: boolean) => setComPausa(checked)}
          aria-label="Pausa (opcional)"
          className="shrink-0"
        />
        <span className="min-w-0 text-sm text-foreground">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Coffee aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            Pausa (opcional)
          </span>
          <span className="block text-xs text-muted-foreground">
            Ex.: almoço. Nenhum horário é oferecido nesse intervalo.
          </span>
        </span>
      </label>
      {comPausa && (
        <>
          <input
            type="time"
            value={pausaInicio}
            onChange={(e) => setPausaInicio(e.target.value)}
            aria-label="Início da pausa"
            className={timeInputCls}
          />
          <span className="hidden text-muted-foreground sm:inline">–</span>
          <input
            type="time"
            value={pausaFim}
            onChange={(e) => setPausaFim(e.target.value)}
            aria-label="Fim da pausa"
            className={timeInputCls}
          />
        </>
      )}
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          const plano = faixasComPausa(
            start,
            end,
            comPausa ? { inicio: pausaInicio, fim: pausaFim } : null,
          );
          if (!plano.ok) {
            toast.error(plano.erro);
            return;
          }
          onSave(plano.faixas);
        }}
        className={cn(
          solidPillCls,
          "w-full px-5 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto",
        )}
      >
        <Check className="h-4 w-4" /> {saving ? "Salvando..." : "Salvar"}
      </button>
      <button type="button" onClick={onCancel} className={outlinePillCls}>
        Cancelar
      </button>
    </div>
  );
}

function BlockForm({
  onSubmit,
  saving,
  timeZone,
}: {
  onSubmit: (v: { starts_at: string; ends_at: string; reason: string | null }) => void;
  saving: boolean;
  timeZone?: string | null;
}) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!start || !end) return;
        onSubmit({
          starts_at: zonedLocalToIso(start, timeZone),
          ends_at: zonedLocalToIso(end, timeZone),
          reason: reason || null,
        });
      }}
      className={cn(surfaceCls, "grid gap-3 p-4 sm:grid-cols-2 sm:p-5")}
    >
      <label className="block">
        <span className="text-sm font-medium">Início</span>
        <input
          required
          type="datetime-local"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          placeholder="Data e hora de início"
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Fim</span>
        <input
          required
          type="datetime-local"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          placeholder="Data e hora de fim"
          className={inputCls}
        />
      </label>
      <label className="block sm:col-span-2">
        <span className="text-sm font-medium">Motivo (opcional)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Férias, feriado..."
          className={inputCls}
        />
      </label>
      <button
        disabled={saving}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:col-span-2",
        )}
      >
        {saving ? "Salvando..." : "Salvar bloqueio"}
      </button>
    </form>
  );
}
