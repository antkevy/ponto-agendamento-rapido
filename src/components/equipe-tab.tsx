import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { preparedRpc } from "@/lib/untyped-db";
import { assertRowsAffected } from "@/lib/update-result";
import { WEEKDAYS_PT } from "@/lib/booking";
import { displayServiceName } from "@/lib/display-name";
import { agruparDiasIdenticos, ordenarFaixas, pausasDoDia, rotuloGrupoDias } from "@/lib/pausa";
import { HorarioForm, type EditandoHorario } from "@/components/disponibilidade-tabs";
import { optimizedImageUrl } from "@/lib/image";
import { ImageUpload } from "@/components/image-upload";
import { Modal } from "@/components/modal";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import {
  AlertTriangle,
  CalendarOff,
  Check,
  ChevronRight,
  Coffee,
  Pencil,
  Plus,
  Power,
  SearchX,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useSaasStatus } from "@/hooks/use-saas-status";
import { canAddEmployee } from "@/lib/saas-entitlement";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import {
  assertDeleted,
  InitialBadge,
  inputCls,
  ListSkeleton,
  MetaPill,
  outlinePillCls,
  ReadOnlyNotice,
  SearchPill,
  solidPillCls,
  surfaceCls,
  zonedLocalToIso,
  type Pro,
} from "@/components/catalogo-shared";

type Employee = { id: string; name: string; photo_url: string | null; is_active: boolean };
type EmployeeService = { id: string; name: string };
type EmployeeAvailRow = { id: string; weekday: number; start_time: string; end_time: string };
type EmployeeBlockRow = { id: string; starts_at: string; ends_at: string; reason: string | null };

