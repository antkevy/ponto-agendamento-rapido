import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { formatBRL } from "@/lib/booking";
import { publishStripePlans } from "@/lib/stripe-api";
import { Button } from "@/components/ui/button";
import { isMissingSchemaError, preparedRpc, untypedFrom } from "@/lib/untyped-db";
import { stockLabel, stockState, validateStockInput } from "@/lib/product-orders";
import { planDraftSchema, type PlanBenefitDraft } from "@/lib/subscription-model";
import { optimizedImageUrl, storagePathFromUrl } from "@/lib/image";
import { imageFileProblem, prepareImageForUpload } from "@/lib/image-file";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { cn } from "@/lib/utils";
import { ViewToggle } from "@/components/view-toggle";
import { CATALOG_VIEWS, type ViewMode } from "@/lib/view-modes";
import { Modal } from "@/components/modal";
import { SheetSelect } from "@/components/sheet-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/empty-state";
import {
  assertDeleted,
  InitialBadge,
  inputCls,
  ListSkeleton,
  MetaPill,
  outlinePillCls,
  pillTabsListCls,
  pillTabsTriggerCls,
  ReadOnlyNotice,
  SearchPill,
  solidPillCls,
  surfaceCls,
  type Pro,
} from "@/components/catalogo-shared";
import {
  AlertTriangle,
  CalendarSync,
  Clock,
  Package,
  Pencil,
  Plus,
  SearchX,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

const CATALOG_TABS = ["servicos", "planos", "produtos"] as const;
type CatalogTab = (typeof CATALOG_TABS)[number];

/*
 * Catálogo é só o que se vende: Serviços, Planos e Produtos. Bloqueios e
 * Horários viraram a tela Disponibilidade (/app/disponibilidade) e
 * Funcionários virou Equipe (/app/equipe). A rota /app/servicos continua a
 * mesma para nenhum link quebrar; ?tab= antigo de bloqueio/horário/
 * funcionário redireciona para a tela nova.
 */
export const Route = createFileRoute("/app/servicos")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  beforeLoad: ({ search }) => {
    if (search.tab === "bloqueios" || search.tab === "horarios") {
      throw redirect({ to: "/app/disponibilidade", search: { tab: search.tab } });
    }
    if (search.tab === "funcionarios") {
      throw redirect({ to: "/app/equipe" });
    }
  },
  head: () =>
    privatePageMetadata(
      "Catálogo — Agendaí",
      "Configure serviços, planos de assinatura e produtos do seu estabelecimento no Agendaí.",
    ),
  component: Page,
});

type Service = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  updated_at?: string | null;
};
type Plano = {
  periodicity?: "monthly" | "annually";
  services?: PlanBenefitDraft;
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_url: string | null;
  is_active: boolean;
};
type Produto = {
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_url: string | null;
  is_active: boolean;
  /** null/ausente = migração de estoque não aplicada. */
  stock_quantity?: number | null;
  updated_at?: string | null;
};

/** Converte "123,45" para centavos, rejeitando entrada inválida/parcial. */
function parsePriceBR(value: string): number | null {
  const clean = value.trim().replace(/\s/g, "");
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean.replace(",", ".")) * 100);
}

