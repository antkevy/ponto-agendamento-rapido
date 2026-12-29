import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Palette,
  Pencil,
  Plus,
  Rocket,
  Scissors,
  ShoppingBag,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ImageUpload } from "@/components/image-upload";
import { PhoneInput } from "@/components/phone-input";
import { useAuth } from "@/hooks/use-auth";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { assertRowsAffected } from "@/lib/update-result";
import { formatBRL, slugify, WEEKDAYS_PT } from "@/lib/booking";
import { parsePriceBRL as parsePriceBR } from "@/lib/deposit";
import {
  DEFAULT_DAY,
  initialDays,
  planScheduleReplacement,
  type DayDraft,
} from "@/lib/onboarding-schedule";
import { isValidPhoneBR } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { formatPriceOnBlur, maskPriceInput } from "@/lib/money-input";

type Pro = NonNullable<NonNullable<ReturnType<typeof useMyProfessional>>["data"]>;
type StepId = 1 | 2 | 3 | 4 | 5 | 6;

const TOTAL_STEPS = 6;
const SLUG_PATTERN = /^[a-z0-9-]{3,60}$/;

const STEPS: Array<{ id: StepId; short: string; icon: typeof UserRound }> = [
  { id: 1, short: "Identidade", icon: UserRound },
  { id: 2, short: "Marca", icon: Palette },
  { id: 3, short: "Serviços", icon: Scissors },
  { id: 4, short: "Extras", icon: ShoppingBag },
  { id: 5, short: "Horários", icon: CalendarClock },
  { id: 6, short: "Publicar", icon: Rocket },
];

const CATEGORIES = [
  "Barbearia",
  "Salão de beleza",
  "Estética",
  "Manicure",
  "Lash designer",
  "Personal trainer",
  "Terapeuta",
  "Veterinário",
];

function toCents(value: string): number {
  return parsePriceBR(value) ?? 0;
}