export function FuncionariosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Employee | null>(null);
  const [editorTab, setEditorTab] = useState<"data" | "services" | "hours" | "blocks">("data");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const { askConfirm, confirmDialog } = useConfirmDialog();

  const {
    data: employees,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["employees", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.funcionarios)
        .select("id, name, photo_url, is_active")
        .eq("professional_id", pro.id)
        .order("created_at");
      if (error) throw error;
      return data as Employee[];
    },
  });

  // Resumo real de serviços por pessoa para o subtítulo do card
  // (conceito: "Barbeiro · Degradê, Barba" — sem papel inventado,
  // mostramos só os serviços vinculados de verdade).
  const employeeIds = (employees ?? []).map((e) => e.id);
  const {
    data: linkedServices,
    isPending: linkedServicesPending,
    isError: linkedServicesError,
  } = useQuery({
    queryKey: ["employee-services-summary", pro.id, employeeIds.join(",")],
    enabled: !!pro.id && (employees ?? []).length > 0,
    queryFn: async () => {
      const ids = (employees ?? []).map((e) => e.id);
      const [linksRes, servicesRes] = await Promise.all([
        supabase
          .from(db.servicosFuncionario)
          .select("employee_id, service_id")
          .in("employee_id", ids),
        supabase
          .from(db.servicos)
          .select("id, name")
          .eq("professional_id", pro.id)
          .eq("is_active", true),
      ]);
      // Erro não é "sem serviços": propagar para a UI não afirmar o
      // contrário do editor (ex.: 9 vinculados) quando a consulta falha.
      if (linksRes.error) throw linksRes.error;
      if (servicesRes.error) throw servicesRes.error;
      const byEmployee = new Map<string, string[]>();
      const names = new Map(
        (servicesRes.data ?? []).map((svc) => [svc.id, displayServiceName(svc.name)]),
      );
      for (const link of linksRes.data ?? []) {
        const name = names.get(link.service_id);
        if (!name) continue;
        byEmployee.set(link.employee_id, [...(byEmployee.get(link.employee_id) ?? []), name]);
      }
      return byEmployee;
    },
  });

  const create = useMutation({
    mutationFn: async (v: { name: string; photo_url: string | null }) => {
      const { error } = await supabase
        .from(db.funcionarios)
        .insert({ professional_id: pro.id, name: v.name, photo_url: v.photo_url });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employees"] });
      setCreating(false);
      toast.success("Pessoa adicionada.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggle = useMutation({
    mutationFn: async (e: Employee) => {
      assertRowsAffected(
        await supabase
          .from(db.funcionarios)
          .update({ is_active: !e.is_active })
          .eq("id", e.id)
          .eq("professional_id", pro.id)
          .select("id"),
        1,
        "Não foi possível atualizar a pessoa. Recarregue a página.",
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await supabase
        .from(db.funcionarios)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o funcionário");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employees"] });
      toast.success("Removido.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Funcionários ilimitados nos dois planos (canAddEmployee sempre ok).
  const { data: saas } = useSaasStatus();
  const employeeLimit = canAddEmployee(saas?.subscription.planSlug, (employees ?? []).length);
  const tryCreate = () => {
    if (saas && !employeeLimit.ok) {
      toast.error(employeeLimit.message);
      return;
    }
    setCreating(true);
  };

  const visible = (employees ?? []).filter((e) =>
    e.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      {(employees ?? []).length > 6 && (
        <SearchPill
          value={search}
          onChange={setSearch}
          placeholder="Buscar pessoa..."
          label="Buscar pessoa"
          className="w-full sm:max-w-sm"
        />
      )}

      {isLoading ? (
        <ListSkeleton label="Carregando funcionários" />
      ) : isError ? (
        <EmptyState
          icon={AlertTriangle}
          variant="error"
          title="Algo deu errado"
          description="Não foi possível carregar a equipe."
          className="!rounded-[18px] py-12"
          action={
            <button type="button" onClick={() => refetch()} className={outlinePillCls}>
              Tentar novamente
            </button>
          }
        />
      ) : (employees ?? []).length === 0 ? (
        <EmptyState
          icon={Users}
          title="Nenhuma pessoa ainda"
          description="Adicione a primeira pessoa da equipe para vincular serviços, horários próprios e bloqueios."
          className="!rounded-[18px] py-12"
          action={
            !readOnly ? (
              <button type="button" onClick={tryCreate} className={solidPillCls}>
                <Plus className="h-4 w-4" /> Adicionar pessoa
              </button>
            ) : undefined
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="Nada encontrado"
          description={`Nenhuma pessoa corresponde a "${search.trim()}".`}
          className="!rounded-[18px] py-12"
          action={
            <button type="button" onClick={() => setSearch("")} className={outlinePillCls}>
              Limpar busca
            </button>
          }
        />
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            {visible.map((e, i) => {
              const services = linkedServices?.get(e.id) ?? [];
              const servicesLabel = linkedServicesPending
                ? "Carregando serviços…"
                : linkedServicesError
                  ? "Serviços não carregados"
                  : services.length > 0
                    ? services.join(", ")
                    : "Sem serviços vinculados";
              const subtitle = !e.is_active ? `Inativo · ${servicesLabel}` : servicesLabel;
              return (
                <div
                  key={e.id}
                  /* Card inteiro clicável abre o editor; os botões de
                     ação param a propagação. O cabeçalho também é um
                     botão de verdade para teclado/leitor de tela. */
                  onClick={
                    readOnly
                      ? undefined
                      : () => {
                          setEditorTab("data");
                          setEditing(e);
                        }
                  }
                  className={cn(
                    surfaceCls,
                    "flex min-w-0 flex-col gap-2 !rounded-[18px] p-4",
                    !readOnly && "cursor-pointer transition-colors hover:bg-muted/50",
                    !e.is_active && "opacity-70",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={(event) => {
                        event.stopPropagation();
                        setEditorTab("data");
                        setEditing(e);
                      }}
                      aria-label={readOnly ? e.name : `Editar ${e.name}`}
                      className="flex min-w-0 flex-1 items-center gap-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                    >
                      {e.photo_url ? (
                        <img
                          src={optimizedImageUrl(e.photo_url, 128) ?? e.photo_url}
                          alt=""
                          loading={i < 8 ? "eager" : "lazy"}
                          decoding="async"
                          className="h-12 w-12 shrink-0 rounded-full border border-border bg-muted object-cover"
                        />
                      ) : (
                        <InitialBadge
                          name={e.name}
                          className="aspect-square h-12 w-12 flex-none shrink-0 rounded-full border-0 bg-medal/15 text-medal"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[16px] font-semibold text-foreground">
                          {e.name}
                        </p>
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">{subtitle}</p>
                      </div>
                    </button>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setEditorTab("data");
                          setEditing(e);
                        }}
                        aria-label={`Editar ${e.name}`}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    )}
                  </div>
                  {!readOnly && (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          toggle.mutate(e);
                        }}
                        aria-label={e.is_active ? `Desativar ${e.name}` : `Ativar ${e.name}`}
                        title={e.is_active ? "Desativar" : "Ativar"}
                        disabled={toggle.isPending}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
                      >
                        <Power className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={remove.isPending}
                        onClick={(event) => {
                          event.stopPropagation();
                          askConfirm({
                            title: `Excluir ${e.name}?`,
                            description:
                              "Os agendamentos passados dele serão preservados. Ele sai da equipe e da página pública.",
                            confirmLabel: "Excluir pessoa",
                            onConfirm: () => remove.mutate(e.id),
                          });
                        }}
                        aria-label={`Excluir ${e.name}`}
                        title="Excluir"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setEditorTab("hours");
                          setEditing(e);
                        }}
                        className="ml-auto inline-flex min-h-[44px] shrink-0 items-center px-2 text-sm font-semibold text-medal underline underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Horários próprios
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {!readOnly && (
            <button
              type="button"
              onClick={tryCreate}
              className="panel-btn flex min-h-[56px] w-full items-center justify-center gap-2 border border-border bg-card px-5 text-[15px] font-semibold text-foreground shadow-[var(--shadow-card)] transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" /> Adicionar pessoa
            </button>
          )}
        </>
      )}

      {creating && (
        <Modal onClose={() => setCreating(false)}>
          <NewEmployeeForm onSubmit={(v) => create.mutate(v)} saving={create.isPending} />
        </Modal>
      )}
      {confirmDialog}
      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <EmployeeEditor
            employee={editing}
            initialTab={editorTab}
            onClose={() => setEditing(null)}
          />
        </Modal>
      )}
    </>
  );
}

function NewEmployeeForm({
  onSubmit,
  saving,
}: {
  onSubmit: (v: { name: string; photo_url: string | null }) => void;
  saving: boolean;
}) {
  const [name, setName] = useState("");
  const [photo, setPhoto] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ name: name.trim(), photo_url: photo.trim() || null });
      }}
      className="space-y-4"
    >
      <div>
        <h2 className="text-xl font-bold tracking-tight text-foreground">Adicionar pessoa</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Depois de adicionar, vincule os serviços, horários e bloqueios dele na edição.
        </p>
      </div>
      <label className="block">
        <span className="text-sm font-medium">Nome</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome da pessoa"
          className={inputCls}
        />
      </label>
      <ImageUpload
        value={photo}
        onChange={setPhoto}
        label="Foto (opcional)"
        shape="circle"
        folder="employees"
      />
      <button
        disabled={saving}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50",
        )}
      >
        {saving ? "Salvando..." : "Adicionar pessoa"}
      </button>
    </form>
  );
}

