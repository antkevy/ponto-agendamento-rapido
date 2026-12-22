import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { preparedRpc } from "@/lib/untyped-db";
import { WEEKDAYS_PT } from "@/lib/booking";
import { AlertTriangle, CalendarOff, Check, Plus, Trash2, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import {
  assertDeleted,
  inputCls,
  ListSkeleton,
  MetaPill,
  outlinePillCls,
  ReadOnlyNotice,
  solidPillCls,
  surfaceCls,
  zonedLocalToIso,
  type Pro,
} from "@/components/catalogo-shared";

type Block = { id: string; starts_at: string; ends_at: string; reason: string | null };
type HorarioRow = { id: string; weekday: number; start_time: string; end_time: string };

export function BloqueiosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);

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
  });

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <p className="min-w-0 flex-1 text-sm leading-relaxed text-muted-foreground">
          Bloqueie períodos em que você não estará disponível (férias, feriados, imprevistos).
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <MetaPill className="px-3 py-1.5 text-xs">
            {(blocks ?? []).length} {(blocks ?? []).length === 1 ? "bloqueio" : "bloqueios"}
          </MetaPill>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              aria-expanded={showForm}
              className={solidPillCls}
            >
              <Plus className="h-4 w-4" /> Novo bloqueio
            </button>
          )}
        </div>
      </div>
      {showForm && (
        <BlockForm onSubmit={(v) => add.mutate(v)} saving={add.isPending} timeZone={pro.timezone} />
      )}
      {isLoading ? (
        <ListSkeleton label="Carregando bloqueios" />
      ) : isError ? (
        <EmptyState
          icon={AlertTriangle}
          variant="error"
          title="Algo deu errado"
          description="Não foi possível carregar os bloqueios."
          className="!rounded-3xl py-12"
          action={
            <button type="button" onClick={() => refetch()} className={outlinePillCls}>
              Tentar novamente
            </button>
          }
        />
      ) : (blocks ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarOff}
          title="Nenhum bloqueio ativo"
          description="Quando você bloquear um período, ele aparece aqui e os horários somem da página pública."
          className="!rounded-3xl py-12"
          action={
            !readOnly ? (
              <button type="button" onClick={() => setShowForm(true)} className={solidPillCls}>
                <Plus className="h-4 w-4" /> Novo bloqueio
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-3">
          {(blocks ?? []).map((b) => (
            <li key={b.id} className={cn(surfaceCls, "flex items-center gap-3 p-3 sm:p-4")}>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                <CalendarOff aria-hidden className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold tabular-nums text-foreground">
                  {new Date(b.starts_at).toLocaleString("pt-BR")} →{" "}
                  {new Date(b.ends_at).toLocaleString("pt-BR")}
                </p>
                {b.reason && (
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">{b.reason}</p>
                )}
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => remove.mutate(b.id)}
                  aria-label="Excluir bloqueio"
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function HorariosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [addingWeekday, setAddingWeekday] = useState<number | null>(null);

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
      toast.success("Horário adicionado.");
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
  });

  const openDays = new Set((rows ?? []).map((r) => r.weekday)).size;

  if (isLoading) return <ListSkeleton rows={5} label="Carregando horários" />;
  if (isError) {
    return (
      <EmptyState
        icon={AlertTriangle}
        variant="error"
        title="Algo deu errado"
        description="Não foi possível carregar os horários de funcionamento."
        className="!rounded-3xl py-12"
        action={
          <button type="button" onClick={() => refetch()} className={outlinePillCls}>
            Tentar novamente
          </button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {readOnly && <ReadOnlyNotice />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 max-w-xl flex-1 text-sm leading-relaxed text-muted-foreground">
          Defina os horários de funcionamento por dia. Você pode adicionar mais de uma faixa por dia
          (ex: manhã e tarde).
        </p>
        <MetaPill tone={openDays > 0 ? "active" : "inactive"} className="px-3 py-1.5 text-xs">
          {openDays} de 7 dias com horários
        </MetaPill>
      </div>

      <div className={cn(surfaceCls, "divide-y divide-border overflow-hidden")}>
        {WEEKDAYS_PT.map((label, wd) => {
          const dayRows = (rows ?? []).filter((r) => r.weekday === wd);
          const adding = addingWeekday === wd;
          return (
            <div
              key={wd}
              className={cn("p-4 sm:px-5", dayRows.length === 0 && !adding && "bg-muted/40")}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex items-center justify-between gap-2 sm:w-40 sm:shrink-0">
                  <h4 className="text-sm font-semibold tracking-tight text-foreground">{label}</h4>
                  {dayRows.length === 0 && !adding ? (
                    <MetaPill tone="inactive">Fechado</MetaPill>
                  ) : (
                    <MetaPill tone="active" className="sm:hidden">
                      Aberto
                    </MetaPill>
                  )}
                </div>

                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                  {dayRows.map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3.5 pr-1 text-sm"
                    >
                      <span className="truncate font-semibold tabular-nums tracking-tight text-foreground">
                        {r.start_time.slice(0, 5)}–{r.end_time.slice(0, 5)}
                      </span>
                      {!readOnly && (
                        <button
                          onClick={() => remove.mutate(r.id)}
                          aria-label={`Remover faixa das ${r.start_time.slice(0, 5)}`}
                          className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  ))}
                  {dayRows.length === 0 && !adding && (
                    <span className="text-xs text-muted-foreground">Sem horário definido</span>
                  )}
                </div>

                <div className="sm:shrink-0">
                  {!adding && !readOnly && (
                    <button
                      type="button"
                      onClick={() => setAddingWeekday(wd)}
                      className={cn(outlinePillCls, "w-full sm:w-auto")}
                    >
                      <Plus className="h-4 w-4" /> Adicionar
                    </button>
                  )}
                </div>
              </div>

              {adding && !readOnly && (
                <TimeRangeForm
                  onCancel={() => setAddingWeekday(null)}
                  onSave={(s, e) => {
                    add.mutate({ weekday: wd, start_time: s, end_time: e });
                    setAddingWeekday(null);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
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
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-3xl border border-border bg-muted/50 p-3">
      <input
        type="time"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        aria-label="Início"
        className="min-h-[44px] min-w-0 flex-1 rounded-full border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
      />
      <span className="text-muted-foreground">–</span>
      <input
        type="time"
        value={end}
        onChange={(e) => setEnd(e.target.value)}
        aria-label="Fim"
        className="min-h-[44px] min-w-0 flex-1 rounded-full border border-border bg-card px-3.5 text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:flex-none"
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
        className={cn(solidPillCls, "px-4")}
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
      <button disabled={saving} className={cn(solidPillCls, "w-full sm:col-span-2")}>
        {saving ? "Salvando..." : "Adicionar bloqueio"}
      </button>
    </form>
  );
}