export function OnboardingWizard() {
  const { user } = useAuth();
  const router = useRouter();
  const { data: pro, isLoading } = useMyProfessional();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [step, setStep] = useState<StepId>(1);
  const resumed = useRef(false);
  const storageKey = user ? `agendai.onboarding.step:${user.id}` : null;

  useEffect(() => {
    if (pro?.id) setProfileId(pro.id);
  }, [pro?.id]);

  // Retoma de onde parou: progresso local ou, na primeira visita, pelos dados já salvos.
  useEffect(() => {
    if (resumed.current || isLoading || !user) return;
    resumed.current = true;
    const saved = storageKey ? localStorage.getItem(storageKey) : null;
    if (saved) {
      const n = Number(saved);
      if (n >= 1 && n <= TOTAL_STEPS) {
        setStep(n as StepId);
        return;
      }
    }
    if (!pro) return;
    void (async () => {
      const [services, hours] = await Promise.all([
        supabase
          .from(db.servicos)
          .select("id", { count: "exact", head: true })
          .eq("professional_id", pro.id),
        supabase
          .from(db.horarios)
          .select("id", { count: "exact", head: true })
          .eq("professional_id", pro.id),
      ]);
      if (!services.count) setStep(3);
      else if (!hours.count) setStep(5);
      else setStep(6);
    })();
  }, [isLoading, pro, user, storageKey]);

  function go(next: StepId) {
    setStep(next);
    if (storageKey) localStorage.setItem(storageKey, String(next));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function finish() {
    if (storageKey) localStorage.removeItem(storageKey);
    toast.success("Página publicada! Bem-vindo à Zodyn.");
    router.navigate({ to: "/app" });
  }

  return (
    <div className="relative isolate min-h-screen overflow-hidden bg-page-gradient">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80"
        style={{
          background:
            "radial-gradient(circle at 50% 0%, color-mix(in oklab, var(--primary) 16%, transparent) 0%, transparent 70%)",
        }}
      />
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <BrandLogo to="/app" size="sm" />
          <Link
            to="/app"
            className="inline-flex min-h-[44px] items-center text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Pular por agora
          </Link>
        </div>
        <div className="h-1 w-full bg-muted/60" role="presentation">
          <div
            className="h-full rounded-r-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${(step / TOTAL_STEPS) * 100}%` }}
          />
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
        <div className="mb-4 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-primary">
            <Sparkles className="h-3.5 w-3.5" /> Configuração guiada
          </span>
          <span className="text-xs font-semibold text-muted-foreground">
            Passo {step} de {TOTAL_STEPS}
          </span>
        </div>

        <ol className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Etapas">
          {STEPS.map((s) => {
            const state = s.id === step ? "current" : s.id < step ? "done" : "todo";
            const Icon = s.icon;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => (s.id < step ? go(s.id) : undefined)}
                  disabled={s.id >= step}
                  aria-current={state === "current" ? "step" : undefined}
                  className={cn(
                    "flex w-full min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border px-2 py-2 text-[11px] font-bold uppercase tracking-wide transition-all sm:text-xs",
                    state === "current" &&
                      "border-primary bg-primary text-primary-foreground shadow-lg shadow-primary/25",
                    state === "done" &&
                      "border-[var(--success)]/25 bg-[var(--success)]/10 text-[var(--success)] hover:bg-[var(--success)]/20",
                    state === "todo" && "border-transparent bg-muted/60 text-muted-foreground",
                  )}
                >
                  {state === "done" ? (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{s.short}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <section key={step} className="ui-card-glass animate-fade-in-up p-5 sm:p-8">
          {step === 1 && (
            <IdentityStep
              pro={pro ?? null}
              onDone={(id) => {
                setProfileId(id);
                go(2);
              }}
            />
          )}
          {step === 2 && (
            <ContactStep
              pro={pro ?? null}
              profileId={profileId}
              onBack={() => go(1)}
              onNext={() => go(3)}
            />
          )}
          {step === 3 && (
            <ServicesStep profileId={profileId} onBack={() => go(2)} onNext={() => go(4)} />
          )}
          {step === 4 && (
            <ProductsStep profileId={profileId} onBack={() => go(3)} onNext={() => go(5)} />
          )}
          {step === 5 && (
            <ScheduleStep profileId={profileId} onBack={() => go(4)} onNext={() => go(6)} />
          )}
          {step === 6 && (
            <ReviewStep profileId={profileId} onEdit={go} onFinish={finish} onBack={() => go(5)} />
          )}
        </section>

        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs leading-relaxed text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
          Pode ficar tranquilo: o progresso é salvo a cada etapa. Você pode alterar tudo depois pelo
          painel.
        </p>
      </main>
    </div>
  );
}

function StepHeading({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: typeof UserRound;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-6 flex items-start gap-3">
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0">
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{title}</h1>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground sm:text-base">
          {subtitle}
        </p>
      </div>
    </div>
  );
}

function LabeledField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-foreground">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function StepFooter({
  onBack,
  onSkip,
  submitLabel,
  onSubmit,
  saving,
  disabled,
}: {
  onBack?: () => void;
  onSkip?: () => void;
  submitLabel: string;
  onSubmit: () => void;
  saving?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="mt-8 space-y-4 border-t border-border/60 pt-5">
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Voltar
          </button>
        ) : (
          <span />
        )}
        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Pular esta etapa
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={onSubmit}
        disabled={saving || disabled}
        className="btn-brand flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-base font-black disabled:cursor-not-allowed disabled:opacity-60"
      >
        {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
        {submitLabel}
        {!saving && <ArrowRight className="h-5 w-5" />}
      </button>
    </div>
  );
}

type SlugState = "idle" | "checking" | "available" | "taken" | "invalid";

function IdentityStep({ pro, onDone }: { pro: Pro | null; onDone: (profileId: string) => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [businessName, setBusinessName] = useState(pro?.business_name ?? "");
  const [ownerName, setOwnerName] = useState(pro?.owner_name ?? "");
  const [category, setCategory] = useState(pro?.category ?? "");
  const [slug, setSlug] = useState(pro?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(Boolean(pro?.slug));
  const [slugState, setSlugState] = useState<SlugState>("idle");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!slugEdited) setSlug(slugify(businessName));
  }, [businessName, slugEdited]);

  // Disponibilidade do link: consulta pública por slug (coluna pública).
  useEffect(() => {
    const value = slug.trim().toLowerCase();
    if (!value) {
      setSlugState("idle");
      return;
    }
    if (!SLUG_PATTERN.test(value)) {
      setSlugState("invalid");
      return;
    }
    setSlugState("checking");
    let cancelled = false;
    const timer = setTimeout(async () => {
      let query = supabase.from(db.profissionais).select("slug").eq("slug", value).limit(1);
      if (pro?.id) query = query.neq("id", pro.id);
      const { data, error } = await query;
      if (cancelled) return;
      if (error) {
        setSlugState("idle");
        return;
      }
      setSlugState(data && data.length > 0 ? "taken" : "available");
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [slug, pro?.id]);

  async function save() {
    if (!user) return;
    const name = businessName.trim();
    if (!name) {
      toast.error("Informe o nome do seu negócio.");
      return;
    }
    const finalSlug = (slug.trim().toLowerCase() || slugify(name)).slice(0, 60);
    if (!SLUG_PATTERN.test(finalSlug)) {
      toast.error("Use de 3 a 60 letras minúsculas, números ou hífens no link.");
      return;
    }
    if (slugState === "taken") {
      toast.error("Este link já está em uso. Escolha outro.");
      return;
    }
    setSaving(true);
    try {
      if (pro) {
        assertRowsAffected(
          await supabase
            .from(db.profissionais)
            .update({
              business_name: name,
              owner_name: ownerName.trim() || null,
              category: category.trim() || null,
              slug: finalSlug,
            })
            .eq("id", pro.id)
            .select("id"),
        );
        await qc.invalidateQueries({ queryKey: ["my-professional"] });
        onDone(pro.id);
      } else {
        const { data, error } = await supabase
          .from(db.profissionais)
          .insert({
            user_id: user.id,
            business_name: name,
            slug: finalSlug,
            owner_name: ownerName.trim() || null,
            category: category.trim() || null,
          })
          .select("id")
          .single();
        if (error) throw error;
        await qc.invalidateQueries({ queryKey: ["my-professional"] });
        onDone(data.id);
      }
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      toast.error(
        code === "23505"
          ? "Este link já está em uso. Escolha outro."
          : "Não foi possível salvar. Tente novamente.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <StepHeading
        icon={UserRound}
        title="Sua identidade"
        subtitle="Comece pelo nome e pela área. A partir disso, criamos o endereço da sua página."
      />
      <div className="space-y-4">
        <LabeledField label="Nome profissional ou do negócio">
          <input
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Ex.: Barbearia do João"
            className="ui-field-input"
            autoFocus
          />
        </LabeledField>
        <LabeledField label="Seu nome (opcional)">
          <input
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            placeholder="Como você quer ser chamado"
            className="ui-field-input"
          />
        </LabeledField>
        <div>
          <span className="mb-1.5 block text-sm font-semibold text-foreground">
            Qual é sua área?
          </span>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                data-selected={category === c}
                onClick={() => setCategory(category === c ? "" : c)}
                className="chip text-sm"
              >
                {c}
              </button>
            ))}
          </div>
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Ou escreva outra área"
            className="ui-field-input mt-2"
          />
        </div>
        <LabeledField
          label="Link da sua página"
          hint={
            <span
              className={cn(
                "inline-flex items-center gap-1",
                slugState === "available" && "text-[var(--success)]",
                slugState === "taken" && "text-destructive",
                slugState === "invalid" && "text-[var(--warning)]",
              )}
            >
              {slugState === "checking" && <Loader2 className="h-3 w-3 animate-spin" />}
              {slugState === "available" && <Check className="h-3 w-3" />}
              {slugState === "checking"
                ? "Verificando disponibilidade…"
                : slugState === "available"
                  ? "Link disponível!"
                  : slugState === "taken"
                    ? "Este link já está em uso. Escolha outro."
                    : slugState === "invalid"
                      ? "Use de 3 a 60 letras minúsculas, números ou hífens."
                      : "Seus clientes vão acessar por este endereço."}
            </span>
          }
        >
          <div className="flex min-h-[52px] items-center rounded-2xl border border-border bg-[var(--input-bg)] pl-3 transition-colors focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/20">
            <span className="shrink-0 text-sm font-medium text-muted-foreground">/p/</span>
            <input
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9-]/g, "-")
                    .replace(/-+/g, "-"),
                );
              }}
              placeholder="barbearia-do-joao"
              className="min-w-0 flex-1 bg-transparent px-1 py-3 text-sm outline-none"
              spellCheck={false}
            />
          </div>
        </LabeledField>
      </div>
      <StepFooter
        onSubmit={save}
        saving={saving}
        disabled={slugState === "checking" || slugState === "taken" || slugState === "invalid"}
        submitLabel="Salvar e continuar"
      />
    </>
  );
}