function EmployeeEditor({
  employee,
  initialTab = "data",
  onClose,
}: {
  employee: Employee;
  initialTab?: "data" | "services" | "hours" | "blocks";
  onClose: () => void;
}) {
  const [tab, setTab] = useState(initialTab);
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex min-w-0 items-center gap-3">
        {employee.photo_url ? (
          <img
            src={optimizedImageUrl(employee.photo_url, 128) ?? employee.photo_url}
            alt=""
            loading="eager"
            decoding="async"
            className="h-12 w-12 shrink-0 rounded-full border border-border bg-muted object-cover"
          />
        ) : (
          <InitialBadge
            name={employee.name}
            className="aspect-square h-12 w-12 flex-none shrink-0 rounded-full"
          />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-bold tracking-tight text-foreground">
            {employee.name}
          </h2>
          <div className="mt-1">
            <MetaPill tone={employee.is_active ? "active" : "inactive"}>
              {employee.is_active ? "Ativo" : "Inativo"}
            </MetaPill>
          </div>
        </div>
      </div>
      <div className="relative min-w-0">
        <div
          role="tablist"
          aria-label="Seções do funcionário"
          className="flex snap-x gap-0.5 overflow-x-auto scroll-px-2 rounded-full border border-border bg-card p-1 pr-11 shadow-[var(--shadow-card)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {(
            [
              ["data", "Dados"],
              ["services", "Serviços"],
              ["hours", "Horários próprios"],
              ["blocks", "Bloqueios"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              data-selected={tab === k || undefined}
              className="min-h-[44px] shrink-0 snap-start whitespace-nowrap rounded-full px-3.5 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-medal data-[selected]:text-medal-foreground data-[selected]:hover:text-medal-foreground"
            >
              {l}
            </button>
          ))}
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 flex w-11 items-center justify-end rounded-r-full bg-gradient-to-l from-card via-card/85 to-transparent pr-1.5"
        >
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </span>
      </div>
      {tab === "data" && <DataTab employee={employee} onSaved={onClose} />}
      {tab === "services" && <EmployeeServicesTab employee={employee} />}
      {tab === "hours" && <EmployeeHoursTab employee={employee} />}
      {tab === "blocks" && <EmployeeBlocksTab employee={employee} />}
    </div>
  );
}

