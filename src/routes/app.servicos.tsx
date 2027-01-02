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
import { displayServiceName } from "@/lib/display-name";
import { publishStripePlans } from "@/lib/stripe-api";
import { Button } from "@/components/ui/button";
import { isMissingSchemaError, preparedRpc, untypedFrom } from "@/lib/untyped-db";
import { stockLabel, stockState, validateStockInput } from "@/lib/product-orders";
import { planDraftSchema, type PlanBenefitDraft } from "@/lib/subscription-model";
import { optimizedImageUrl, storagePathFromUrl } from "@/lib/image";
import { imageFileProblem, prepareImageForUpload } from "@/lib/image-file";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { Modal } from "@/components/modal";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { SheetSelect } from "@/components/sheet-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/empty-state";
import {
  assertDeleted,
  InitialBadge,
  inputCls,
  ListSkeleton,
  outlinePillCls,
  pillTabsListCls,
  pillTabsTriggerCls,
  ReadOnlyNotice,
  solidPillCls,
  surfaceCls,
  type Pro,
} from "@/components/catalogo-shared";
import {
  AlertTriangle,
  CalendarSync,
  Info,
  Package,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatPriceOnBlur, maskPriceInput } from "@/lib/money-input";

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
  // ?estoque=sem (tarefa rápida de estoque): destaca os produtos sem
  // estoque na aba Produtos, sem esconder os demais.
  validateSearch: (search: Record<string, unknown>): { tab?: string; estoque?: "sem" } => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
    estoque: search.estoque === "sem" ? ("sem" as const) : undefined,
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
      "Catálogo — Zodyn",
      "Configure serviços, planos de assinatura e produtos do seu estabelecimento na Zodyn.",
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

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();
  const { tab, estoque } = Route.useSearch();
  const navigate = useNavigate();
  const activeTab: CatalogTab = (CATALOG_TABS as readonly string[]).includes(tab ?? "")
    ? (tab as CatalogTab)
    : "servicos";
  const tabNote =
    activeTab === "servicos"
      ? "Produtos e planos ficam nas abas ao lado"
      : activeTab === "produtos"
        ? "Serviços e planos ficam nas abas ao lado"
        : "Serviços e produtos ficam nas abas ao lado";

  // Sem description: no mobile ela não existe; manter só no desktop
  // fazia o header divergir. Título é do AppShell (global).
  // Coluna única max-w-[480px] mx-auto (loading, abas e nota): mesma
  // proporção do mobile, centralizada no desktop em vez de 560px
  // encostados à esquerda com o resto da tela vazio.
  return (
    <AppShell title="Catálogo">
      {isLoading ? (
        <div className="mx-auto w-full max-w-[480px] space-y-4 lg:max-w-none">
          <div className="skeleton h-[52px] w-full !rounded-2xl" aria-hidden />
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
          className="relative mx-auto w-full max-w-[480px] lg:max-w-none"
        >
          <TabsList
            className={cn(
              pillTabsListCls,
              // Segmented igual no mobile e no desktop (sem abas com sublinhado).
              "scrollbar-none grid w-full max-w-full grid-cols-3 gap-0.5 overflow-x-clip rounded-2xl border-transparent bg-secondary sm:w-full sm:gap-0.5 lg:w-[560px] lg:max-w-full",
            )}
          >
            <TabsTrigger
              value="servicos"
              className={cn(pillTabsTriggerCls, "rounded-xl px-2 sm:flex-1 sm:px-2")}
            >
              Serviços
            </TabsTrigger>
            <TabsTrigger
              value="produtos"
              className={cn(pillTabsTriggerCls, "rounded-xl px-2 sm:flex-1 sm:px-2")}
            >
              Produtos
            </TabsTrigger>
            <TabsTrigger
              value="planos"
              className={cn(pillTabsTriggerCls, "rounded-xl px-2 sm:flex-1 sm:px-2")}
            >
              Planos
            </TabsTrigger>
          </TabsList>

          <TabsContent value="servicos">
            <ServicosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
          <TabsContent value="produtos">
            <ProdutosTab pro={pro} readOnly={!canEdit} destacarSemEstoque={estoque === "sem"} />
          </TabsContent>
          <TabsContent value="planos">
            <PlanosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
        </Tabs>
      )}
      {pro && !isLoading && (
        <p className="mx-auto mt-4 flex w-full max-w-[480px] items-center justify-center gap-1.5 text-center text-[13px] text-muted-foreground lg:max-w-none lg:justify-start lg:text-left">
          <Info className="h-4 w-4 shrink-0" aria-hidden /> {tabNote}
        </p>
      )}
    </AppShell>
  );
}

function ServicosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Service> | null>(null);
  const { askConfirm, confirmDialog } = useConfirmDialog();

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

  const toggleActive = useMutation({
    mutationFn: async (item: Service) => {
      const { data, error } = await supabase
        .from(db.servicos)
        .update({ is_active: !item.is_active })
        .eq("id", item.id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error("Não foi possível atualizar o serviço. Recarregue a página.");
      }
    },
    // Otimista seguro: só o selo Ativo/Inativo muda na hora; erro volta
    // ao estado anterior (rollback) e avisa. Nada de preço/estoque aqui.
    onMutate: async (item: Service) => {
      await qc.cancelQueries({ queryKey: ["services", pro.id] });
      const previous = qc.getQueryData<Service[]>(["services", pro.id]);
      qc.setQueryData<Service[]>(["services", pro.id], (old) =>
        old?.map((x) => (x.id === item.id ? { ...x, is_active: !item.is_active } : x)),
      );
      return { previous };
    },
    onError: (e: Error, _item, context) => {
      if (context?.previous) qc.setQueryData(["services", pro.id], context.previous);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["services"] }),
  });

  const visible = services ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      {readOnly && <ReadOnlyNotice />}
      <CatalogCreateCta
        label="Novo serviço"
        readOnly={readOnly}
        onCreate={() => setEditing({ duration_minutes: 30 })}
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
        />
      ) : (
        <div className="grid min-w-0 grid-cols-2 items-start gap-3 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">
          {visible.map((item, i) => (
            <CatalogCard
              eager={i < 6}
              key={item.id}
              item={item}
              readOnly={readOnly}
              togglePending={toggleActive.isPending}
              onToggleActive={() => toggleActive.mutate(item)}
              onEdit={() => setEditing(item)}
            />
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <ServiceForm initial={editing} onSubmit={(v) => save.mutate(v)} saving={save.isPending} />
          {editing.id && !readOnly && (
            <button
              type="button"
              onClick={() =>
                askConfirm({
                  title: `Excluir ${editing.name ?? "este serviço"}?`,
                  description: "Ele sai da página pública e não poderá mais ser agendado.",
                  confirmLabel: "Excluir serviço",
                  onConfirm: () => {
                    remove.mutate(editing.id!);
                    setEditing(null);
                  },
                })
              }
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-4 w-4" /> Excluir
            </button>
          )}
        </Modal>
      )}
      {confirmDialog}
    </div>
  );
}

function PlanosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Plano> | null>(null);
  const { askConfirm, confirmDialog } = useConfirmDialog();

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
  const visiblePlans = planItems;

  function togglePlanActive(plan: Plano) {
    save.mutate({
      id: plan.id,
      name: plan.name,
      description: plan.description,
      price_cents: plan.price_cents,
      periodicity: plan.periodicity,
      image_url: plan.image_url,
      is_active: !plan.is_active,
      services: (inclusion?.rows ?? [])
        .filter((item) => item.plan_id === plan.id)
        .map(({ servico_id, quantidade }) => ({ servico_id, quantidade })),
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      {readOnly && <ReadOnlyNotice />}
      <CatalogCreateCta
        label="Novo plano"
        readOnly={planReadOnly}
        onCreate={() => setEditing({})}
      />
      {inclusion && !inclusion.ready && (
        <p
          role="status"
          className="rounded-[18px] border border-border bg-muted px-4 py-3 text-sm text-muted-foreground"
        >
          A configuração de assinaturas está pendente. A criação e edição de benefícios estarão
          disponíveis após a instalação.
        </p>
      )}
      <div className={cn(surfaceCls, "flex flex-col gap-3 rounded-[18px] p-4")}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-medal">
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
          className={cn(
            outlinePillCls,
            "shrink-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0",
          )}
        >
          <Sparkles className="h-4 w-4" />
          {publish.isPending ? "Publicando..." : "Publicar planos"}
        </button>
      </div>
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
        />
      ) : (
        <div className="grid min-w-0 grid-cols-2 items-start gap-3 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">
          {visiblePlans.map((item, i) => (
            <CatalogCard
              eager={i < 6}
              key={item.id}
              item={item}
              readOnly={planReadOnly}
              togglePending={save.isPending}
              onToggleActive={() => togglePlanActive(item)}
              onEdit={() => editPlan(item)}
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
          {editing.id && !planReadOnly && (
            <button
              type="button"
              onClick={() =>
                askConfirm({
                  title: `Excluir ${editing.name ?? "este plano"}?`,
                  description: "Ele sai da página pública e não poderá mais ser assinado.",
                  confirmLabel: "Excluir plano",
                  onConfirm: () => {
                    remove.mutate(editing.id!);
                    setEditing(null);
                  },
                })
              }
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-4 w-4" /> Excluir
            </button>
          )}
        </Modal>
      )}
      {confirmDialog}
    </div>
  );
}

/** Selo de estoque do produto na lista (Esgotado/estoque baixo/estoque). */
function stockMeta(p: Produto): string[] {
  const label = stockLabel(p.stock_quantity);
  if (!label) return [];
  return [stockState(p.stock_quantity) === "low" ? `Estoque baixo · ${label}` : label];
}

function ProdutosTab({
  pro,
  readOnly,
  destacarSemEstoque = false,
}: {
  pro: Pro;
  readOnly?: boolean;
  destacarSemEstoque?: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Produto> | null>(null);
  const { askConfirm, confirmDialog } = useConfirmDialog();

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

  const toggleActive = useMutation({
    mutationFn: async (item: Produto) => {
      const { data, error } = await supabase
        .from(db.produtos)
        .update({ is_active: !item.is_active })
        .eq("id", item.id)
        .eq("professional_id", pro.id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error("Não foi possível atualizar o produto. Recarregue a página.");
      }
    },
    onMutate: async (item: Produto) => {
      await qc.cancelQueries({ queryKey: ["produtos", pro.id] });
      const previous = qc.getQueryData<Produto[]>(["produtos", pro.id]);
      qc.setQueryData<Produto[]>(["produtos", pro.id], (old) =>
        old?.map((x) => (x.id === item.id ? { ...x, is_active: !item.is_active } : x)),
      );
      return { previous };
    },
    onError: (e: Error, _item, context) => {
      if (context?.previous) qc.setQueryData(["produtos", pro.id], context.previous);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["produtos"] }),
  });

  const visible = produtos ?? [];
  const semEstoque = visible.filter((item) => item.is_active && item.stock_quantity === 0);
  const destacar = destacarSemEstoque && semEstoque.length > 0;
  // Deep-link de estoque: rola até o primeiro produto sem estoque uma
  // vez, depois que a lista carrega (mobile e desktop).
  const rolouParaEstoque = useRef(false);
  useEffect(() => {
    if (!destacar || rolouParaEstoque.current) return;
    rolouParaEstoque.current = true;
    document
      .getElementById(`produto-${semEstoque[0].id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [destacar, semEstoque]);

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      {readOnly && <ReadOnlyNotice />}
      {destacar && (
        <div
          role="status"
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[18px] border border-warning/50 bg-warning/10 px-4 py-3 text-sm font-medium text-foreground"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-warning" />
            {semEstoque.length}{" "}
            {semEstoque.length === 1 ? "produto sem estoque" : "produtos sem estoque"} em destaque.
            Toque no produto para preencher.
          </span>
          <button
            type="button"
            onClick={() =>
              void navigate({
                to: "/app/servicos",
                search: { tab: "produtos" },
                replace: true,
              })
            }
            className="inline-flex min-h-[44px] items-center font-semibold text-medal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Limpar destaque
          </button>
        </div>
      )}
      <CatalogCreateCta label="Novo produto" readOnly={readOnly} onCreate={() => setEditing({})} />
      {isLoading ? (
        <ListSkeleton label="Carregando produtos" />
      ) : isError ? (
        <CatalogError message="Não foi possível carregar os produtos." onRetry={() => refetch()} />
      ) : (produtos ?? []).length === 0 ? (
        <CatalogEmpty
          icon={Package}
          title="Nenhum produto ainda"
          message="Cadastre itens para vender no seu estabelecimento."
        />
      ) : (
        <div className="grid min-w-0 grid-cols-2 items-start gap-3 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">
          {visible.map((item, i) => (
            <CatalogCard
              eager={i < 6}
              key={item.id}
              anchorId={`produto-${item.id}`}
              highlight={destacar && item.is_active && item.stock_quantity === 0}
              item={{ ...item, meta: stockMeta(item) }}
              readOnly={readOnly}
              togglePending={toggleActive.isPending}
              onToggleActive={() => toggleActive.mutate(item)}
              onEdit={() => setEditing(item)}
            />
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <ProdutoForm initial={editing} onSubmit={(v) => save.mutate(v)} saving={save.isPending} />
          {editing.id && !readOnly && (
            <button
              type="button"
              onClick={() =>
                askConfirm({
                  title: `Excluir ${editing.name ?? "este produto"}?`,
                  description: "Ele sai da página pública e não poderá mais ser comprado.",
                  confirmLabel: "Excluir produto",
                  onConfirm: () => {
                    remove.mutate(editing.id!);
                    setEditing(null);
                  },
                })
              }
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-4 w-4" /> Excluir
            </button>
          )}
        </Modal>
      )}
      {confirmDialog}
    </div>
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

/**
 * CTA único de criação da aba: topo da lista, sticky e largura total
 * igual no mobile e no desktop (nunca no fim, atrás da nav inferior).
 * O estado vazio não repete um segundo botão de criar.
 */
function CatalogCreateCta({
  label,
  onCreate,
  readOnly,
}: {
  label: string;
  onCreate: () => void;
  readOnly?: boolean;
}) {
  if (readOnly) return null;
  return (
    <button
      type="button"
      onClick={onCreate}
      className={cn(
        solidPillCls,
        "sticky top-[76px] z-20 min-h-[56px] w-full text-base shadow-[var(--shadow-card)] lg:top-4 lg:w-auto lg:self-start lg:px-8",
      )}
    >
      <Plus className="h-4 w-4 shrink-0" /> {label}
    </button>
  );
}

function CatalogEmpty({
  icon,
  title,
  message,
}: {
  icon: typeof Sparkles;
  title: string;
  message: string;
}) {
  return (
    <EmptyState icon={icon} title={title} description={message} className="!rounded-[18px] py-12" />
  );
}

function CatalogError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertTriangle}
      variant="error"
      title="Algo deu errado"
      description={message}
      className="!rounded-[18px] py-12"
      action={
        <button type="button" onClick={onRetry} className={outlinePillCls}>
          Tentar novamente
        </button>
      }
    />
  );
}

function PriceText({ item, className }: { item: CatalogItem; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap tabular-nums",
        className,
      )}
    >
      <span className="whitespace-nowrap text-[clamp(13px,4.2vw,16px)] font-bold text-medal">
        {formatBRL(Math.round(item.price_cents))}
      </span>
      {item.priceSuffix && (
        <span className="shrink-0 whitespace-nowrap text-xs font-medium text-muted-foreground">
          {item.priceSuffix}
        </span>
      )}
    </span>
  );
}

function metaLine(item: CatalogItem) {
  const d = item.duration_minutes;
  return [
    d != null
      ? d >= 60
        ? `${Math.floor(d / 60)}h${d % 60 ? String(d % 60).padStart(2, "0") : ""}`
        : `${d} min`
      : null,
    ...(item.meta ?? []),
  ]
    .filter(Boolean)
    .join(" · ");
}

function ItemBody({ item }: { item: CatalogItem }) {
  if (!item.detail && !item.description) return null;
  return (
    <div className="space-y-2">
      {item.detail && (
        <p className="line-clamp-2 text-xs leading-relaxed text-foreground/90">
          {displayServiceName(item.detail.replace(/^Inclui:\s*/, "Inclui: "))}
        </p>
      )}
      {item.description && (
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {displayServiceName(item.description)}
        </p>
      )}
    </div>
  );
}

/*
 * Card igual no mobile e no desktop: foto no topo, nome, preço vinho,
 * meta + toggle. Toque na foto/nome edita; excluir fica dentro do
 * modal de edição.
 */
function CatalogCard({
  item,
  onEdit,
  onToggleActive,
  togglePending,
  readOnly,
  eager = false,
  anchorId,
  highlight = false,
}: {
  item: CatalogItem;
  onEdit: () => void;
  onToggleActive?: () => void;
  togglePending?: boolean;
  readOnly?: boolean;
  eager?: boolean;
  anchorId?: string;
  highlight?: boolean;
}) {
  const meta = metaLine(item);
  const toggle =
    !readOnly && onToggleActive ? (
      <span className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end">
        <Switch
          checked={item.is_active}
          disabled={togglePending}
          onCheckedChange={onToggleActive}
          aria-label={`${item.is_active ? "Desativar" : "Ativar"} ${displayServiceName(item.name)}`}
          className="shrink-0 data-[state=checked]:bg-medal disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
        />
      </span>
    ) : (
      <span
        className={cn(
          "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold",
          item.is_active ? "bg-secondary text-medal" : "bg-muted text-muted-foreground",
        )}
      >
        {item.is_active ? "Ativo" : "Inativo"}
      </span>
    );
  return (
    <div
      id={anchorId}
      className={cn(
        surfaceCls,
        "flex min-w-0 scroll-mt-24 flex-col overflow-hidden rounded-[18px]",
        !item.is_active && "opacity-70",
        highlight && "ring-2 ring-warning ring-offset-2 ring-offset-background",
      )}
    >
      <button
        type="button"
        onClick={onEdit}
        disabled={readOnly}
        aria-label={`Editar ${displayServiceName(item.name)}`}
        className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {item.image_url ? (
          <img
            src={optimizedImageUrl(item.image_url, 800) ?? item.image_url}
            alt=""
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className="aspect-[16/10] w-full bg-muted object-cover"
          />
        ) : (
          <InitialBadge
            name={displayServiceName(item.name)}
            className="aspect-[16/10] w-full border-0 bg-secondary text-medal"
            textClassName="text-4xl"
          />
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-3.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <button
            type="button"
            onClick={onEdit}
            disabled={readOnly}
            className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
            title={displayServiceName(item.name)}
          >
            <span className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-foreground">
              {displayServiceName(item.name)}
            </span>
          </button>
        </div>
        <div className="min-w-0">
          <PriceText item={item} />
          <div className="flex min-w-0 items-center justify-between gap-2">
            {meta ? (
              <p className="min-w-0 flex-1 break-words text-[13px] leading-snug text-muted-foreground">
                {meta}
              </p>
            ) : (
              <span />
            )}
            {toggle}
          </div>
        </div>
        {(item.detail || item.description) && (
          <div className="mt-1">
            <ItemBody item={item} />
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
          is_active: initial.is_active,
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
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center panel-btn bg-background/80"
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
            onChange={(e) => setPriceReais(maskPriceInput(e.target.value))}
            onBlur={(e) => setPriceReais(formatPriceOnBlur(e.target.value))}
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
      <button
        disabled={saving}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0",
        )}
      >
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
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center panel-btn bg-background/80"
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
          onChange={(e) => setPriceReais(maskPriceInput(e.target.value))}
          onBlur={(e) => setPriceReais(formatPriceOnBlur(e.target.value))}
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
                    {displayServiceName(service.name)}
                    {!service.is_active && " (inativo)"}
                  </span>
                </label>
                {item && (
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    aria-label={`Quantidade de ${displayServiceName(service.name)}`}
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
                    className="min-h-[44px] w-20 shrink-0 panel-btn border border-border bg-card px-2 text-center text-sm tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                )}
              </div>
            );
          })}
      </fieldset>
      <Button
        disabled={saving}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0",
        )}
      >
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
              className="absolute top-2 right-2 grid min-h-[44px] min-w-[44px] place-items-center panel-btn bg-background/80"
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
          onChange={(e) => setPriceReais(maskPriceInput(e.target.value))}
          onBlur={(e) => setPriceReais(formatPriceOnBlur(e.target.value))}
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
      <button
        disabled={saving}
        className={cn(
          solidPillCls,
          "w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0",
        )}
      >
        {saving ? "Salvando..." : "Salvar"}
      </button>
    </form>
  );
}

export { Modal } from "@/components/modal";