function ContactStep({
  pro,
  profileId,
  onBack,
  onNext,
}: {
  pro: Pro | null;
  profileId: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [logoUrl, setLogoUrl] = useState(pro?.logo_url ?? "");
  const [phone, setPhone] = useState(pro?.phone ?? "");
  const [instagram, setInstagram] = useState(pro?.instagram ?? "");
  const [address, setAddress] = useState(pro?.address ?? "");
  const [city, setCity] = useState(pro?.city ?? "");
  const [description, setDescription] = useState(pro?.description ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!profileId) return;
    if (phone && !isValidPhoneBR(phone)) {
      toast.error("Informe um WhatsApp válido com DDD.");
      return;
    }
    setSaving(true);
    try {
      assertRowsAffected(
        await supabase
          .from(db.profissionais)
          .update({
            logo_url: logoUrl.trim() || null,
            phone: phone || null,
            instagram: instagram.trim().replace(/^@/, "") || null,
            address: address.trim() || null,
            city: city.trim() || null,
            description: description.trim() || null,
          })
          .eq("id", profileId)
          .select("id"),
      );
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      onNext();
    } catch {
      toast.error("Não foi possível salvar seus dados. Tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <StepHeading
        icon={Palette}
        title="Sua marca e contato"
        subtitle="A foto ajuda seus clientes a reconhecer você. Os outros dados facilitam o contato."
      />
      <div className="space-y-4">
        <div>
          <span className="mb-1.5 block text-sm font-semibold text-foreground">
            Foto ou logotipo (opcional)
          </span>
          <ImageUpload
            value={logoUrl}
            onChange={setLogoUrl}
            folder="logo"
            label="Foto ou logotipo"
          />
        </div>
        <LabeledField label="WhatsApp" hint="Aparece na sua página pública para contato.">
          <PhoneInput value={phone} onChange={setPhone} className="ui-field-input" />
        </LabeledField>
        <LabeledField label="Instagram (opcional)">
          <input
            value={instagram}
            onChange={(e) => setInstagram(e.target.value)}
            placeholder="@seu_perfil"
            className="ui-field-input"
          />
        </LabeledField>
        <LabeledField label="Endereço (opcional)">
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Rua, número, bairro"
            className="ui-field-input"
          />
        </LabeledField>
        <LabeledField label="Cidade (opcional)">
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="Ex.: São Paulo"
            className="ui-field-input"
          />
        </LabeledField>
        <LabeledField label="Descrição da sua página (opcional)">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Conte em uma frase o que você faz."
            rows={3}
            className="ui-field-input resize-y"
          />
        </LabeledField>
      </div>
      <StepFooter
        onBack={onBack}
        onSkip={onNext}
        onSubmit={save}
        saving={saving}
        submitLabel="Salvar e continuar"
      />
    </>
  );
}

type ServiceDraft = { key: string; name: string; price: string; duration: string };

function newServiceDraft(): ServiceDraft {
  return {
    key: crypto.randomUUID(),
    name: "",
    price: "",
    duration: "30",
  };
}

function ServicesStep({
  profileId,
  onBack,
  onNext,
}: {
  profileId: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<ServiceDraft[]>([newServiceDraft()]);
  const [saving, setSaving] = useState(false);

  const { data: existing } = useQuery({
    queryKey: ["services", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("*")
        .eq("professional_id", profileId!)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });

  function updateRow(key: string, patch: Partial<ServiceDraft>) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function save() {
    if (!profileId) return;
    const filled = rows.filter(
      (r) => r.name.trim() || r.price.trim() || r.duration.trim() !== "30",
    );
    const valid = filled.filter((r) => r.name.trim());
    if (filled.length !== valid.length) {
      toast.error("Preencha o nome de cada serviço ou remova o item vazio.");
      return;
    }
    for (const row of valid) {
      const duration = Number(row.duration);
      if (!Number.isFinite(duration) || duration < 15 || duration > 480) {
        toast.error("Informe uma duração entre 15 e 480 minutos.");
        return;
      }
      if (row.price.trim() && parsePriceBR(row.price) === null) {
        toast.error("Preço inválido. Use, por exemplo, 40 ou 40,50.");
        return;
      }
    }
    if (valid.length === 0 && (existing?.length ?? 0) === 0) {
      toast.error("Cadastre pelo menos um serviço.");
      return;
    }
    if (valid.length === 0) {
      onNext();
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from(db.servicos).insert(
        valid.map((row) => ({
          professional_id: profileId,
          name: row.name.trim(),
          price_cents: toCents(row.price),
          duration_minutes: Number(row.duration),
        })),
      );
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["services"] });
      toast.success(valid.length > 1 ? "Serviços salvos!" : "Serviço salvo!");
      onNext();
    } catch {
      toast.error("Não foi possível salvar os serviços. Tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <StepHeading
        icon={Scissors}
        title="Seus serviços"
        subtitle="O que o cliente poderá agendar. Preencha nome, preço e duração de cada item."
      />
      {(existing?.length ?? 0) > 0 && (
        <div className="mb-4 rounded-2xl border border-[var(--success)]/30 bg-[var(--success)]/10 p-3">
          <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-[var(--success)]">
            Já cadastrados
          </p>
          <ul className="space-y-1">
            {existing!.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
                  <span className="truncate font-medium">{s.name}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {formatBRL(s.price_cents)} · {s.duration_minutes} min
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="space-y-3">
        {rows.map((row, index) => (
          <div
            key={row.key}
            className="rounded-2xl border border-border/70 bg-card/60 p-4 backdrop-blur-sm space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Serviço {index + 1}
              </span>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  aria-label="Remover serviço"
                  className="grid min-h-[36px] min-w-[36px] place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            <input
              value={row.name}
              onChange={(e) => updateRow(row.key, { name: e.target.value })}
              placeholder="Ex.: Corte masculino"
              className="ui-field-input"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                  Preço (R$)
                </span>
                <input
                  value={row.price}
                  onChange={(e) => updateRow(row.key, { price: maskPriceInput(e.target.value) })}
                  onBlur={(e) => updateRow(row.key, { price: formatPriceOnBlur(e.target.value) })}
                  placeholder="40,00"
                  inputMode="decimal"
                  className="ui-field-input"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                  Duração (min)
                </span>
                <input
                  value={row.duration}
                  onChange={(e) => updateRow(row.key, { duration: e.target.value })}
                  type="number"
                  min={15}
                  max={480}
                  step={5}
                  inputMode="numeric"
                  className="ui-field-input"
                />
              </label>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setRows((current) => [...current, newServiceDraft()])}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-transparent text-sm font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <Plus className="h-4 w-4" /> Adicionar outro serviço
        </button>
      </div>
      <StepFooter
        onBack={onBack}
        onSubmit={save}
        saving={saving}
        submitLabel="Salvar e continuar"
      />
    </>
  );
}

type ProductDraft = { key: string; name: string; price: string };

function newProductDraft(): ProductDraft {
  return { key: crypto.randomUUID(), name: "", price: "" };
}

function ProductsStep({
  profileId,
  onBack,
  onNext,
}: {
  profileId: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<ProductDraft[]>([newProductDraft()]);
  const [saving, setSaving] = useState(false);

  const { data: existing } = useQuery({
    queryKey: ["produtos", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.produtos)
        .select("*")
        .eq("professional_id", profileId!)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });

  function updateRow(key: string, patch: Partial<ProductDraft>) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function save() {
    if (!profileId) return;
    const filled = rows.filter((r) => r.name.trim() || r.price.trim());
    const valid = filled.filter((r) => r.name.trim());
    if (filled.length !== valid.length) {
      toast.error("Preencha o nome de cada produto ou remova o item vazio.");
      return;
    }
    for (const row of valid) {
      if (row.price.trim() && parsePriceBR(row.price) === null) {
        toast.error("Preço inválido. Use, por exemplo, 25 ou 25,90.");
        return;
      }
    }
    if (valid.length === 0) {
      onNext();
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from(db.produtos).insert(
        valid.map((row) => ({
          professional_id: profileId,
          name: row.name.trim(),
          price_cents: toCents(row.price),
        })),
      );
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["produtos"] });
      onNext();
    } catch {
      toast.error("Não foi possível salvar os produtos. Tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <StepHeading
        icon={ShoppingBag}
        title="Produtos e extras"
        subtitle="Opcional. Se você vende produtos, cadastre-os agora para oferecer durante o agendamento."
      />
      {(existing?.length ?? 0) > 0 && (
        <div className="mb-4 rounded-2xl border border-[var(--success)]/30 bg-[var(--success)]/10 p-3">
          <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-[var(--success)]">
            Já cadastrados
          </p>
          <ul className="space-y-1">
            {existing!.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
                  <span className="truncate font-medium">{p.name}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">{formatBRL(p.price_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="space-y-3">
        {rows.map((row, index) => (
          <div
            key={row.key}
            className="rounded-2xl border border-border/70 bg-card/60 p-4 backdrop-blur-sm space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Produto {index + 1}
              </span>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  aria-label="Remover produto"
                  className="grid min-h-[36px] min-w-[36px] place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            <input
              value={row.name}
              onChange={(e) => updateRow(row.key, { name: e.target.value })}
              placeholder="Ex.: Pomada modeladora"
              className="ui-field-input"
            />
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                Preço (R$)
              </span>
              <input
                value={row.price}
                onChange={(e) => updateRow(row.key, { price: maskPriceInput(e.target.value) })}
                onBlur={(e) => updateRow(row.key, { price: formatPriceOnBlur(e.target.value) })}
                placeholder="25,00"
                inputMode="decimal"
                className="ui-field-input"
              />
            </label>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setRows((current) => [...current, newProductDraft()])}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-transparent text-sm font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <Plus className="h-4 w-4" /> Adicionar produto
        </button>
      </div>
      <StepFooter
        onBack={onBack}
        onSkip={onNext}
        onSubmit={save}
        saving={saving}
        submitLabel="Salvar e continuar"
      />
    </>
  );
}

function ScheduleStep({
  profileId,
  onBack,
  onNext,
}: {
  profileId: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const qc = useQueryClient();
  const [days, setDays] = useState<DayDraft[] | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: existing } = useQuery({
    queryKey: ["availability", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("*")
        .eq("professional_id", profileId!)
        .order("weekday")
        .order("start_time");
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (days === null && existing) setDays(initialDays(existing));
  }, [existing, days]);

  const current = days ?? Array.from({ length: 7 }, () => ({ ...DEFAULT_DAY }));

  function updateDay(weekday: number, patch: Partial<DayDraft>) {
    setDays((prev) => {
      const base = prev ?? Array.from({ length: 7 }, () => ({ ...DEFAULT_DAY }));
      return base.map((d, i) => (i === weekday ? { ...d, ...patch } : d));
    });
  }

  function rangesFor(day: DayDraft): Array<{ start: string; end: string }> {
    if (!day.breakEnabled) return [{ start: day.start, end: day.end }];
    return [
      { start: day.start, end: day.breakStart },
      { start: day.breakEnd, end: day.end },
    ];
  }

  async function save() {
    if (!profileId) return;
    const enabled = current
      .map((d, i) => ({ day: d, weekday: i }))
      .filter(({ day }) => day.enabled);
    if (enabled.length === 0) {
      toast.error("Ative pelo menos um dia de atendimento.");
      return;
    }
    const toInsert: Array<{ weekday: number; start_time: string; end_time: string }> = [];
    for (const { day, weekday } of enabled) {
      for (const range of rangesFor(day)) {
        if (!range.start || !range.end || range.end <= range.start) {
          toast.error(`${WEEKDAYS_PT[weekday]}: o horário final deve ser depois do inicial.`);
          return;
        }
        toInsert.push({
          weekday,
          start_time: `${range.start}:00`,
          end_time: `${range.end}:00`,
        });
      }
    }
    // Substituir, não só inserir: dia desativado ou horário alterado
    // precisa sair do banco, senão a página pública continua oferecendo
    // o horário antigo. Plano mínimo (reaproveita linha com UPDATE).
    const plan = planScheduleReplacement(existing ?? [], toInsert);
    if (plan.insert.length === 0 && plan.update.length === 0 && plan.removeIds.length === 0) {
      onNext();
      return;
    }
    setSaving(true);
    try {
      // Inserir/atualizar antes de apagar: se algo falhar no meio, o
      // estabelecimento nunca fica sem horário nenhum e repetir o
      // salvamento converge para o mesmo plano.
      if (plan.insert.length > 0) {
        const { data, error } = await supabase
          .from(db.horarios)
          .insert(plan.insert.map((r) => ({ professional_id: profileId, ...r })))
          .select("id");
        if (error || !data || data.length !== plan.insert.length) {
          throw error ?? new Error("insert_not_applied");
        }
      }
      for (const { id, range } of plan.update) {
        const { data, error } = await supabase
          .from(db.horarios)
          .update(range)
          .eq("id", id)
          .eq("professional_id", profileId)
          .select("id");
        if (error || !data || data.length !== 1) throw error ?? new Error("update_not_applied");
      }
      if (plan.removeIds.length > 0) {
        const { data, error } = await supabase
          .from(db.horarios)
          .delete()
          .in("id", plan.removeIds)
          .eq("professional_id", profileId)
          .select("id");
        if (error || !data || data.length !== plan.removeIds.length) {
          throw error ?? new Error("delete_not_applied");
        }
      }
      await qc.invalidateQueries({ queryKey: ["availability"] });
      onNext();
    } catch {
      toast.error("Não foi possível salvar os horários. Tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  function applyWeekdays() {
    setDays((prev) => {
      const base = prev ?? Array.from({ length: 7 }, () => ({ ...DEFAULT_DAY }));
      return base.map((d, i) => (i >= 1 && i <= 5 ? { ...d, enabled: true } : d));
    });
  }

  return (
    <>
      <StepHeading
        icon={CalendarClock}
        title="Dias e horários disponíveis"
        subtitle="Ative os dias em que seus clientes poderão agendar e defina o horário de atendimento."
      />
      {(existing?.length ?? 0) > 0 && (
        <p className="mb-4 rounded-2xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
          Você já tem {(existing?.length ?? 0) > 1 ? "faixas de horário" : "uma faixa de horário"}{" "}
          configuradas. Elas serão mantidas; as novas faixas serão somadas.
        </p>
      )}
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={applyWeekdays}
          className="text-xs font-semibold text-accent underline-offset-2 hover:underline"
        >
          Preencher seg–sex (9h–18h)
        </button>
      </div>
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card/60 backdrop-blur-sm divide-y divide-border">
        {WEEKDAYS_PT.map((label, weekday) => {
          const day = current[weekday];
          return (
            <div key={weekday} className="p-3 sm:p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateDay(weekday, { enabled: !day.enabled })}
                  aria-pressed={day.enabled}
                  className={cn(
                    "inline-flex min-h-[44px] min-w-[6.5rem] items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors",
                    day.enabled
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-4 w-4 place-items-center rounded-full border",
                      day.enabled
                        ? "border-accent-foreground bg-accent-foreground/20"
                        : "border-muted-foreground/50",
                    )}
                  >
                    {day.enabled && <Check className="h-3 w-3" />}
                  </span>
                  {label}
                </button>
                {day.enabled && (
                  <div className="flex flex-1 flex-wrap items-center gap-1.5">
                    <input
                      type="time"
                      value={day.start}
                      onChange={(e) => updateDay(weekday, { start: e.target.value })}
                      aria-label={`Início de ${label}`}
                      className="min-h-[44px] rounded-lg border border-border bg-background px-2 text-sm"
                    />
                    <span className="text-muted-foreground">até</span>
                    <input
                      type="time"
                      value={day.end}
                      onChange={(e) => updateDay(weekday, { end: e.target.value })}
                      aria-label={`Fim de ${label}`}
                      className="min-h-[44px] rounded-lg border border-border bg-background px-2 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => updateDay(weekday, { breakEnabled: !day.breakEnabled })}
                      className={cn(
                        "inline-flex min-h-[44px] items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition-colors",
                        day.breakEnabled
                          ? "border-accent bg-accent/10 text-accent"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Clock className="h-3.5 w-3.5" /> Pausa
                    </button>
                  </div>
                )}
              </div>
              {day.enabled && day.breakEnabled && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface/60 p-2">
                  <span className="text-xs font-semibold text-muted-foreground">Pausa:</span>
                  <input
                    type="time"
                    value={day.breakStart}
                    onChange={(e) => updateDay(weekday, { breakStart: e.target.value })}
                    aria-label={`Início da pausa de ${label}`}
                    className="min-h-[40px] rounded-lg border border-border bg-background px-2 text-sm"
                  />
                  <span className="text-muted-foreground">–</span>
                  <input
                    type="time"
                    value={day.breakEnd}
                    onChange={(e) => updateDay(weekday, { breakEnd: e.target.value })}
                    aria-label={`Fim da pausa de ${label}`}
                    className="min-h-[40px] rounded-lg border border-border bg-background px-2 text-sm"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <StepFooter
        onBack={onBack}
        onSkip={onNext}
        onSubmit={save}
        saving={saving}
        submitLabel="Salvar e continuar"
      />
    </>
  );
}

function ReviewStep({
  profileId,
  onEdit,
  onFinish,
  onBack,
}: {
  profileId: string | null;
  onEdit: (step: StepId) => void;
  onFinish: () => void;
  onBack: () => void;
}) {
  const { data: pro } = useMyProfessional();
  const { data: services } = useQuery({
    queryKey: ["services", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("*")
        .eq("professional_id", profileId!)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });
  const { data: produtos } = useQuery({
    queryKey: ["produtos", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.produtos)
        .select("*")
        .eq("professional_id", profileId!)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });
  const { data: horarios } = useQuery({
    queryKey: ["availability", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("*")
        .eq("professional_id", profileId!)
        .order("weekday")
        .order("start_time");
      if (error) throw error;
      return data;
    },
  });

  const openDays = useMemo(() => new Set((horarios ?? []).map((h) => h.weekday)).size, [horarios]);
  const hasServices = (services?.length ?? 0) > 0;

  const summary: Array<{
    step: StepId;
    icon: typeof UserRound;
    title: string;
    lines: string[];
  }> = [
    {
      step: 1,
      icon: UserRound,
      title: "Identidade",
      lines: [
        pro?.business_name ?? "Sem nome definido",
        pro?.slug ? `Página: /p/${pro.slug}` : "Link não definido",
        pro?.category ?? "Área não informada",
      ],
    },
    {
      step: 2,
      icon: Palette,
      title: "Marca e contato",
      lines: [
        pro?.phone ? `WhatsApp: ${pro.phone}` : "WhatsApp não informado",
        pro?.instagram ? `Instagram: @${pro.instagram}` : "Instagram não informado",
        pro?.address ? `Endereço: ${pro.address}` : "Endereço não informado",
      ],
    },
    {
      step: 3,
      icon: Scissors,
      title: "Serviços",
      lines: hasServices
        ? (services ?? []).map(
            (s) => `${s.name} · ${formatBRL(s.price_cents)} · ${s.duration_minutes} min`,
          )
        : ["Nenhum serviço cadastrado"],
    },
    {
      step: 4,
      icon: ShoppingBag,
      title: "Produtos e extras",
      lines:
        (produtos?.length ?? 0) > 0
          ? (produtos ?? []).map((p) => `${p.name} · ${formatBRL(p.price_cents)}`)
          : ["Nenhum produto cadastrado"],
    },
    {
      step: 5,
      icon: CalendarClock,
      title: "Horários",
      lines:
        openDays > 0
          ? [
              `${openDays} ${openDays === 1 ? "dia" : "dias"} com atendimento`,
              ...(horarios ?? []).map(
                (h) =>
                  `${WEEKDAYS_PT[h.weekday]} ${h.start_time.slice(0, 5)}–${h.end_time.slice(0, 5)}`,
              ),
            ]
          : ["Nenhum horário definido"],
    },
  ];

  return (
    <>
      <StepHeading
        icon={Rocket}
        title="Revise e coloque sua página no ar"
        subtitle="Confira o que foi configurado. Ao publicar, seus clientes já poderão escolher um serviço, uma data e um horário."
      />
      {!hasServices && (
        <p className="mb-4 rounded-2xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-sm">
          Cadastre pelo menos um serviço antes de publicar. Sua página precisa ter algo para
          agendar.
        </p>
      )}
      {openDays === 0 && (
        <p className="mb-4 rounded-2xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-sm">
          Sem horários definidos, sua página não mostrará opções de agendamento.
        </p>
      )}
      <div className="space-y-3">
        {summary.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.step}
              className="rounded-2xl border border-border/70 bg-card/60 p-4 backdrop-blur-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="inline-flex items-center gap-2 text-sm font-bold">
                  <Icon className="h-4 w-4 text-accent" /> {item.title}
                </p>
                <button
                  type="button"
                  onClick={() => onEdit(item.step)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/10"
                >
                  <Pencil className="h-3 w-3" /> Editar
                </button>
              </div>
              <ul className="mt-1.5 space-y-0.5 pl-6 text-sm text-muted-foreground">
                {item.lines.map((line, i) => (
                  <li key={i} className="truncate">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {pro?.slug && (
        <Link
          to="/p/$slug"
          params={{ slug: pro.slug }}
          target="_blank"
          className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold text-foreground transition-colors hover:border-primary/50 hover:text-primary"
        >
          <ExternalLink className="h-4 w-4" /> Ver minha página pública
        </Link>
      )}

      <div className="mt-8 space-y-4 border-t border-border/60 pt-5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Voltar
        </button>
        <button
          type="button"
          onClick={() => {
            if (!hasServices) {
              toast.error("Cadastre pelo menos um serviço antes de publicar.");
              onEdit(3);
              return;
            }
            onFinish();
          }}
          className="btn-brand flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-base font-black"
        >
          <Rocket className="h-5 w-5" /> Publicar e abrir meu painel
        </button>
      </div>
    </>
  );
}
