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
import { planDraftSchema, type PlanBenefitDraft } from "@/lib/subscription-model";
import { optimizedImageUrl, storagePathFromUrl } from "@/lib/image";
import { imageFileProblem } from "@/lib/image-file";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { cn } from "@/lib/utils";
import { ViewToggle } from "@/components/view-toggle";
import { CATALOG_VIEWS, type ViewMode } from "@/lib/view-modes";
import { Modal } from "@/components/modal";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { assertDeleted, inputCls, ReadOnlyNotice, type Pro } from "@/components/catalogo-shared";
import { Clock, Pencil, Plus, Power, Sparkles, Tag, Trash2, Upload, X } from "lucide-react";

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
        <div className="skeleton h-32" role="status" aria-label="Carregando catálogo" />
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
          <TabsList className="w-full justify-start">
            <TabsTrigger value="servicos">Serviços</TabsTrigger>
            <TabsTrigger value="planos">Planos</TabsTrigger>
            <TabsTrigger value="produtos">Produtos</TabsTrigger>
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

  const { data: services } = useQuery({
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
        const ext = image.name.split(".").pop();
        const path = `${pro.user_id}/services/${serviceId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, image, {
            upsert: true,
            contentType: image.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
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
      />
      {(services ?? []).length === 0 ? (
        <CatalogEmpty
          message="Crie o primeiro serviço para começar a receber agendamentos."
          actionLabel="Criar serviço"
          onAction={() => setEditing({ duration_minutes: 30 })}
          readOnly={readOnly}
        />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {(services ?? []).map((s) => (
            <CatalogRow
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
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          {(services ?? []).map((s) => (
            <CatalogCard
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

  const { data: planos, error: plansError } = useQuery({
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
        const ext = image.name.split(".").pop();
        const path = `${pro.user_id}/planos/${planoId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, image, {
            upsert: true,
            contentType: image.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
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

  return (
    <>
      {readOnly && <ReadOnlyNotice />}
      {(plansError || schemaError) && (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível carregar os planos. Tente novamente.
        </p>
      )}
      {inclusion && !inclusion.ready && (
        <p role="status" className="text-sm text-muted-foreground">
          A configuração de assinaturas está pendente. A criação e edição de benefícios estarão
          disponíveis após a instalação.
        </p>
      )}
      <div className="card-elevated p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="font-semibold">Assinaturas com Stripe</p>
          <p className="text-xs text-muted-foreground">
            Cria/atualiza produtos e preços e configura o portal do cliente. Exige conta Connect
            ativa.
          </p>
        </div>
        <button
          type="button"
          disabled={planReadOnly || publish.isPending}
          onClick={() => publish.mutate()}
          className="btn-pill-outline inline-flex items-center gap-2 min-h-[44px] disabled:opacity-60"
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
      />
      {(planos ?? []).length === 0 ? (
        <CatalogEmpty
          message="Crie o primeiro plano para oferecer assinaturas ou pacotes."
          actionLabel="Criar plano"
          onAction={() => setEditing({})}
          readOnly={planReadOnly}
        />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {(planos ?? []).map((p) => (
            <CatalogRow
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
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          {(planos ?? []).map((p) => (
            <CatalogCard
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

function ProdutosTab({ pro, readOnly }: { pro: Pro; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Produto> | null>(null);
  const [view, setView] = useState<ViewMode>("list");

  const { data: produtos } = useQuery({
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
        const ext = image.name.split(".").pop();
        const path = `${pro.user_id}/produtos/${produtoId}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("brand-assets")
          .upload(path, image, {
            upsert: true,
            contentType: image.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
          });
        if (uploadError) throw uploadError;
        const { data: signed, error: signErr } = await supabase.storage
          .from("brand-assets")
          .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
        if (signErr) throw signErr;
        image_url = signed.signedUrl;
      }
      if (p.id) {
        // Concorrência otimista (mesmo motivo do serviço).
        let query = supabase
          .from(db.produtos)
          .update({
            name: p.name!,
            price_cents: p.price_cents ?? 0,
            description: p.description ?? null,
            image_url,
            is_active: p.is_active ?? true,
          })
          .eq("id", p.id)
          .eq("professional_id", pro.id);
        if (p.updated_at) query = query.eq("updated_at", p.updated_at);
        const { data: updated, error } = await query.select("id");
        if (error) throw error;
        if (!updated || updated.length === 0) {
          throw new Error("Este produto foi alterado em outra sessão. Recarregue antes de salvar.");
        }
      } else {
        const { error } = await supabase.from(db.produtos).insert({
          id: produtoId,
          professional_id: pro.id,
          name: p.name!,
          price_cents: p.price_cents ?? 0,
          description: p.description ?? null,
          image_url,
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["produtos"] });
      setEditing(null);
      toast.success("Produto salvo!");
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
      />
      {(produtos ?? []).length === 0 ? (
        <CatalogEmpty
          message="Cadastre itens para vender no seu estabelecimento."
          actionLabel="Criar produto"
          onAction={() => setEditing({})}
          readOnly={readOnly}
        />
      ) : view === "list" ? (
        <div className="grid gap-3">
          {(produtos ?? []).map((p) => (
            <CatalogRow
              key={p.id}
              item={p}
              readOnly={readOnly}
              onEdit={() => setEditing(p)}
              onDelete={() => {
                if (confirm("Excluir este produto?")) remove.mutate(p.id);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          {(produtos ?? []).map((p) => (
            <CatalogCard
              key={p.id}
              item={p}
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
};

function CatalogHeader({
  countLabel,
  onCreateLabel,
  onCreate,
  view,
  onViewChange,
  readOnly,
}: {
  countLabel: string;
  onCreateLabel: string;
  onCreate: () => void;
  view: ViewMode;
  onViewChange: (v: ViewMode) => void;
  readOnly?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="ui-badge">{countLabel}</span>
      <div className="flex items-center gap-2">
        <ViewToggle value={view} onChange={onViewChange} availableViews={CATALOG_VIEWS} />
        {!readOnly && (
          <button onClick={onCreate} className="btn-brand inline-flex items-center gap-2">
            <Plus className="h-4 w-4" /> {onCreateLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function CatalogEmpty({
  message,
  actionLabel,
  onAction,
  readOnly,
}: {
  message: string;
  actionLabel: string;
  onAction: () => void;
  readOnly?: boolean;
}) {
  return (
    <div className="card-elevated py-14 px-6 text-center">
      <span className="ui-icon-bubble h-14 w-14 mx-auto grid place-items-center rounded-2xl">
        <Sparkles className="h-6 w-6" />
      </span>
      <p className="font-bold mt-4 text-foreground">Comece por aqui</p>
      <p className="text-sm text-muted-foreground mt-1 max-w-xs mx-auto leading-relaxed">
        {message}
      </p>
      {!readOnly && (
        <button onClick={onAction} className="btn-brand inline-flex items-center gap-2 mt-5">
          <Plus className="h-4 w-4" /> {actionLabel}
        </button>
      )}
    </div>
  );
}

function CatalogRow({
  item,
  onEdit,
  onDelete,
  readOnly,
}: {
  item: CatalogItem;
  onEdit: () => void;
  onDelete: () => void;
  readOnly?: boolean;
}) {
  return (
    <div
      className={cn(
        "card-elevated p-3 sm:p-4 transition-shadow hover:shadow-md",
        !item.is_active && "opacity-70",
      )}
    >
      <div className="flex items-center gap-3 sm:gap-4">
        {item.image_url ? (
          <img
            src={optimizedImageUrl(item.image_url, 128) ?? item.image_url}
            alt={item.name}
            loading="lazy"
            decoding="async"
            className="h-14 w-14 rounded-xl object-cover shrink-0 aspect-square border border-border"
          />
        ) : (
          <span className="h-14 w-14 rounded-xl grid place-items-center shrink-0 bg-secondary text-muted-foreground border border-border">
            <Tag className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="font-bold truncate text-foreground">{item.name}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-sm text-muted-foreground">
            {item.duration_minutes != null && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 shrink-0" /> {item.duration_minutes} min
              </span>
            )}
            {!item.is_active && (
              <span className="inline-flex items-center gap-1">
                <Power className="h-3.5 w-3.5 shrink-0" /> Inativo
              </span>
            )}
          </div>
          {item.description && (
            <p className="text-sm text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
              {item.description}
            </p>
          )}
        </div>
        <div className="shrink-0 flex flex-col items-end gap-1.5">
          <span className="text-lg font-black tracking-tight ui-accent-text">
            {formatBRL(Math.round(item.price_cents))}
          </span>
          <div className="flex gap-1">
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={onEdit}
                  aria-label="Editar"
                  className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  aria-label="Excluir"
                  className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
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
}: {
  item: CatalogItem;
  onEdit: () => void;
  onDelete: () => void;
  readOnly?: boolean;
}) {
  return (
    <div className="card-elevated overflow-hidden flex flex-col group">
      <div className="relative overflow-hidden">
        {item.image_url ? (
          <img
            src={optimizedImageUrl(item.image_url, 800) ?? item.image_url}
            alt={item.name}
            loading="lazy"
            decoding="async"
            className="w-full aspect-[4/3] object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
        ) : (
          <span className="w-full aspect-[4/3] grid place-items-center bg-secondary text-muted-foreground">
            <Tag className="h-8 w-8" />
          </span>
        )}
        {item.duration_minutes != null && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-background/90 backdrop-blur px-2.5 py-1 text-[11px] font-bold text-foreground border border-border">
            <Clock className="h-3 w-3" /> {item.duration_minutes} min
          </span>
        )}
        {!item.is_active && (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-background/90 backdrop-blur px-2.5 py-1 text-[11px] font-bold text-muted-foreground border border-border">
            <Power className="h-3 w-3" /> Inativo
          </span>
        )}
      </div>
      <div className="p-3.5 sm:p-4 flex flex-col gap-1.5 flex-1">
        <p className="font-bold truncate text-sm sm:text-base text-foreground">{item.name}</p>
        <p className="text-lg font-black tracking-tight ui-accent-text">
          {formatBRL(Math.round(item.price_cents))}
        </p>
        {item.description && (
          <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
            {item.description}
          </p>
        )}
        {!readOnly && (
          <div className="flex gap-2 mt-auto pt-3">
            <button
              onClick={onEdit}
              className="btn-outline-brand inline-flex items-center justify-center gap-1.5 text-sm !py-2 flex-1"
            >
              <Pencil className="h-4 w-4 shrink-0" />
              <span className="max-sm:sr-only">Editar</span>
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label="Excluir"
              className="btn-outline-brand inline-flex min-h-[44px] min-w-[44px] items-center justify-center !py-2 px-3 text-destructive"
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
      <h2 className="text-2xl font-black tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} serviço
      </h2>

      <div>
        <span className="text-sm font-medium">Foto (opcional)</span>
        {preview ? (
          <div className="relative mt-1 w-full h-36 rounded-lg overflow-hidden border border-border">
            <img src={preview} alt="Preview" className="w-full h-full object-cover" />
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
            className="w-full mt-1 min-h-[44px] rounded-lg border-2 border-dashed border-border flex items-center justify-center gap-2 text-sm text-muted-foreground hover:bg-muted transition-colors"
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
      <button disabled={saving} className="btn-brand w-full disabled:opacity-60">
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
      <h2 className="text-2xl font-black tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} plano
      </h2>

      {draftRestored && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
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
          <div className="relative mt-1 w-full h-36 rounded-lg overflow-hidden border border-border">
            <img src={preview} alt="Preview" className="w-full h-full object-cover" />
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
            className="w-full mt-1 min-h-[44px] rounded-lg border-2 border-dashed border-border flex items-center justify-center gap-2 text-sm text-muted-foreground hover:bg-muted transition-colors"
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
      <label className="block">
        <span className="text-sm font-medium">Periodicidade</span>
        <select
          value={periodicity}
          onChange={(e) => setPeriodicity(e.target.value === "annually" ? "annually" : "monthly")}
          className={inputCls}
        >
          <option value="monthly">Mensal</option>
          <option value="annually">Anual</option>
        </select>
      </label>
      <label className="flex items-center gap-3 min-h-11 text-sm">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => setIsActive(e.target.checked)}
          className="h-4 w-4 accent-primary"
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
              <div key={service.id} className="flex items-center gap-3 py-2 border-b border-border">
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
                    className="h-4 w-4 shrink-0 accent-primary"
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
                    className="w-20 min-h-11 rounded-md border border-input bg-background px-2 text-sm"
                  />
                )}
              </div>
            );
          })}
      </fieldset>
      <Button disabled={saving} className="btn-brand w-full min-h-11 disabled:opacity-60">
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
          price_cents: cents,
          description: description || null,
          image_url: initial.image_url,
          image: imageFile ?? undefined,
        });
      }}
      className="space-y-4"
    >
      <h2 className="text-2xl font-black tracking-tight text-foreground">
        {initial.id ? "Editar" : "Novo"} produto
      </h2>

      <div>
        <span className="text-sm font-medium">Foto (opcional)</span>
        {preview ? (
          <div className="relative mt-1 w-full h-36 rounded-lg overflow-hidden border border-border">
            <img src={preview} alt="Preview" className="w-full h-full object-cover" />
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
            className="w-full mt-1 min-h-[44px] rounded-lg border-2 border-dashed border-border flex items-center justify-center gap-2 text-sm text-muted-foreground hover:bg-muted transition-colors"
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
        <span className="text-sm font-medium">Descrição do produto (opcional)</span>
        <textarea
          rows={4}
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descreva o produto, tamanho, marca..."
          className={inputCls}
        />
      </label>
      <button disabled={saving} className="btn-brand w-full disabled:opacity-60">
        {saving ? "Salvando..." : "Salvar"}
      </button>
    </form>
  );
}

export { Modal } from "@/components/modal";