/** Busca local por nome/descrição, sem nova query. */
function matchesSearch(item: { name: string; description: string | null }, search: string) {
  const term = search.trim().toLowerCase();
  if (!term) return true;
  return `${item.name} ${item.description ?? ""}`.toLowerCase().includes(term);
}

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const activeTab: CatalogTab = (CATALOG_TABS as readonly string[]).includes(tab ?? "")
    ? (tab as CatalogTab)
    : "servicos";

  return (
    <AppShell
      title="Catálogo"
      description="O que você vende: serviços, planos de assinatura e produtos."
    >
      {isLoading ? (
        <div className="space-y-4">
          <div className="skeleton h-[52px] w-full !rounded-full sm:w-96" aria-hidden />
          <ListSkeleton label="Carregando catálogo" />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            void navigate({
              to: "/app/servicos",
              search: { tab: value === "servicos" ? undefined : value },
              replace: true,
            })
          }
          className="w-full"
        >
          <TabsList className={pillTabsListCls}>
            <TabsTrigger value="servicos" className={pillTabsTriggerCls}>
              Serviços
            </TabsTrigger>
            <TabsTrigger value="planos" className={pillTabsTriggerCls}>
              Planos
            </TabsTrigger>
            <TabsTrigger value="produtos" className={pillTabsTriggerCls}>
              Produtos
            </TabsTrigger>
          </TabsList>

          <TabsContent value="servicos" className="space-y-4">
            <ServicosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
          <TabsContent value="planos" className="space-y-4">
            <PlanosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
          <TabsContent value="produtos" className="space-y-4">
            <ProdutosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}

function ServicosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Service> | null>(null);
  const [view, setView] = useState<ViewMode>("list");
  const [search, setSearch] = useState("");

  const {
    data: services,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["services", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("*")
        .eq("professional_id", pro.id)
        .order("created_at");
      if (error) throw error;
      return data as Service[];
    },
  });

  const save = useMutation({
    mutationFn: async ({ image, ...s }: Partial<Service> & { image?: File }) => {
      let image_url = s.image_url ?? null;
      const serviceId = s.id ?? crypto.randomUUID();
      if (image) {
        const problem = imageFileProblem(image);
        if (problem) throw new Error(problem);
        const prepared = await prepareImageForUpload(image, 800);
        const ext = prepared.name.split(".").pop();
        const path = `${pro.user_id}/services/${serviceId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, prepared, {
            upsert: true,
            cacheControl: "31536000",
            contentType: prepared.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
          });
        if (uploadError) throw uploadError;
        const { data: signed, error: signErr } = await supabase.storage
          .from("brand-assets")
          .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
        if (signErr) throw signErr;
        image_url = signed.signedUrl;
      }
      if (s.id) {
        // Concorrência otimista: não sobrescreve em silêncio uma edição feita
        // em outra aba/sessão.
        let query = supabase
          .from(db.servicos)
          .update({
            name: s.name!,
            duration_minutes: s.duration_minutes!,
            price_cents: s.price_cents ?? 0,
            description: s.description ?? null,
            image_url,
            is_active: s.is_active ?? true,
          })
          .eq("id", s.id)
          .eq("professional_id", pro.id);
        if (s.updated_at) query = query.eq("updated_at", s.updated_at);
        const { data: updated, error } = await query.select("id");
        if (error) throw error;
        if (!updated || updated.length === 0) {
          throw new Error("Este serviço foi alterado em outra sessão. Recarregue antes de salvar.");
        }
      } else {
        const { error } = await supabase.from(db.servicos).insert({
          id: serviceId,
          professional_id: pro.id,
          name: s.name!,
          duration_minutes: s.duration_minutes!,
          price_cents: s.price_cents ?? 0,
          description: s.description ?? null,
          image_url,
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services"] });
      setEditing(null);
      toast.success("Serviço salvo!");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: row } = await supabase
        .from(db.servicos)
        .select("image_url")
        .eq("id", id)
        .eq("professional_id", pro.id)
        .maybeSingle();
      const { data: deleted, error } = await supabase
        .from(db.servicos)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o serviço");
      const imgPath = storagePathFromUrl(row?.image_url);
      if (imgPath) await supabase.storage.from("brand-assets").remove([imgPath]);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services"] });
      toast.success("Removido.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const visible = (services ?? []).filter((s) => matchesSearch(s, search));

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      <CatalogHeader
        countLabel={`${services?.length ?? 0} ${(services?.length ?? 0) === 1 ? "serviço" : "serviços"}`}
        onCreateLabel="Novo serviço"
        onCreate={() => setEditing({ duration_minutes: 30 })}
        view={view}
        onViewChange={setView}
        readOnly={readOnly}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Buscar serviço..."
        searchLabel="Buscar serviço"
      />
      {isLoading ? (
        <ListSkeleton label="Carregando serviços" />
      ) : isError ? (
        <CatalogError message="Não foi possível carregar os serviços." onRetry={() => refetch()} />
      ) : (services ?? []).length === 0 ? (
        <CatalogEmpty
          icon={Sparkles}
          title="Nenhum serviço ainda"
          message="Crie o primeiro serviço para começar a receber agendamentos."
          actionLabel="Criar serviço"
          onAction={() => setEditing({ duration_minutes: 30 })}
          readOnly={readOnly}
        />
      ) : visible.length === 0 ? (
        <CatalogNoResults search={search} onClear={() => setSearch("")} />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {visible.map((s, i) => (
            <CatalogRow
              eager={i < 6}
              key={s.id}
              item={s}
              readOnly={readOnly}
              onEdit={() => setEditing(s)}
              onDelete={() => {
                if (confirm("Excluir este serviço?")) remove.mutate(s.id);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {visible.map((s, i) => (
            <CatalogCard
              eager={i < 6}
              key={s.id}
              item={s}
              readOnly={readOnly}
              onEdit={() => setEditing(s)}
              onDelete={() => {
                if (confirm("Excluir este serviço?")) remove.mutate(s.id);
              }}
            />
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <ServiceForm initial={editing} onSubmit={(v) => save.mutate(v)} saving={save.isPending} />
        </Modal>
      )}
    </>
  );
}

function PlanosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Plano> | null>(null);
  const [view, setView] = useState<ViewMode>("list");
  const [search, setSearch] = useState("");

  const {
    data: planos,
    error: plansError,
    isLoading: plansLoading,
    refetch: refetchPlans,
  } = useQuery({
    queryKey: ["planos", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.planos)
        .select("*")
        .eq("professional_id", pro.id)
        .order("created_at")
        .limit(500);
      if (error) throw error;
      return data as Plano[];
    },
  });

  const planIds = (planos ?? []).map((plan) => plan.id);
  const {
    data: inclusion,
    isPending: checkingSchema,
    error: schemaError,
  } = useQuery({
    queryKey: ["plan-inclusions", pro.id, planIds.join(",")],
    queryFn: async () => {
      const result = await untypedFrom<
        { plan_id: string; servico_id: string; quantidade: number }[]
      >("plano_servicos")
        .select("plan_id,servico_id,quantidade")
        .in("plan_id", planIds)
        .order("plan_id")
        .limit(1000);
      if (result.error) {
        if (isMissingSchemaError(result.error)) return { ready: false, rows: [] };
        throw new Error("Não foi possível consultar os benefícios dos planos.");
      }
      return { ready: true, rows: result.data ?? [] };
    },
    retry: false,
    // Sem planos carregados não há o que consultar (evita .in([]) e refetch).
    enabled: planIds.length > 0,
  });
  const { data: planServices = [] } = useQuery({
    queryKey: ["plan-services", pro.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id,name,is_active")
        .eq("professional_id", pro.id)
        .order("name")
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const planReadOnly = readOnly || !inclusion?.ready || checkingSchema;
  function editPlan(plan: Plano) {
    setEditing({
      ...plan,
      services: (inclusion?.rows ?? [])
        .filter((item) => item.plan_id === plan.id)
        .map(({ servico_id, quantidade }) => ({ servico_id, quantidade })),
    });
  }

  const save = useMutation({
    mutationFn: async ({ image, ...p }: Partial<Plano> & { image?: File }) => {
      let image_url = p.image_url ?? null;
      const planoId = p.id ?? crypto.randomUUID();
      if (image) {
        const problem = imageFileProblem(image);
        if (problem) throw new Error(problem);
        const prepared = await prepareImageForUpload(image, 800);
        const ext = prepared.name.split(".").pop();
        const path = `${pro.user_id}/planos/${planoId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, prepared, {
            upsert: true,
            cacheControl: "31536000",
            contentType: prepared.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
          });
        if (uploadError) throw uploadError;
        const { data: signed, error: signErr } = await supabase.storage
          .from("brand-assets")
          .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
        if (signErr) throw signErr;
        image_url = signed.signedUrl;
      }
      const draft = planDraftSchema.parse({
        name: p.name,
        description: p.description ?? null,
        price_cents: p.price_cents,
        periodicity: p.periodicity ?? "monthly",
        is_active: p.is_active ?? true,
        services: p.services,
      });
      const { error } = await preparedRpc<string>("save_customer_plan", {
        _plan_id: planoId,
        _professional_id: pro.id,
        _name: draft.name,
        _price_cents: draft.price_cents,
        _periodicity: draft.periodicity,
        _description: draft.description,
        _is_active: draft.is_active,
        _image_url: image_url,
        _services: draft.services,
      });
      if (error)
        throw new Error(
          isMissingSchemaError(error)
            ? "A configuração de assinaturas ainda não foi instalada."
            : "Não foi possível salvar o plano e seus benefícios.",
        );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["planos"] });
      qc.invalidateQueries({ queryKey: ["plan-inclusions"] });
      setEditing(null);
      toast.success("Plano salvo. Publique os planos para disponibilizar a assinatura no Stripe.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: row } = await supabase
        .from(db.planos)
        .select("image_url")
        .eq("id", id)
        .eq("professional_id", pro.id)
        .maybeSingle();
      const { data: deleted, error } = await supabase
        .from(db.planos)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o plano");
      const imgPath = storagePathFromUrl(row?.image_url);
      if (imgPath) await supabase.storage.from("brand-assets").remove([imgPath]);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["planos"] });
      toast.success("Removido.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const publish = useMutation({
    mutationFn: () => publishStripePlans(),
    onSuccess: async ({ pricesCreated }) => {
      await qc.invalidateQueries({ queryKey: ["planos"] });
      toast.success(
        pricesCreated > 0
          ? `${pricesCreated} preço(s) criado(s) no Stripe.`
          : "Planos sincronizados com o Stripe.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const serviceNameById = new Map(planServices.map((s) => [s.id, s.name]));
  const planItems = (planos ?? []).map((p) => {
    const included = (inclusion?.rows ?? []).filter((row) => row.plan_id === p.id);
    const totalUses = included.reduce((sum, row) => sum + row.quantidade, 0);
    const names = included
      .map((row) => serviceNameById.get(row.servico_id))
      .filter((name): name is string => !!name);
    return {
      ...p,
      meta: [
        p.periodicity === "annually" ? "Anual" : "Mensal",
        ...(included.length > 0
          ? [`${totalUses} ${totalUses === 1 ? "uso" : "usos"} por ciclo`]
          : []),
      ],
      detail: names.length > 0 ? `Inclui: ${names.join(", ")}` : undefined,
      priceSuffix: p.periodicity === "annually" ? "/ano" : "/mês",
    };
  });
  const visiblePlans = planItems.filter((p) => matchesSearch(p, search));

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      {inclusion && !inclusion.ready && (
        <p
          role="status"
          className="rounded-3xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground"
        >
          A configuração de assinaturas está pendente. A criação e edição de benefícios estarão
          disponíveis após a instalação.
        </p>
      )}
      <div
        className={cn(
          surfaceCls,
          "flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5",
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
            <CalendarSync className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold text-foreground">Assinaturas com Stripe</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Cria/atualiza produtos e preços e configura o portal do cliente. Exige conta Connect
              ativa.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={planReadOnly || publish.isPending}
          onClick={() => publish.mutate()}
          className={cn(outlinePillCls, "shrink-0")}
        >
          <Sparkles className="h-4 w-4" />
          {publish.isPending ? "Publicando..." : "Publicar planos"}
        </button>
      </div>
      <CatalogHeader
        countLabel={`${planos?.length ?? 0} ${(planos?.length ?? 0) === 1 ? "plano" : "planos"}`}
        onCreateLabel="Novo plano"
        onCreate={() => setEditing({})}
        view={view}
        onViewChange={setView}
        readOnly={planReadOnly}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Buscar plano..."
        searchLabel="Buscar plano"
      />
      {plansLoading ? (
        <ListSkeleton label="Carregando planos" />
      ) : plansError || schemaError ? (
        <CatalogError
          message="Não foi possível carregar os planos."
          onRetry={() => refetchPlans()}
        />
      ) : (planos ?? []).length === 0 ? (
        <CatalogEmpty
          icon={CalendarSync}
          title="Nenhum plano ainda"
          message="Crie o primeiro plano para oferecer assinaturas ou pacotes."
          actionLabel="Criar plano"
          onAction={() => setEditing({})}
          readOnly={planReadOnly}
        />
      ) : visiblePlans.length === 0 ? (
        <CatalogNoResults search={search} onClear={() => setSearch("")} />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {visiblePlans.map((p, i) => (
            <CatalogRow
              eager={i < 6}
              key={p.id}
              item={p}
              readOnly={planReadOnly}
              onEdit={() => editPlan(p)}
              onDelete={() => {
                if (confirm("Excluir este plano?")) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {visiblePlans.map((p, i) => (
            <CatalogCard
              eager={i < 6}
              key={p.id}
              item={p}
              readOnly={planReadOnly}
              onEdit={() => editPlan(p)}
              onDelete={() => {
                if (confirm("Excluir este plano?")) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <PlanoForm
            services={planServices}
            initial={editing}
            onSubmit={(v) => save.mutate(v)}
            saving={save.isPending}
          />
        </Modal>
      )}
    </>
  );
}

/** Selo de estoque do produto na lista (Esgotado/estoque baixo/estoque). */
function stockMeta(p: Produto): string[] {
  const label = stockLabel(p.stock_quantity);
  if (!label) return [];
  return [stockState(p.stock_quantity) === "low" ? `Estoque baixo · ${label}` : label];
}

function ProdutosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Produto> | null>(null);
  const [view, setView] = useState<ViewMode>("list");
  const [search, setSearch] = useState("");

  const {
    data: produtos,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["produtos", pro.id],
    enabled: !!pro.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.produtos)
        .select("*")
        .eq("professional_id", pro.id)
        .order("created_at");
      if (error) throw error;
      return data as Produto[];
    },
  });

  const save = useMutation({
    mutationFn: async ({ image, ...p }: Partial<Produto> & { image?: File }) => {
      let image_url = p.image_url ?? null;
      const produtoId = p.id ?? crypto.randomUUID();
      if (image) {
        const problem = imageFileProblem(image);
        if (problem) throw new Error(problem);
        const prepared = await prepareImageForUpload(image, 800);
        const ext = prepared.name.split(".").pop();
        const path = `${pro.user_id}/produtos/${produtoId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, prepared, {
            upsert: true,
            cacheControl: "31536000",
            contentType: prepared.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
          });
        if (uploadError) throw uploadError;
        const { data: signed, error: signErr } = await supabase.storage
          .from("brand-assets")
          .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
        if (signErr) throw signErr;
        image_url = signed.signedUrl;
      }
      // Estoque entra no payload; se a migração ainda não foi aplicada,
      // salva sem a coluna (e avisa) em vez de quebrar o cadastro.
      const stock = p.stock_quantity ?? 0;
      let stockSkipped = false;
      if (p.id) {
        const doUpdate = async (withStock: boolean) => {
          // Concorrência otimista (mesmo motivo do serviço).
          let query = untypedFrom<{ id: string }[]>(db.produtos)
            .update({
              name: p.name!,
              price_cents: p.price_cents ?? 0,
              description: p.description ?? null,
              image_url,
              is_active: p.is_active ?? true,
              ...(withStock ? { stock_quantity: stock } : {}),
            })
            .eq("id", p.id!)
            .eq("professional_id", pro.id);
          if (p.updated_at) query = query.eq("updated_at", p.updated_at);
          return query.select("id");
        };
        let { data: updated, error } = await doUpdate(true);
        if (error && isMissingSchemaError(error)) {
          stockSkipped = true;
          ({ data: updated, error } = await doUpdate(false));
        }
        if (error) throw error;
        if (!updated || updated.length === 0) {
          throw new Error("Este produto foi alterado em outra sessão. Recarregue antes de salvar.");
        }
      } else {
        const doInsert = (withStock: boolean) =>
          untypedFrom(db.produtos).insert({
            id: produtoId,
            professional_id: pro.id,
            name: p.name!,
            price_cents: p.price_cents ?? 0,
            description: p.description ?? null,
            image_url,
            ...(withStock ? { stock_quantity: stock } : {}),
          });
        let { error } = await doInsert(true);
        if (error && isMissingSchemaError(error)) {
          stockSkipped = true;
          ({ error } = await doInsert(false));
        }
        if (error) throw error;
      }
      return { stockSkipped };
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["produtos"] });
      setEditing(null);
      toast.success(
        result?.stockSkipped
          ? "Produto salvo! O estoque será gravado depois da migração do banco."
          : "Produto salvo!",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: row } = await supabase
        .from(db.produtos)
        .select("image_url")
        .eq("id", id)
        .eq("professional_id", pro.id)
        .maybeSingle();
      const { data: deleted, error } = await supabase
        .from(db.produtos)
        .delete()
        .eq("id", id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      assertDeleted(deleted, "o produto");
      const imgPath = storagePathFromUrl(row?.image_url);
      if (imgPath) await supabase.storage.from("brand-assets").remove([imgPath]);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["produtos"] });
      toast.success("Removido.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const visible = (produtos ?? []).filter((p) => matchesSearch(p, search));

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      <CatalogHeader
        countLabel={`${produtos?.length ?? 0} ${(produtos?.length ?? 0) === 1 ? "produto" : "produtos"}`}
        onCreateLabel="Novo produto"
        onCreate={() => setEditing({})}
        view={view}
        onViewChange={setView}
        readOnly={readOnly}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Buscar produto..."
        searchLabel="Buscar produto"
      />
      {isLoading ? (
        <ListSkeleton label="Carregando produtos" />
      ) : isError ? (
        <CatalogError message="Não foi possível carregar os produtos." onRetry={() => refetch()} />
      ) : (produtos ?? []).length === 0 ? (
        <CatalogEmpty
          icon={Package}
          title="Nenhum produto ainda"
          message="Cadastre itens para vender no seu estabelecimento."
          actionLabel="Criar produto"
          onAction={() => setEditing({})}
          readOnly={readOnly}
        />
      ) : visible.length === 0 ? (
        <CatalogNoResults search={search} onClear={() => setSearch("")} />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {visible.map((p, i) => (
            <CatalogRow
              eager={i < 6}
              key={p.id}
              item={{ ...p, meta: stockMeta(p) }}
              readOnly={readOnly}
              onEdit={() => setEditing(p)}
              onDelete={() => {
                if (confirm("Excluir este produto?")) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {visible.map((p, i) => (
            <CatalogCard
              eager={i < 6}
              key={p.id}
              item={{ ...p, meta: stockMeta(p) }}
              readOnly={readOnly}
              onEdit={() => setEditing(p)}
              onDelete={() => {
                if (confirm("Excluir este produto?")) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <ProdutoForm initial={editing} onSubmit={(v) => save.mutate(v)} saving={save.isPending} />
        </Modal>
      )}
    </>
  );
}

type CatalogItem = {
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_url: string | null;
  duration_minutes?: number | null;
  is_active: boolean;
  /** Pills extras de meta (periodicidade do plano, usos por ciclo). */
  meta?: string[];
  /** Linha de detalhe (ex.: serviços incluídos no plano). */
  detail?: string;
  /** Sufixo do preço (ex.: "/mês" no plano). */
  priceSuffix?: string;
};

function CatalogHeader({
  countLabel,
  onCreateLabel,
  onCreate,
  view,
  onViewChange,
  readOnly,
  search,
  onSearchChange,
  searchPlaceholder,
  searchLabel,
}: {
  countLabel: string;
  onCreateLabel: string;
  onCreate: () => void;
  view: ViewMode;
  onViewChange: (v: ViewMode) => void;
  readOnly?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchLabel: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <SearchPill
        value={search}
        onChange={onSearchChange}
        placeholder={searchPlaceholder}
        label={searchLabel}
        className="w-full sm:w-auto"
      />
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
        <MetaPill className="px-3 py-1.5 text-xs">{countLabel}</MetaPill>
        <ViewToggle value={view} onChange={onViewChange} availableViews={CATALOG_VIEWS} />
        {!readOnly && (
          <button type="button" onClick={onCreate} className={cn(solidPillCls, "shrink-0")}>
            <Plus className="h-4 w-4" /> {onCreateLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function CatalogEmpty({
  icon,
  title,
  message,
  actionLabel,
  onAction,
  readOnly,
}: {
  icon: typeof Sparkles;
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
  readOnly?: boolean;
}) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={message}
      className="!rounded-3xl py-12"
      action={
        !readOnly ? (
          <button type="button" onClick={onAction} className={solidPillCls}>
            <Plus className="h-4 w-4" /> {actionLabel}
          </button>
        ) : undefined
      }
    />
  );
}

function CatalogNoResults({ search, onClear }: { search: string; onClear: () => void }) {
  return (
    <EmptyState
      icon={SearchX}
      title="Nada encontrado"
      description={`Nenhum item corresponde a "${search.trim()}".`}
      className="!rounded-3xl py-12"
      action={
        <button type="button" onClick={onClear} className={outlinePillCls}>
          Limpar busca
        </button>
      }
    />
  );
}

function CatalogError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertTriangle}
      variant="error"
      title="Algo deu errado"
      description={message}
      className="!rounded-3xl py-12"
      action={
        <button type="button" onClick={onRetry} className={outlinePillCls}>
          Tentar novamente
        </button>
      }
    />
  );
}

function PricePill({ item, className }: { item: CatalogItem; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-baseline gap-0.5 rounded-full bg-muted px-3 py-1.5 text-sm font-bold tabular-nums text-foreground",
        className,
      )}
    >
      {formatBRL(Math.round(item.price_cents))}
      {item.priceSuffix && (
        <span className="text-[11px] font-semibold text-muted-foreground">{item.priceSuffix}</span>
      )}
    </span>
  );
}

function ItemMeta({ item }: { item: CatalogItem }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {item.duration_minutes != null && (
        <MetaPill>
          <Clock aria-hidden className="h-3 w-3 shrink-0" /> {item.duration_minutes} min
        </MetaPill>
      )}
      {(item.meta ?? []).map((label) => (
        <MetaPill key={label}>{label}</MetaPill>
      ))}
      <MetaPill tone={item.is_active ? "active" : "inactive"}>
        {item.is_active ? "Ativo" : "Inativo"}
      </MetaPill>
    </div>
  );
}

function CatalogRow({
  item,
  onEdit,
  onDelete,
  readOnly,
  eager = false,
}: {
  item: CatalogItem;
  onEdit: () => void;
  onDelete: () => void;
  readOnly?: boolean;
  eager?: boolean;
}) {
  return (
    <div className={cn(surfaceCls, "p-3 sm:p-4", !item.is_active && "opacity-70")}>
      <div className="flex items-center gap-3 sm:gap-4">
        {item.image_url ? (
          <img
            src={optimizedImageUrl(item.image_url, 128) ?? item.image_url}
            alt={item.name}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className="aspect-square h-14 w-14 shrink-0 rounded-2xl border border-border bg-muted object-cover"
          />
        ) : (
          <InitialBadge
            name={item.name}
            className="h-14 w-14 rounded-2xl"
            textClassName="text-lg"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-foreground">{item.name}</p>
          <ItemMeta item={item} />
          {item.detail && (
            <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
              {item.detail}
            </p>
          )}
          {item.description && (
            <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <PricePill item={item} />
          {!readOnly && (
            <div className="flex">
              <button
                type="button"
                onClick={onEdit}
                aria-label={`Editar ${item.name}`}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onDelete}
                aria-label={`Excluir ${item.name}`}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CatalogCard({
  item,
  onEdit,
  onDelete,
  readOnly,
  eager = false,
}: {
  item: CatalogItem;
  onEdit: () => void;
  onDelete: () => void;
  readOnly?: boolean;
  eager?: boolean;
}) {
  return (
    <div
      className={cn(surfaceCls, "flex flex-col overflow-hidden", !item.is_active && "opacity-70")}
    >
      <div className="relative overflow-hidden">
        {item.image_url ? (
          <img
            src={optimizedImageUrl(item.image_url, 800) ?? item.image_url}
            alt={item.name}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className="aspect-[4/3] w-full bg-muted object-cover"
          />
        ) : (
          <InitialBadge
            name={item.name}
            className="aspect-[4/3] w-full border-0"
            textClassName="text-4xl"
          />
        )}
        {item.duration_minutes != null && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full border border-border bg-card/90 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-foreground">
            <Clock aria-hidden className="h-3 w-3" /> {item.duration_minutes} min
          </span>
        )}
        {!item.is_active && (
          <span className="absolute right-3 top-3">
            <MetaPill tone="inactive" className="border border-border bg-card/90">
              Inativo
            </MetaPill>
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <p className="min-w-0 truncate font-semibold text-foreground">{item.name}</p>
          <PricePill item={item} />
        </div>
        {(item.meta ?? []).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(item.meta ?? []).map((label) => (
              <MetaPill key={label}>{label}</MetaPill>
            ))}
          </div>
        )}
        {item.detail && (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.detail}
          </p>
        )}
        {item.description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.description}
          </p>
        )}
        {!readOnly && (
          <div className="mt-auto flex gap-2 pt-3">
            <button type="button" onClick={onEdit} className={cn(outlinePillCls, "flex-1")}>
              <Pencil className="h-4 w-4 shrink-0" />
              Editar
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label={`Excluir ${item.name}`}
              className={cn(
                outlinePillCls,
                "min-w-[44px] px-0 text-destructive hover:bg-destructive/10",
              )}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ServiceForm({
  initial,
  onSubmit,
  saving,
}: {
  initial: Partial<Service>;
  onSubmit: (s: Partial<Service> & { image?: File }) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(initial.name ?? "");
  const [duration, setDuration] = useState(initial.duration_minutes ?? 30);
  const [priceReais, setPriceReais] = useState(
    ((initial.price_cents ?? 0) / 100).toString().replace(".", ","),
  );
  const [description, setDescription] = useState(initial.description ?? "");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(initial.image_url ?? "");
  const fileRef = useRef<HTMLInputElement>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  }

  function clearImage() {
    setImageFile(null);
    setPreview("");
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parsePriceBR(priceReais);
        if (cents === null) {
          toast.error("Informe um preço válido (ex.: 49,90).");
          return;
        }
        onSubmit({
          id: initial.id,
          name,
          duration_minutes: duration,
          price_cents: cents,
          description: description || null,
          image_url: initial.image_url,
          image: imageFile ?? undefined,
        });
      }}
      className="space-y-4"
    >
      <h2 className="text-xl font-bold tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} serviço
      </h2>

      <div>
        <span className="text-sm font-medium">Foto (opcional)</span>
        {preview ? (
          <div className="relative mt-1.5 h-36 w-full overflow-hidden rounded-3xl border border-border">
            <img
              src={preview}
              alt="Preview"
              decoding="async"
              className="w-full h-full bg-muted object-cover"
            />
            <button
              type="button"
              onClick={clearImage}
              aria-label="Remover imagem"
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-background/80"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-1.5 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-border text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Upload className="h-4 w-4" /> Escolher foto
          </button>
        )}
        <p className="text-xs text-muted-foreground mt-1">Recomendado: 600×600 px</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFile}
        />
      </div>

      <label className="block">
        <span className="text-sm font-medium">Nome</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Corte de cabelo"
          className={inputCls}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-sm font-medium">Duração (min)</span>
          <input
            required
            type="number"
            inputMode="numeric"
            min={5}
            step={5}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            placeholder="30"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Preço (R$)</span>
          <input
            inputMode="decimal"
            value={priceReais}
            onChange={(e) => setPriceReais(e.target.value)}
            placeholder="0,00"
            className={inputCls}
          />
        </label>
      </div>
      <label className="block">
        <span className="text-sm font-medium">Descrição (opcional)</span>
        <textarea
          rows={3}
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descreva o serviço..."
          className={inputCls}
        />
      </label>
      <button disabled={saving} className={cn(solidPillCls, "w-full")}>
        {saving ? "Salvando..." : "Salvar"}
      </button>
    </form>
  );
}

function PlanoForm({
  initial,
  services,
  onSubmit,
  saving,
}: {
  initial: Partial<Plano>;
  services: { id: string; name: string; is_active: boolean }[];
  onSubmit: (p: Partial<Plano> & { image?: File }) => void;
  saving: boolean;
}) {
  // Rascunho local só dos campos de texto (nunca serviços/segredos): recupera
  // o que foi digitado se a aba cair no meio da edição.
  const draftKey = `plan-form:${initial.id ?? "new"}`;
  const draft = useMemo(
    () => loadDraft<{ name: string; priceReais: string; description: string }>(draftKey),
    [draftKey],
  );
  const initialPrice = ((initial.price_cents ?? 0) / 100).toString().replace(".", ",");
  const [name, setName] = useState(draft?.data.name ?? initial.name ?? "");
  const [priceReais, setPriceReais] = useState(draft?.data.priceReais ?? initialPrice);
  const [draftRestored, setDraftRestored] = useState(!!draft);
  const [periodicity, setPeriodicity] = useState<"monthly" | "annually">(
    initial.periodicity ?? "monthly",
  );
  const [isActive, setIsActive] = useState(initial.is_active ?? true);
  const [included, setIncluded] = useState<PlanBenefitDraft>(initial.services ?? []);
  const [description, setDescription] = useState(
    draft?.data.description ?? initial.description ?? "",
  );
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(initial.image_url ?? "");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => saveDraft(draftKey, { name, priceReais, description }), 400);
    return () => clearTimeout(timer);
  }, [draftKey, name, priceReais, description]);

  function discardDraft() {
    clearDraft(draftKey);
    setName(initial.name ?? "");
    setPriceReais(initialPrice);
    setDescription(initial.description ?? "");
    setDraftRestored(false);
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  }

  function clearImage() {
    setImageFile(null);
    setPreview("");
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parsePriceBR(priceReais);
        if (cents === null) {
          toast.error("Informe um preço válido (ex.: 49,90).");
          return;
        }
        if (
          !planDraftSchema.safeParse({
            name,
            description,
            price_cents: cents,
            periodicity,
            is_active: isActive,
            services: included,
          }).success
        ) {
          toast.error("Informe nome, preço positivo e ao menos um serviço com quantidade inteira.");
          return;
        }
        onSubmit({
          id: initial.id,
          name,
          price_cents: cents,
          description: description || null,
          image_url: preview || null,
          periodicity,
          is_active: isActive,
          services: included,
          image: imageFile ?? undefined,
        });
      }}
      className="space-y-4"
    >
      <h2 className="text-xl font-bold tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} plano
      </h2>

      {draftRestored && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-muted px-3.5 py-2.5 text-xs text-muted-foreground">
          <span>Rascunho do plano recuperado.</span>
          <button
            type="button"
            onClick={discardDraft}
            className="font-semibold underline hover:text-foreground"
          >
            Descartar
          </button>
        </p>
      )}

      <div>
        <span className="text-sm font-medium">Imagem (opcional)</span>
        {preview ? (
          <div className="relative mt-1.5 h-36 w-full overflow-hidden rounded-3xl border border-border">
            <img
              src={preview}
              alt="Preview"
              decoding="async"
              className="w-full h-full bg-muted object-cover"
            />
            <button
              type="button"
              onClick={clearImage}
              aria-label="Remover imagem"
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-background/80"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-1.5 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-border text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Upload className="h-4 w-4" /> Escolher imagem
          </button>
        )}
        <p className="text-xs text-muted-foreground mt-1">Recomendado: 600×600 px</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFile}
        />
      </div>

      <label className="block">
        <span className="text-sm font-medium">Nome</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Plano Mensal"
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Preço (R$)</span>
        <input
          inputMode="decimal"
          value={priceReais}
          onChange={(e) => setPriceReais(e.target.value)}
          placeholder="0,00"
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Descrição (opcional)</span>
        <textarea
          rows={4}
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descreva o que inclui neste plano..."
          className={inputCls}
        />
      </label>
      <div className="block">
        <span className="text-sm font-medium">Periodicidade</span>
        <SheetSelect
          title="Periodicidade"
          value={periodicity}
          onChange={(v) => setPeriodicity(v === "annually" ? "annually" : "monthly")}
          options={[
            { value: "monthly", label: "Mensal" },
            { value: "annually", label: "Anual" },
          ]}
          className="mt-1"
        />
      </div>
      <label className="flex items-center gap-3 min-h-11 text-sm">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => setIsActive(e.target.checked)}
          className="h-5 w-5 shrink-0 accent-medal"
        />
        Plano ativo
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold mb-2">Serviços incluídos por ciclo</legend>
        {services.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Cadastre serviços antes de criar um plano.
          </p>
        )}
        {services
          .filter(
            (service) =>
              service.is_active || included.some((item) => item.servico_id === service.id),
          )
          .map((service) => {
            const item = included.find((benefit) => benefit.servico_id === service.id);
            return (
              <div
                key={service.id}
                className={cn(
                  "flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-1.5",
                  item && "border-medal bg-medal/[0.06]",
                )}
              >
                <label className="flex flex-1 items-center gap-2 min-h-11 min-w-0 text-sm">
                  <input
                    type="checkbox"
                    checked={!!item}
                    onChange={(e) =>
                      setIncluded(
                        e.target.checked
                          ? [...included, { servico_id: service.id, quantidade: 1 }]
                          : included.filter((benefit) => benefit.servico_id !== service.id),
                      )
                    }
                    className="h-5 w-5 shrink-0 accent-medal"
                  />
                  <span className="break-words">
                    {service.name}
                    {!service.is_active && " (inativo)"}
                  </span>
                </label>
                {item && (
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    aria-label={`Quantidade de ${service.name}`}
                    value={item.quantidade}
                    onChange={(e) =>
                      setIncluded(
                        included.map((benefit) =>
                          benefit.servico_id === service.id
                            ? { ...benefit, quantidade: Number(e.target.value) }
                            : benefit,
                        ),
                      )
                    }
                    className="min-h-[44px] w-20 shrink-0 rounded-full border border-border bg-card px-2 text-center text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                )}
              </div>
            );
          })}
      </fieldset>
      <Button disabled={saving} className={cn(solidPillCls, "w-full")}>
        {saving ? "Salvando..." : "Salvar"}
      </Button>
    </form>
  );
}

function ProdutoForm({
  initial,
  onSubmit,
  saving,
}: {
  initial: Partial<Produto>;
  onSubmit: (p: Partial<Produto> & { image?: File }) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(initial.name ?? "");
  const [priceReais, setPriceReais] = useState(
    ((initial.price_cents ?? 0) / 100).toString().replace(".", ","),
  );
  const [description, setDescription] = useState(initial.description ?? "");
  const [stockText, setStockText] = useState(
    initial.stock_quantity != null ? String(initial.stock_quantity) : "",
  );
  const [stockError, setStockError] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(initial.image_url ?? "");
  const fileRef = useRef<HTMLInputElement>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  }

  function clearImage() {
    setImageFile(null);
    setPreview("");
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parsePriceBR(priceReais);
        if (cents === null) {
          toast.error("Informe um preço válido (ex.: 49,90).");
          return;
        }
        const stock = validateStockInput(stockText);
        if (!stock.ok) {
          setStockError(stock.message);
          toast.error(stock.message);
          return;
        }
        setStockError(null);
        onSubmit({
          id: initial.id,
          name,
          price_cents: cents,
          description: description || null,
          image_url: initial.image_url,
          is_active: initial.is_active,
          stock_quantity: stock.value,
          updated_at: initial.updated_at,
          image: imageFile ?? undefined,
        });
      }}
      className="space-y-4"
    >
      <h2 className="text-xl font-bold tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} produto
      </h2>

      <div>
        <span className="text-sm font-medium">Foto (opcional)</span>
        {preview ? (
          <div className="relative mt-1.5 h-36 w-full overflow-hidden rounded-3xl border border-border">
            <img
              src={preview}
              alt="Preview"
              decoding="async"
              className="w-full h-full bg-muted object-cover"
            />
            <button
              type="button"
              onClick={clearImage}
              aria-label="Remover imagem"
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-background/80"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-1.5 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-border text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Upload className="h-4 w-4" /> Escolher foto
          </button>
        )}
        <p className="text-xs text-muted-foreground mt-1">Recomendado: 600×600 px</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFile}
        />
      </div>

      <label className="block">
        <span className="text-sm font-medium">Nome</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Shampoo profissional"
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Preço (R$)</span>
        <input
          inputMode="decimal"
          value={priceReais}
          onChange={(e) => setPriceReais(e.target.value)}
          placeholder="0,00"
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Estoque (obrigatório)</span>
        <input
          required
          inputMode="numeric"
          pattern="[0-9]*"
          value={stockText}
          onChange={(e) => {
            setStockText(e.target.value.replace(/[^0-9]/g, ""));
            setStockError(null);
          }}
          placeholder="Ex.: 12"
          aria-invalid={stockError ? true : undefined}
          className={inputCls}
        />
        {stockError ? (
          <span role="alert" className="mt-1 block text-xs font-medium text-destructive">
            {stockError}
          </span>
        ) : (
          <span className="mt-1 block text-xs text-muted-foreground">
            Quantidade disponível para vender na página pública. 0 = esgotado. A baixa acontece
            quando o cliente paga.
          </span>
        )}
      </label>
      <label className="block">
        <span className="text-sm font-medium">Descrição do produto (opcional)</span>
        <textarea
          rows={4}
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descreva o produto, tamanho, marca..."
          className={inputCls}
        />
      </label>
      <button disabled={saving} className={cn(solidPillCls, "w-full")}>
        {saving ? "Salvando..." : "Salvar"}
      </button>
    </form>
  );
}

export { Modal } from "@/components/modal";
