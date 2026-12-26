import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { preparedRpc } from "@/lib/untyped-db";
import { WEEKDAYS_PT } from "@/lib/booking";
import { ordenarFaixas, pausasDoDia, planoPausa } from "@/lib/pausa";
import {
  AlertTriangle,
  CalendarOff,
  Check,
  ChevronRight,
  Coffee,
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

/* Segunda a domingo, como no conceito (o banco guarda 0 = domingo). */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/*
 * Horários da loja: uma linha por dia (dia + faixa + toggle), domingo
 * fechado quando não tem faixa. Ligar o toggle de um dia fechado abre a
 * escolha da faixa e Salvar grava; desligar pede confirmação e remove as
 * faixas do dia. Horários próprios de cada pessoa ficam só em Equipe.
 */
export function HorariosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [addingWeekday, setAddingWeekday] = useState<number | null>(null);
  const [pausingWeekday, setPausingWeekday] = useState<number | null>(null);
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

  const add = useMutation({
    mutationFn: async (v: { weekday: number; start_time: string; end_time: string }) => {
      const { error } = await supabase.from(db.horarios).insert({ professional_id: pro.id, ...v });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["availability"] });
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

  /*
   * Pausa (ex.: almoço 12:00–13:00) sem tabela nova: divide a faixa
   * do dia em duas em `horarios`, e o vão entre elas é a pausa. A
   * página pública (computeSlots) e o servidor
   * (assertScheduleAvailable) já exigem o atendimento inteiro dentro
   * de uma faixa, então nada é oferecido nem aceito na pausa.
   * Insere a segunda metade antes de encurtar a primeira: se o
   * encurtamento falhar, apaga a metade inserida e nada muda (o
   * contrário poderia apagar a tarde inteira num erro no meio).
   */
  const addPausa = useMutation({
    mutationFn: async (v: { weekday: number; inicio: string; fim: string }) => {
      const dayRows = (rows ?? []).filter((r) => r.weekday === v.weekday);
      const plano = planoPausa(dayRows, v.inicio, v.fim);
      if (!plano.ok) throw new Error(plano.erro);
      let insertedId: string | null = null;
      if (plano.novaFaixa) {
        const { data, error } = await supabase
          .from(db.horarios)
          .insert({ professional_id: pro.id, weekday: v.weekday, ...plano.novaFaixa })
          .select("id")
          .single();
        if (error) throw error;
        insertedId = (data as { id: string }).id;
      }
      const { error } = await supabase
        .from(db.horarios)
        .update({
          end_time: plano.novoFim,
          ...(plano.novoInicio ? { start_time: plano.novoInicio } : {}),
        })
        .eq("id", plano.faixa.id)
        .eq("professional_id", pro.id);
      if (error) {
        if (insertedId) {
          await supabase
            .from(db.horarios)
            .delete()
            .eq("id", insertedId)
            .eq("professional_id", pro.id);
        }
        throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["availability"] });
      setPausingWeekday(null);
      toast.success("Pausa salva. Nenhum horário é oferecido nesse intervalo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /* Remover a pausa funde as duas faixas vizinhas numa só. */
  const removePausa = useMutation({
    mutationFn: async (v: { antesId: string; depoisId: string; novoFim: string }) => {
      const { error } = await supabase
        .from(db.horarios)
        .update({ end_time: v.novoFim })
        .eq("id", v.antesId)
        .eq("professional_id", pro.id);
      if (error) throw error;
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

  /* Agrupa dias consecutivos (seg→dom) com faixas idênticas — inclusive
     todos fechados — só na exibição. Editar expande o grupo e cada dia
     volta a ter toggle, faixas removíveis e "adicionar outra faixa"
     próprios: nada de edição se perde no agrupamento. */
  const signature = (wd: number) =>
    (rows ?? [])
      .filter((r) => r.weekday === wd)
      .map((r) => `${r.start_time}-${r.end_time}`)
      .join("|");
  const groups: number[][] = [];
  for (const wd of WEEK_ORDER) {
    const last = groups[groups.length - 1];
    if (last && signature(last[0]) === signature(wd)) last.push(wd);
    else groups.push([wd]);
  }
  const groupLabel = (days: number[]) => {
    const first = WEEKDAYS_PT[days[0]];
    if (days.length === 1) return first;
    const last = WEEKDAYS_PT[days[days.length - 1]].toLowerCase();
    return days.length === 2 ? `${first} e ${last}` : `${first} a ${last}`;
  };

  const renderDay = (wd: number) => {
    const label = WEEKDAYS_PT[wd];
    const dayRows = ordenarFaixas((rows ?? []).filter((r) => r.weekday === wd));
    const pausas = pausasDoDia(dayRows);
    const open = dayRows.length > 0;
    const adding = addingWeekday === wd;
    const pausing = pausingWeekday === wd;
    const closing = closingWeekday === wd;
    return (
      <section key={wd} className={cn(surfaceCls, "p-4 sm:px-5")}>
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
                setAddingWeekday(wd);
              } else if (!checked && adding) {
                setAddingWeekday(null);
              } else if (!checked && open) {
                setAddingWeekday(null);
                setClosingWeekday(wd);
              }
            }}
            aria-label={`${label}: ${open ? "aberto" : "fechado"}`}
            className="origin-right shrink-0 scale-125 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
          />
        </div>

        {open && !adding && !pausing && !closing && !readOnly && (
          <div className="-mb-1 mt-1 flex flex-wrap items-center gap-x-4">
            <button
              type="button"
              onClick={() => setAddingWeekday(wd)}
              className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-primary transition-opacity duration-150 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" /> Adicionar outra faixa
            </button>
            <button
              type="button"
              onClick={() => setPausingWeekday(wd)}
              className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-primary transition-opacity duration-150 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Coffee className="h-4 w-4" /> Adicionar pausa
            </button>
          </div>
        )}

        {pausing && !readOnly && (
          <PausaForm
            saving={addPausa.isPending}
            onCancel={() => setPausingWeekday(null)}
            onSave={(inicio, fim) => addPausa.mutate({ weekday: wd, inicio, fim })}
          />
        )}

        {adding && !readOnly && (
          <TimeRangeForm
            onCancel={() => setAddingWeekday(null)}
            onSave={(s, e) => {
              add.mutate({ weekday: wd, start_time: s, end_time: e });
              setAddingWeekday(null);
            }}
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

  return (
    <div className="space-y-3">
      {readOnly && <ReadOnlyNotice />}
      <div className="grid gap-2.5 lg:grid-cols-2">
        {groups.map((days) => {
          if (days.length === 1) return renderDay(days[0]);
          const key = days[0];
          const expanded =
            expandedGroups.has(key) ||
            (addingWeekday !== null && days.includes(addingWeekday)) ||
            (pausingWeekday !== null && days.includes(pausingWeekday)) ||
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
                  {days.map((wd) => renderDay(wd))}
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
          {(blocks ?? []).map((b) => (
            <li key={b.id} className={cn(surfaceCls, "flex items-center gap-3 p-4 sm:px-5")}>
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
 * Formulário da pausa (ex.: almoço). Reusado em Equipe para a pausa
 * no horário próprio de cada pessoa.
 */
export function PausaForm({
  onSave,
  onCancel,
  saving = false,
}: {
  onSave: (inicio: string, fim: string) => void;
  onCancel: () => void;
  saving?: boolean;
}) {
  const [inicio, setInicio] = useState("12:00");
  const [fim, setFim] = useState("13:00");

  return (
    <div className="mt-3 grid grid-cols-2 items-center gap-2 rounded-[18px] border border-border bg-muted/50 p-3 sm:flex sm:flex-wrap">
      <p className="col-span-2 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground sm:col-span-1 sm:basis-full">
        <Coffee aria-hidden className="h-4 w-4 shrink-0" />
        Pausa dentro do expediente, ex.: almoço. Nenhum horário é oferecido nesse intervalo.
      </p>
      <input
        type="time"
        value={inicio}
        onChange={(e) => setInicio(e.target.value)}
        aria-label="Início da pausa"
        className="min-h-[44px] min-w-0 w-full panel-btn border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
      />
      <span className="hidden text-muted-foreground sm:inline">–</span>
      <input
        type="time"
        value={fim}
        onChange={(e) => setFim(e.target.value)}
        aria-label="Fim da pausa"
        className="min-h-[44px] min-w-0 w-full panel-btn border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
      />
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          if (!inicio || !fim || fim <= inicio) {
            toast.error("O fim da pausa deve ser depois do início.");
            return;
          }
          onSave(inicio, fim);
        }}
        className={cn(
          solidPillCls,
          "w-full px-5 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto",
        )}
      >
        <Check className="h-4 w-4" /> {saving ? "Salvando..." : "Salvar pausa"}
      </button>
      <button type="button" onClick={onCancel} className={outlinePillCls}>
        Cancelar
      </button>
    </div>
  );
}

function TimeRangeForm({
  onSave,
  onCancel,
}: {
  onSave: (start: string, end: string) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("18:00");

  return (
    <div className="mt-3 grid grid-cols-2 items-center gap-2 rounded-[18px] border border-border bg-muted/50 p-3 sm:flex sm:flex-wrap">
      <input
        type="time"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        aria-label="Início"
        className="min-h-[44px] min-w-0 w-full panel-btn border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
      />
      <span className="hidden text-muted-foreground sm:inline">–</span>
      <input
        type="time"
        value={end}
        onChange={(e) => setEnd(e.target.value)}
        aria-label="Fim"
        className="min-h-[44px] min-w-0 w-full panel-btn border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
      />
      <button
        type="button"
        onClick={() => {
          if (!start || !end || end <= start) {
            toast.error("O horário final deve ser depois do inicial.");
            return;
          }
          onSave(start + ":00", end + ":00");
          setStart("08:00");
          setEnd("18:00");
        }}
        className={cn(solidPillCls, "w-full px-5 sm:w-auto")}
      >
        <Check className="h-4 w-4" /> Salvar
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
