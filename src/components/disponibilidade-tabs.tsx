import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { WEEKDAYS_PT } from "@/lib/booking";
import { Check, Plus, Trash2, X } from "lucide-react";
import {
  assertDeleted,
  inputCls,
  ReadOnlyNotice,
  zonedLocalToIso,
  type Pro,
} from "@/components/catalogo-shared";

type Block = { id: string; starts_at: string; ends_at: string; reason: string | null };
type HorarioRow = { id: string; weekday: number; start_time: string; end_time: string };

export function BloqueiosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);

  const { data: blocks } = useQuery({
    queryKey: ["blocks", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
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
      <p className="text-sm text-muted-foreground">
        Bloqueie períodos em que você não estará disponível (férias, feriados, imprevistos).
      </p>
      {!readOnly && (
        <button
          onClick={() => setShowForm((v) => !v)}
          className="btn-brand inline-flex items-center gap-2"
        >
          <Plus className="h-4 w-4" /> Novo bloqueio
        </button>
      )}
      {showForm && (
        <BlockForm onSubmit={(v) => add.mutate(v)} saving={add.isPending} timeZone={pro.timezone} />
      )}
      <ul className="space-y-2">
        {(blocks ?? []).length === 0 && (
          <li className="text-sm text-muted-foreground">Nenhum bloqueio ativo.</li>
        )}
        {(blocks ?? []).map((b) => (
          <li key={b.id} className="card-elevated p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">
                {new Date(b.starts_at).toLocaleString("pt-BR")} →{" "}
                {new Date(b.ends_at).toLocaleString("pt-BR")}
              </p>
              {b.reason && <p className="text-sm text-muted-foreground truncate">{b.reason}</p>}
            </div>
            {!readOnly && (
              <button
                onClick={() => remove.mutate(b.id)}
                className="text-destructive shrink-0 p-2 min-h-[44px] min-w-[44px] grid place-items-center"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function HorariosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [addingWeekday, setAddingWeekday] = useState<number | null>(null);

  const { data: rows } = useQuery({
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground max-w-xl">
          Defina os horários de funcionamento por dia. Você pode adicionar mais de uma faixa por dia
          (ex: manhã e tarde).
        </p>
        <span className="badge-pill">
          <span
            className={`h-2 w-2 rounded-full ${openDays > 0 ? "bg-success" : "bg-muted-foreground"}`}
          />
          {openDays} de 7 dias com horários
        </span>
      </div>

      <div className="card-elevated divide-y divide-border overflow-hidden">
        {WEEKDAYS_PT.map((label, wd) => {
          const dayRows = (rows ?? []).filter((r) => r.weekday === wd);
          const adding = addingWeekday === wd;
          return (
            <div key={wd} className="p-4 sm:px-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex items-center justify-between gap-2 sm:w-36 sm:shrink-0">
                  <h4 className="text-sm font-bold tracking-tight">{label}</h4>
                  {dayRows.length === 0 && !adding && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                      Fechado
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                  {dayRows.map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 pl-3 pr-1.5 py-1.5 text-sm shadow-sm"
                    >
                      <span className="font-mono font-semibold tracking-tight">
                        {r.start_time.slice(0, 5)}–{r.end_time.slice(0, 5)}
                      </span>
                      {!readOnly && (
                        <button
                          onClick={() => remove.mutate(r.id)}
                          aria-label={`Remover faixa das ${r.start_time.slice(0, 5)}`}
                          className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  ))}
                  {dayRows.length === 0 && !adding && (
                    <span className="text-xs italic text-muted-foreground">
                      Sem horário definido
                    </span>
                  )}
                </div>

                <div className="sm:shrink-0">
                  {!adding && !readOnly && (
                    <button
                      onClick={() => setAddingWeekday(wd)}
                      className="btn-outline-brand inline-flex items-center justify-center gap-1 text-sm !py-2 !min-h-[40px] w-full sm:w-auto"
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
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface/60 p-2.5">
      <input
        type="time"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        aria-label="Início"
        className="min-h-[44px] rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
      />
      <span className="text-muted-foreground">–</span>
      <input
        type="time"
        value={end}
        onChange={(e) => setEnd(e.target.value)}
        aria-label="Fim"
        className="min-h-[44px] rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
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
        className="btn-brand inline-flex items-center gap-1.5 !py-2 !px-4 text-sm !min-h-[44px]"
      >
        <Check className="h-4 w-4" /> Salvar
      </button>
      <button
        onClick={onCancel}
        className="text-sm text-muted-foreground min-h-[40px] px-2 hover:text-foreground"
      >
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
      className="card-elevated p-4 grid gap-3 sm:grid-cols-2"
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
      <button disabled={saving} className="btn-brand sm:col-span-2 disabled:opacity-60">
        {saving ? "Salvando..." : "Adicionar bloqueio"}
      </button>
    </form>
  );
}