function DataTab({ employee, onSaved }: { employee: Employee; onSaved: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(employee.name);
  const [photo, setPhoto] = useState(employee.photo_url ?? "");
  const save = useMutation({
    mutationFn: async () => {
      assertRowsAffected(
        await supabase
          .from(db.funcionarios)
          .update({ name: name.trim(), photo_url: photo.trim() || null })
          .eq("id", employee.id)
          .select("id"),
        1,
        "Não foi possível salvar. Recarregue a página.",
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employees"] });
      toast.success("Salvo!");
      onSaved();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-4"
    >
      <label className="block">
        <span className="text-sm font-medium">Nome</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome da pessoa"
          className={inputCls}
        />
      </label>
      <ImageUpload
        value={photo}
        onChange={setPhoto}
        label="Foto"
        shape="circle"
        folder="employees"
      />

      <button
        disabled={save.isPending}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50",
        )}
      >
        {save.isPending ? "Salvando..." : "Salvar dados"}
      </button>
    </form>
  );
}

function EmployeeServicesTab({ employee }: { employee: Employee }) {
  const { data: pro } = useMyProfessional();
  const [search, setSearch] = useState("");
  const qc = useQueryClient();
  const {
    data: services,
    isLoading: servicesLoading,
    isError: servicesError,
    refetch: refetchServices,
  } = useQuery({
    queryKey: ["services-for-emp", pro?.id],
    enabled: !!pro?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id, name")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as EmployeeService[];
    },
  });
  const {
    data: linked,
    isLoading: linkedLoading,
    isError: linkedError,
    refetch: refetchLinked,
  } = useQuery({
    queryKey: ["employee-services", employee.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicosFuncionario)
        .select("service_id")
        .eq("employee_id", employee.id);
      if (error) throw error;
      return new Set((data ?? []).map((r: { service_id: string }) => r.service_id));
    },
  });

  const toggle = useMutation({
    mutationFn: async ({ serviceId, checked }: { serviceId: string; checked: boolean }) => {
      if (checked) {
        // Upsert idempotente: vínculo já existente não é erro para o usuário.
        const { error } = await supabase
          .from(db.servicosFuncionario)
          .upsert(
            { employee_id: employee.id, service_id: serviceId },
            { onConflict: "employee_id,service_id", ignoreDuplicates: true },
          );
        if (error) throw new Error("Não foi possível atribuir o serviço. Tente novamente.");
      } else {
        const { data: deleted, error } = await supabase
          .from(db.servicosFuncionario)
          .delete()
          .eq("employee_id", employee.id)
          .eq("service_id", serviceId)
          .select("service_id");
        if (error) throw new Error("Não foi possível remover o serviço. Tente novamente.");
        assertDeleted(deleted, "o vínculo do serviço");
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employee-services", employee.id] });
      qc.invalidateQueries({ queryKey: ["employee-services-summary"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const linkedCount = (services ?? []).filter((svc) => linked?.has(svc.id)).length;
  const visibleServices = (services ?? []).filter((svc) =>
    svc.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm leading-relaxed text-muted-foreground">
          Selecione quais serviços {employee.name} realiza. Cada toque salva na hora, sem botão de
          salvar.
        </p>
        {(services ?? []).length > 0 && (
          <MetaPill className="px-3 py-1.5 text-xs">
            {linkedCount} de {(services ?? []).length} vinculados
          </MetaPill>
        )}
      </div>
      {servicesLoading || linkedLoading ? (
        <ListSkeleton rows={4} label="Carregando serviços do funcionário" />
      ) : servicesError || linkedError ? (
        <EmptyState
          icon={AlertTriangle}
          variant="error"
          title="Algo deu errado"
          description="Não foi possível carregar os serviços vinculados."
          className="!rounded-[18px] py-10"
          action={
            <button
              type="button"
              onClick={() => {
                void refetchServices();
                void refetchLinked();
              }}
              className={outlinePillCls}
            >
              Tentar novamente
            </button>
          }
        />
      ) : (services ?? []).length === 0 ? (
        <EmptyState
          icon={Users}
          title="Nenhum serviço cadastrado"
          description="Cadastre serviços primeiro no Catálogo para poder vincular à equipe."
          className="!rounded-[18px] py-10"
        />
      ) : (
        <>
          {(services ?? []).length > 6 && (
            <SearchPill
              value={search}
              onChange={setSearch}
              placeholder="Buscar serviço..."
              label="Buscar serviço"
              className="mb-3 w-full sm:max-w-none"
            />
          )}
          {visibleServices.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="Nada encontrado"
              description={`Nenhum serviço corresponde a "${search.trim()}".`}
              className="!rounded-[18px] py-10"
              action={
                <button type="button" onClick={() => setSearch("")} className={outlinePillCls}>
                  Limpar busca
                </button>
              }
            />
          ) : (
            <ul className="grid max-h-[52vh] gap-2 overflow-y-auto pr-0.5">
              {visibleServices.map((svc) => {
                const checked = linked?.has(svc.id) ?? false;
                return (
                  <li key={svc.id} className="min-w-0">
                    <label
                      className={cn(
                        "flex min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-2 transition-colors duration-150 hover:bg-muted",
                        checked && "border-medal bg-medal/[0.06] hover:bg-medal/[0.06]",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={toggle.isPending}
                        onChange={(e) =>
                          toggle.mutate({ serviceId: svc.id, checked: e.target.checked })
                        }
                        className="h-5 w-5 shrink-0 accent-medal"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                        {svc.name}
                      </span>
                      {checked && (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-medal text-medal-foreground">
                          <Check aria-hidden className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function EmployeeHoursTab({ employee }: { employee: Employee }) {
  const qc = useQueryClient();
  const [addingWeekday, setAddingWeekday] = useState<number | null>(null);
  const [editing, setEditing] = useState<EditandoHorario | null>(null);
  /* Grupos de dias idênticos expandidos para edição dia a dia
     (chave = primeiro dia do grupo). */
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<number>>(new Set());
  const {
    data: rows,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["employee-availability", employee.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.disponibilidadeFuncionario)
        .select("id, weekday, start_time, end_time")
        .eq("employee_id", employee.id)
        .order("weekday")
        .order("start_time");
      if (error) throw error;
      return data as EmployeeAvailRow[];
    },
  });

  /*
   * Criar/editar horário próprio com a pausa como opção do mesmo
   * formulário de Horários (HorarioForm): o salvar grava 1 faixa, ou
   * 2 com o vão da pausa — sem etapa separada. Sem pausa aqui, quem
   * tem faixa própria 08–18 continuaria recebendo agendamento no
   * almoço da loja, porque a disponibilidade própria substitui a do
   * negócio.
   */
  const add = useMutation({
    mutationFn: async (v: {
      weekday: number;
      faixas: Array<{ start_time: string; end_time: string }>;
    }) => {
      const { error } = await supabase
        .from(db.disponibilidadeFuncionario)
        .insert(v.faixas.map((f) => ({ employee_id: employee.id, weekday: v.weekday, ...f })));
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employee-availability", employee.id] });
      setAddingWeekday(null);
      toast.success("Horário salvo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  /* Editar substitui a(s) faixa(s) antiga(s): insere as novas antes
     de apagar as antigas, com rollback da inserção se o delete
     falhar — erro no meio nunca deixa o dia sem horário próprio. */
  const edit = useMutation({
    mutationFn: async (v: {
      weekday: number;
      ids: string[];
      faixas: Array<{ start_time: string; end_time: string }>;
    }) => {
      const { data: inserted, error } = await supabase
        .from(db.disponibilidadeFuncionario)
        .insert(v.faixas.map((f) => ({ employee_id: employee.id, weekday: v.weekday, ...f })))
        .select("id");
      if (error) throw error;
      const insertedIds = ((inserted ?? []) as Array<{ id: string }>).map((r) => r.id);
      const { data: deleted, error: deleteError } = await supabase
        .from(db.disponibilidadeFuncionario)
        .delete()
        .in("id", v.ids)
        .eq("employee_id", employee.id)
        .select("id");
      if (deleteError || !deleted || deleted.length !== v.ids.length) {
        if (insertedIds.length > 0) {
          await supabase
            .from(db.disponibilidadeFuncionario)
            .delete()
            .in("id", insertedIds)
            .eq("employee_id", employee.id);
        }
        if (deleteError) throw deleteError;
        throw new Error("Não foi possível editar o horário. Tente novamente.");
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employee-availability", employee.id] });
      setEditing(null);
      toast.success("Horário salvo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await supabase
        .from(db.disponibilidadeFuncionario)
        .delete()
        .eq("id", id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o horário");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employee-availability", employee.id] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const removePausa = useMutation({
    mutationFn: async (v: { antesId: string; depoisId: string; novoFim: string }) => {
      assertRowsAffected(
        await supabase
          .from(db.disponibilidadeFuncionario)
          .update({ end_time: v.novoFim })
          .eq("id", v.antesId)
          .eq("employee_id", employee.id)
          .select("id"),
        1,
        "Não foi possível remover a pausa. Recarregue a página.",
      );
      const { data: deleted, error: deleteError } = await supabase
        .from(db.disponibilidadeFuncionario)
        .delete()
        .eq("id", v.depoisId)
        .eq("employee_id", employee.id)
        .select("id");
      if (deleteError) throw deleteError;
      assertDeleted(deleted, "a faixa depois da pausa");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employee-availability", employee.id] });
      toast.success("Pausa removida.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <ListSkeleton rows={4} label="Carregando horários do funcionário" />;
  if (isError) {
    return (
      <EmptyState
        icon={AlertTriangle}
        variant="error"
        title="Algo deu errado"
        description="Não foi possível carregar os horários do funcionário."
        className="!rounded-[18px] py-10"
        action={
          <button type="button" onClick={() => refetch()} className={outlinePillCls}>
            Tentar novamente
          </button>
        }
      />
    );
  }

  /* Agrupa dias consecutivos (seg→dom, domingo incluído) com faixas
     idênticas — inclusive todos sem horário próprio: seg–sáb iguais
     + domingo igual é um grupo só ("Todos os dias"). Editar expande
     o grupo e cada dia, domingo incluído, volta a ter formulário e
     faixas editáveis/removíveis próprios. */
  const groups = agruparDiasIdenticos(rows ?? []);

  const renderDay = (wd: number) => {
    const label = WEEKDAYS_PT[wd];
    const day = ordenarFaixas((rows ?? []).filter((r) => r.weekday === wd));
    const pausas = pausasDoDia(day);
    const adding = addingWeekday === wd;
    const editingDay = editing?.weekday === wd ? editing : null;
    /* Editar abre o mesmo formulário de criar, preenchido; faixa
       vizinha de uma pausa edita o expediente inteiro com a pausa já
       selecionada. */
    const startEditing = (r: EmployeeAvailRow) => {
      const pausa = pausas.find((p) => p.antes.id === r.id || p.depois.id === r.id);
      setAddingWeekday(null);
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
      <div key={wd} className={cn(surfaceCls, "p-3.5 sm:p-4", day.length === 0 && "bg-muted/40")}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h4 className="text-sm font-semibold text-foreground">{label}</h4>
            <MetaPill tone={day.length > 0 ? "active" : "inactive"}>
              {day.length > 0 ? "Horário próprio" : "Horário geral"}
            </MetaPill>
          </div>
        </div>
        {day.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Usando o horário geral do negócio neste dia.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {day.map((r) => (
              <li
                key={r.id}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3.5 pr-1 text-sm"
              >
                <span className="truncate font-semibold tabular-nums text-foreground">
                  {r.start_time.slice(0, 5)}–{r.end_time.slice(0, 5)}
                </span>
                <button
                  type="button"
                  onClick={() => startEditing(r)}
                  aria-label={`Editar horário das ${r.start_time.slice(0, 5)} de ${label}`}
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove.mutate(r.id)}
                  aria-label={`Remover faixa das ${r.start_time.slice(0, 5)}`}
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {pausas.map((pausa) => (
              <li
                key={`${pausa.antes.id}-${pausa.depois.id}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3.5 pr-1 text-sm"
              >
                <Coffee aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-semibold tabular-nums text-muted-foreground">
                  Pausa {pausa.inicio}–{pausa.fim}
                </span>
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
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {!adding && !editingDay && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setAddingWeekday(wd)} className={outlinePillCls}>
              <Plus className="h-4 w-4" />{" "}
              {day.length > 0 ? "Adicionar outra faixa" : "Adicionar horário"}
            </button>
          </div>
        )}
        {adding && (
          <HorarioForm
            saving={add.isPending}
            onCancel={() => setAddingWeekday(null)}
            onSave={(faixas) => add.mutate({ weekday: wd, faixas })}
          />
        )}
        {editingDay && (
          <HorarioForm
            key={editingDay.ids.join("-")}
            initial={editingDay}
            saving={edit.isPending}
            onCancel={() => setEditing(null)}
            onSave={(faixas) => edit.mutate({ weekday: wd, ids: editingDay.ids, faixas })}
          />
        )}
      </div>
    );
  };

  return (
    <div className="max-h-[60vh] min-w-0 space-y-3 overflow-y-auto pr-0.5">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Horário próprio de {employee.name}. Dia sem faixa usa o horário geral do negócio, não é
        folga. Para folga ou férias, use a aba Bloqueios.
      </p>
      {groups.map((days) => {
        if (days.length === 1) return renderDay(days[0]);
        const key = days[0];
        const expanded =
          expandedGroups.has(key) ||
          (addingWeekday !== null && days.includes(addingWeekday)) ||
          (editing !== null && days.includes(editing.weekday));
        const dayRows = ordenarFaixas((rows ?? []).filter((r) => r.weekday === key));
        return (
          <div
            key={key}
            className={cn(surfaceCls, "p-3.5 sm:p-4", dayRows.length === 0 && "bg-muted/40")}
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-foreground">
                    {rotuloGrupoDias(days, WEEKDAYS_PT)}
                  </h4>
                  <MetaPill tone={dayRows.length > 0 ? "active" : "inactive"}>
                    {dayRows.length > 0 ? "Horário próprio" : "Horário geral"}
                  </MetaPill>
                </div>
                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                  {dayRows.length === 0
                    ? "Usando o horário geral do negócio nesses dias."
                    : [
                        ...dayRows.map(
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
                {expanded ? "Recolher" : "Editar dias"}
                <ChevronRight
                  className={cn(
                    "h-4 w-4 transition-transform duration-150",
                    expanded && "rotate-90",
                  )}
                />
              </button>
            </div>
            {expanded && (
              <div className="mt-3 grid gap-2.5 border-t border-border pt-3">
                {days.map((wd) => renderDay(wd))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EmployeeBlocksTab({ employee }: { employee: Employee }) {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const { askConfirm, confirmDialog } = useConfirmDialog();

  const {
    data: blocks,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["employee-blocks", employee.id],
    queryFn: async () => {
      const rpc = await preparedRpc<EmployeeBlockRow[]>("get_my_employee_bloqueios", {
        p_employee_id: employee.id,
      });
      if (!rpc.error) return rpc.data as EmployeeBlockRow[];
      const { data, error } = await supabase
        .from(db.bloqueiosFuncionario)
        .select("id, starts_at, ends_at, reason")
        .eq("employee_id", employee.id)
        .order("starts_at");
      if (error) throw error;
      return data as EmployeeBlockRow[];
    },
  });

  const add = useMutation({
    mutationFn: async () => {
      if (!start || !end) throw new Error("Preencha início e fim.");
      if (end <= start) throw new Error("O fim do bloqueio deve ser depois do início.");
      const { error } = await supabase.from(db.bloqueiosFuncionario).insert({
        employee_id: employee.id,
        starts_at: zonedLocalToIso(start, pro?.timezone),
        ends_at: zonedLocalToIso(end, pro?.timezone),
        reason: reason || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employee-blocks", employee.id] });
      setStart("");
      setEnd("");
      setReason("");
      toast.success("Bloqueio adicionado.");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await supabase
        .from(db.bloqueiosFuncionario)
        .delete()
        .eq("id", id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o bloqueio");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employee-blocks", employee.id] }),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="max-h-[60vh] min-w-0 space-y-3 overflow-y-auto pr-0.5">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Folgas, férias e imprevistos de {employee.name}: nesses períodos ele não recebe
        agendamentos.
      </p>
      {isLoading ? (
        <ListSkeleton rows={2} label="Carregando bloqueios do funcionário" />
      ) : isError ? (
        <EmptyState
          icon={AlertTriangle}
          variant="error"
          title="Algo deu errado"
          description="Não foi possível carregar os bloqueios do funcionário."
          className="!rounded-[18px] py-10"
          action={
            <button type="button" onClick={() => refetch()} className={outlinePillCls}>
              Tentar novamente
            </button>
          }
        />
      ) : (blocks ?? []).length === 0 ? (
        <EmptyState
          icon={CalendarOff}
          title="Nenhum bloqueio"
          description="Bloqueios próprios deste funcionário aparecem aqui."
          className="!rounded-[18px] py-10"
        />
      ) : (
        <ul className="grid gap-2">
          {(blocks ?? []).map((b) => (
            <li key={b.id} className={cn(surfaceCls, "flex items-center gap-3 p-3 sm:p-4")}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                <CalendarOff aria-hidden className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug tabular-nums text-foreground">
                  {new Date(b.starts_at).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  →{" "}
                  {new Date(b.ends_at).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                {b.reason && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{b.reason}</p>
                )}
              </div>
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() =>
                  askConfirm({
                    title: "Excluir este bloqueio?",
                    description: `${new Date(b.starts_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} → ${new Date(b.ends_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${b.reason ? ` · ${b.reason}` : ""}. O horário volta a ficar disponível.`,
                    confirmLabel: "Excluir bloqueio",
                    onConfirm: () => remove.mutate(b.id),
                  })
                }
                aria-label="Excluir bloqueio"
                className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
        className={cn(surfaceCls, "grid grid-cols-1 gap-3 p-4 min-[420px]:grid-cols-2")}
      >
        <label className="block min-w-0">
          <span className="text-sm font-medium">Início</span>
          <input
            type="datetime-local"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            placeholder="Data e hora de início"
            className={inputCls}
          />
        </label>
        <label className="block min-w-0">
          <span className="text-sm font-medium">Fim</span>
          <input
            type="datetime-local"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            placeholder="Data e hora de fim"
            className={inputCls}
          />
        </label>
        <label className="block min-w-0 min-[420px]:col-span-2">
          <span className="text-sm font-medium">Motivo (opcional)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Férias, feriado..."
            className={inputCls}
          />
        </label>
        <button
          disabled={add.isPending}
          className={cn(
            solidPillCls,
            "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 min-[420px]:col-span-2",
          )}
        >
          {add.isPending ? "Salvando..." : "Adicionar bloqueio"}
        </button>
      </form>
      {confirmDialog}
    </div>
  );
}
