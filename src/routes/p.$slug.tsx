import { createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
import { cn } from "@/lib/utils";
import { useBookingTheme } from "@/hooks/use-booking-theme";
import {
  appearanceCssVars,
  DARK_PRESET,
  sanitizeSurfaces,
  type Appearance,
  type ProfessionalTheme,
} from "@/lib/appearance";
import { optimizedImageUrl, preloadImages } from "@/lib/image";
import {
  computeSlots,
  formatBRL,
  formatLongDate,
  formatTime,
  hourInTimeZone,
  weekdayInTimeZone,
  zonedDateKey,
  zonedDayBounds,
  zonedMonthBounds,
  zonedTodayKey,
  WEEKDAYS_PT_SHORT,
  type AvailabilityRow,
  type Block,
  type BusySlot,
} from "@/lib/booking";
import { PhoneInput } from "@/components/phone-input";
import { Modal } from "@/components/modal";
import { InlineError } from "@/components/inline-error";
import { friendlyPublicError } from "@/lib/public-error";
import { CaptchaField } from "@/components/captcha-field";
import { requireCaptchaTokenProd } from "@/lib/captcha-client";
import { Turnstile } from "@/components/turnstile";
import { CashbackBalance, type CashbackBalanceInfo } from "@/components/cashback-balance";
import { publicRuntimeEnv } from "@/lib/runtime-env";
import { copyText } from "@/lib/clipboard";
import { fetchPublicPagePaused } from "@/lib/saas-api";
import { PushOptIn, fetchPushConfig } from "@/components/push-opt-in";
import { createPublicBooking } from "@/lib/booking-api";
import { clearDraft } from "@/lib/draft";
import { clearBenefitAccess, loadBenefitAccess, saveBenefitAccess } from "@/lib/benefit-access";
import { useDraft } from "@/hooks/use-draft";
import { isValidPhoneBR, whatsappDigitsBR } from "@/lib/phone";
import {
  bookWithSubscription,
  getCheckoutStatus,
  getSubscriptionBenefits,
  openCustomerPortal,
  startPlanCheckout,
  type SubscriptionBenefit,
} from "@/lib/stripe-api";
import {
  DEPOSIT_DISABLED,
  depositAmountCents,
  depositRuleLabel,
  getDepositStatus,
  parseDepositConfig,
  startDepositCheckout,
  type DepositConfig,
} from "@/lib/deposit";
import {
  fetchPublicStoreConfigRows,
  getProductOrderStatus,
  parseProductSaleConfig,
  parseStockQuantity,
  stockLabel,
  stockState,
  type ProductSaleConfig,
} from "@/lib/product-orders";
import { ProductCheckoutModal } from "@/components/product-checkout-modal";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Clock,
  ArrowLeft,
  ArrowRight,
  User,
  Home,
  X,
  MessageCircle,
  BadgeCheck,
  Sparkles,
  Tag,
  ShieldCheck,
  Info,
  CalendarCheck2,
  Calendar as CalendarIcon,
  CalendarX,
  Mail,
  Pencil,
  Lock,
  Loader2,
  Check,
  Copy,
  MousePointerClick,
  ShoppingBag,
  CreditCard,
  Gift,
  Phone,
  Users,
  Share2,
  Sunrise,
  Sun,
  MoonStar,
  type LucideIcon,
} from "lucide-react";
import {
  UIBadge,
  UIButton,
  UICard,
  UICardHeader,
  UIInput,
  UITextarea,
  UINotice,
  UISummaryRow,
} from "@/components/ui-kit";
import { ThemeToggle } from "@/components/theme-toggle";
import { ViewToggle } from "@/components/view-toggle";
import { CATALOG_VIEWS, type ViewMode } from "@/lib/view-modes";
import { EmptyState } from "@/components/empty-state";
import {
  BorderBeam,
  RotatingText,
  ShineBorder,
  SpotlightCard,
  TextReveal,
} from "@/components/effects";

/** Diferenciais genéricos exibidos na página pública (sem tema de segmento). */
const BENEFITS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: CalendarCheck2,
    title: "Agendamento online",
    text: "Reserve em poucos cliques, 24h por dia",
  },
  {
    icon: Clock,
    title: "Horários reais",
    text: "Só aparece o que está mesmo disponível",
  },
  {
    icon: BadgeCheck,
    title: "Confirmação na hora",
    text: "Você recebe o resumo do seu horário",
  },
  {
    icon: ShieldCheck,
    title: "Seus dados seguros",
    text: "Usamos suas informações só no contato",
  },
];

/** Passos "Como funciona" exibidos no landing da página pública. */
const HOW_IT_WORKS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: MousePointerClick,
    title: "Escolha o serviço",
    text: "Selecione os serviços que você precisa, no seu ritmo.",
  },
  {
    icon: CalendarCheck2,
    title: "Escolha data e horário",
    text: "Veja apenas horários reais e livres, sem precisar ligar.",
  },
  {
    icon: BadgeCheck,
    title: "Confirme na hora",
    text: "Preencha seus dados e receba a confirmação imediata.",
  },
];

/** Dados públicos de um profissional carregados pelo /p/:slug. */
type PublicPro = {
  id: string;
  slug: string;
  business_name: string;
  logo_url: string | null;
  brand_color: string;
  description: string | null;
  address: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  timezone: string;
  theme_colors: ProfessionalTheme | null;
};

export const Route = createFileRoute("/p/$slug")({
  loader: async ({ params }) => {
    const cols =
      "id, slug, business_name, logo_url, brand_color, description, address, phone, lat, lng, timezone";
    // theme_colors só existe depois de aplicar a migração
    // 20260803100000_add_professional_theme_colors. Se a coluna ainda não
    // existir no banco, cai no fallback (página segue funcional, cores padrão).
    const { data, error } = await supabase
      .from(db.profissionais)
      .select(`${cols}, theme_colors`)
      .eq("slug", params.slug)
      .maybeSingle();
    if (error) {
      const fb = await supabase
        .from(db.profissionais)
        .select(cols)
        .eq("slug", params.slug)
        .maybeSingle();
      if (fb.error) throw fb.error;
      if (!fb.data) throw notFound();
      return { pro: { ...fb.data, theme_colors: null } };
    }
    if (!data) throw notFound();
    return { pro: data as PublicPro };
  },
  head: ({ loaderData }) => {
    if (!loaderData)
      return {
        meta: [{ title: "Página não encontrada — Zodyn" }, { name: "robots", content: "noindex" }],
      };
    const p = loaderData.pro;
    const logo = optimizedImageUrl(p.logo_url, 192);
    const url = `https://zodyn.lovable.app/p/${p.slug}`;
    const description = p.description
      ? displaySlogan(p.description)
      : `Agende seu horário com ${p.business_name} online, 24h por dia.`;
    return {
      meta: [
        { title: `Agendar com ${p.business_name} — Zodyn` },
        { name: "description", content: description },
        { property: "og:title", content: `Agendar com ${p.business_name}` },
        {
          property: "og:description",
          content: p.description
            ? description
            : `Marque seu horário online com ${p.business_name}.`,
        },
        { property: "og:type", content: "website" },
        { property: "og:url", content: url },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [
        { rel: "canonical", href: url },
        ...(logo ? [{ rel: "preload", as: "image", href: logo }] : []),
      ],
      scripts: [
        {
          type: "application/ld+json",
          // O TanStack renderiza `children` de scripts com dangerouslySetInnerHTML:
          // escapar '<', '>' e '&' impede que dados do perfil fechem a tag e injetem JS.
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "LocalBusiness",
            name: p.business_name,
            description,
            url,
            ...(logo ? { image: logo } : {}),
            ...(p.phone ? { telephone: p.phone } : {}),
            ...(p.address
              ? {
                  address: {
                    "@type": "PostalAddress",
                    streetAddress: p.address,
                  },
                }
              : {}),
            ...(p.lat != null && p.lng != null
              ? {
                  geo: {
                    "@type": "GeoCoordinates",
                    latitude: p.lat,
                    longitude: p.lng,
                  },
                }
              : {}),
          })
            .replace(/</g, "\\u003c")
            .replace(/>/g, "\\u003e")
            .replace(/&/g, "\\u0026")
            .replace(/\u2028/g, "\\u2028")
            .replace(/\u2029/g, "\\u2029"),
        },
      ],
    };
  },
  component: BookingPage,
});

type Service = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
};
type Employee = {
  id: string;
  name: string;
  photo_url: string | null;
  is_active: boolean;
};
type Plano = {
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_url: string | null;
};
type Produto = {
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  image_url: string | null;
  /** null/ausente = migração de estoque não aplicada (sem controle). */
  stock_quantity?: number | null;
};

type Step = "landing" | "service" | "employee" | "when" | "form" | "done";

/**
 * Correções apenas de exibição (os dados cadastrados não são alterados):
 * grafia conhecida de serviço e pontuação do slogan da vitrine.
 */
function displayName(name: string): string {
  return name.replace(/sombrancelhas?/gi, (match) => {
    const fixed = match.toLowerCase().endsWith("s") ? "sobrancelhas" : "sobrancelha";
    if (match === match.toUpperCase()) return fixed.toUpperCase();
    return match.charAt(0) === match.charAt(0).toUpperCase()
      ? fixed.charAt(0).toUpperCase() + fixed.slice(1)
      : fixed;
  });
}

function displaySlogan(text: string): string {
  const cleaned = text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([.!?…])[.!?…]+/g, "$1");
  if (!cleaned) return cleaned;
  const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return /[.!?…]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

/**
 * Imagem com placeholder: foto ausente, vazia ou que falha ao carregar
 * (URL inválida/quebrada) mostra o placeholder no mesmo tamanho, sem
 * alterar o dado cadastrado. Foto cadastrada errada continua sendo
 * responsabilidade do cadastro — aqui nada é inventado/substituído.
 */
function SafeImage({
  src,
  alt,
  optimizedWidth,
  imgClassName,
  placeholderClassName,
  placeholderStyle,
  placeholderText,
  icon: Icon,
  loading = "lazy",
  fetchPriority,
}: {
  src?: string | null;
  alt: string;
  optimizedWidth: number;
  imgClassName: string;
  placeholderClassName: string;
  placeholderStyle?: React.CSSProperties;
  placeholderText?: string;
  icon?: LucideIcon;
  loading?: "lazy" | "eager";
  fetchPriority?: "high" | "low" | "auto";
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const usable = typeof src === "string" && src.trim() !== "" && failedSrc !== src;
  if (!usable) {
    return (
      <span className={placeholderClassName} style={placeholderStyle} role="img" aria-label={alt}>
        {placeholderText ?? (Icon ? <Icon className="h-6 w-6" /> : null)}
      </span>
    );
  }
  return (
    <img
      src={optimizedImageUrl(src, optimizedWidth) ?? src}
      alt={alt}
      loading={loading}
      decoding="async"
      fetchPriority={fetchPriority}
      ref={(node) => {
        if (node?.complete && node.naturalWidth > 0) setLoadedSrc(src);
      }}
      onLoad={() => setLoadedSrc(src)}
      onError={() => setFailedSrc(src)}
      data-loaded={loadedSrc === src || undefined}
      // Fade-in sobre o placeholder do mesmo tamanho (bg-muted): a foto
      // aparece suave em vez de estalar; sem blur-up decorativo.
      className={`${imgClassName} bg-muted opacity-0 transition-opacity duration-300 data-[loaded]:opacity-100`}
    />
  );
}

type ContactFieldErrors = { name?: string; phone?: string; email?: string };

/** Validação única de nome/WhatsApp/e-mail, com mensagem por campo. */
function validateContactFields(contact: {
  name: string;
  phone: string;
  email: string;
}): ContactFieldErrors {
  const errors: ContactFieldErrors = {};
  if (!contact.name.trim()) errors.name = "Informe seu nome.";
  else if (contact.name.trim().length < 2)
    errors.name = "Informe seu nome completo (pelo menos 2 letras).";
  if (!isValidPhoneBR(contact.phone))
    errors.phone = "Informe um WhatsApp válido no formato (XX) XXXXX-XXXX.";
  if (contact.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email.trim()))
    errors.email = "Informe um e-mail válido ou deixe em branco.";
  return errors;
}

function firstContactError(errors: ContactFieldErrors): string | null {
  return errors.name ?? errors.phone ?? errors.email ?? null;
}

/** Erro de campo já aparece inline no input; não duplicar em aviso/toast. */
function isContactFieldError(message: string): boolean {
  return message.startsWith("Informe ");
}

function subscriptionBenefitKey(item: SubscriptionBenefit): string {
  return `${item.subscriptionId}:${item.serviceId}`;
}

/**
 * Espera com tempo real (regra 9): mostra há quantos segundos a
 * confirmação está rodando. Sem countdown — o expires_at da sessão Pix
 * não chega ao cliente hoje, e prazo inventado quebra confiança.
 */
function ConfirmingElapsed({ label }: { label: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="inline-flex items-center gap-2">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}
      {elapsed >= 180
        ? " A confirmação está demorando; se já pagou, consulte seus agendamentos."
        : elapsed >= 3
          ? ` (confirmando há ${elapsed}s)`
          : ""}
    </span>
  );
}

function BookingPage() {
  const { pro } = Route.useLoaderData();
  // Página pausada quando o plano da Zodyn do estabelecimento bloqueia
  // (trial vencido/atraso além da carência). Mensagem neutra ao cliente.
  const { data: pagePaused } = useQuery({
    queryKey: ["saas-public-paused", pro.slug],
    queryFn: () => fetchPublicPagePaused(pro.slug),
    staleTime: 60 * 1000,
    retry: false,
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const brand = useBookingTheme(rootRef, pro.theme_colors);

  // Aparência aplicada já no HTML do servidor (SSR) para não piscar o tema
  // padrão antes do JS. O hook refine no cliente (dark mode / ajuste local).
  // O padrão da Zodyn é o tema escuro, então o SSR usa DARK_PRESET.
  const ssrAppearance = useMemo<Appearance>(() => {
    const base: Appearance = { ...DARK_PRESET };
    if (pro.theme_colors?.dark) Object.assign(base, pro.theme_colors.dark);
    return sanitizeSurfaces("dark", base);
  }, [pro.theme_colors]);
  // SSR usa a mesma cor primária que o hook aplica em --brand no cliente.
  const ssrBrand = ssrAppearance.primary;

  const [step, setStep] = useState<Step>("landing");
  // Catálogo (serviços/planos/produtos/equipe) só é buscado quando o cliente
  // demonstra intenção de agendar ou sai da landing: a abertura da página
  // (link/QR) não compete com 6 consultas que ela nem exibe.
  const [catalogIntent, setCatalogIntent] = useState(false);
  const catalogEnabled = catalogIntent || step !== "landing";
  // Depois que a landing pintou, aquece o catálogo em idle: sem isto, o
  // clique em "Agendar" esperava consultas + download das imagens (delay
  // percebido). Não compete com a abertura: só roda ocioso/até 2,5s.
  useEffect(() => {
    if (catalogIntent) return;
    const warm = () => setCatalogIntent(true);
    const idle = window.requestIdleCallback?.(warm, { timeout: 2500 });
    const timer = idle === undefined ? window.setTimeout(warm, 1800) : undefined;
    return () => {
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [catalogIntent]);
  const [selectedServices, setSelectedServices] = useState<Service[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<Produto[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<Plano | null>(null);
  // Plano sendo assinado agora (checkout direto, sem precisar agendar um serviço).
  const [subscribePlan, setSubscribePlan] = useState<Plano | null>(null);
  // Produto sendo comprado avulso (Pix/cartão + entrega opcional).
  const [buyProduct, setBuyProduct] = useState<Produto | null>(null);
  // Identificação do assinante na etapa de serviços (usar benefício do plano).
  // O último acesso usado no aparelho vem preenchido: ninguém lembra o código.
  const savedAccess = useMemo(() => loadBenefitAccess(), []);
  const [benefitsOpen, setBenefitsOpen] = useState(!!savedAccess);
  const [benefitPhone, setBenefitPhone] = useState(savedAccess?.phone ?? "");
  const [benefitCode, setBenefitCode] = useState(savedAccess?.code ?? "");
  const [selectedBenefitKey, setSelectedBenefitKey] = useState<string | null>(null);
  const [serviceView, setServiceView] = useState<ViewMode>("list");
  // Produtos e planos também abrem em lista por padrão (grade é opção).
  const [planView, setPlanView] = useState<ViewMode>("list");
  const [productView, setProductView] = useState<ViewMode>("list");
  const [detailService, setDetailService] = useState<Service | null>(null);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [when, setWhen] = useState<Date | null>(null);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [confirmedCode, setConfirmedCode] = useState<string | null>(null);
  const [confirmedBenefit, setConfirmedBenefit] = useState<string | null>(null);

  const pendingSectionRef = useRef<string | null>(null);

  useEffect(() => {
    if (step === "service" && pendingSectionRef.current) {
      const id = pendingSectionRef.current;
      pendingSectionRef.current = null;
      // Espera a etapa montar; se a seção ainda estiver carregando, fica no topo.
      const t = window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 350);
      return () => window.clearTimeout(t);
    }
    window.scrollTo(0, 0);
  }, [step]);

  /** Entrada rápida da landing: dispara a intenção (catálogo) e abre a seção. */
  function goToCatalog(sectionId?: string) {
    setCatalogIntent(true);
    pendingSectionRef.current = sectionId ?? null;
    setStep("service");
  }

  // Retorno do Checkout hospedado / portal do Stripe. O parâmetro da URL é
  // apenas um sinal de retorno: o estado real é consultado no Stripe.
  type ReturnNotice =
    | { kind: "success"; sessionId: string }
    | { kind: "cancelled"; planId?: string }
    | { kind: "portal" };
  const [returnNotice, setReturnNotice] = useState<ReturnNotice | null>(null);
  // Retorno do pagamento do sinal Pix: só a sessão é guardada; o estado real
  // (pago ou não) é consultado no servidor/Stripe.
  const [depositReturn, setDepositReturn] = useState<{
    sessionId: string;
  } | null>(null);
  const [orderReturn, setOrderReturn] = useState<{ sessionId: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkoutStatus = params.get("checkout");
    if (checkoutStatus === "success") {
      const sessionId = params.get("session_id") ?? "";
      if (sessionId) setReturnNotice({ kind: "success", sessionId });
    } else if (checkoutStatus === "cancel" || checkoutStatus === "cancelled") {
      setReturnNotice({
        kind: "cancelled",
        planId: params.get("plan") ?? undefined,
      });
    } else if (params.get("portal") === "return") {
      setReturnNotice({ kind: "portal" });
    }
    const depositStatus = params.get("deposit");
    const depositSessionId = params.get("session_id") ?? "";
    if (depositStatus === "success" && depositSessionId) {
      setDepositReturn({ sessionId: depositSessionId });
    } else if (depositStatus === "cancel") {
      toast.info("Pagamento do sinal cancelado. Nenhum horário foi reservado.");
    }
    const orderStatus = params.get("pedido");
    const orderSessionId = params.get("session_id") ?? "";
    if (orderStatus === "success" && orderSessionId) {
      setOrderReturn({ sessionId: orderSessionId });
    } else if (orderStatus === "cancel") {
      toast.info("Compra cancelada. Nenhum pedido foi cobrado.");
    }
    if (
      params.has("checkout") ||
      params.has("portal") ||
      params.has("deposit") ||
      params.has("pedido")
    ) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const checkoutReturn = useQuery({
    queryKey: ["checkout-return", returnNotice?.kind === "success" ? returnNotice.sessionId : null],
    enabled: returnNotice?.kind === "success",
    queryFn: () => {
      if (returnNotice?.kind !== "success") throw new Error("Sessão inválida.");
      return getCheckoutStatus(returnNotice.sessionId, pro.slug);
    },
    retry: 1,
  });

  useEffect(() => {
    if (checkoutReturn.data?.usageAllowed) {
      toast.success("Assinatura confirmada e ativa no Stripe.");
    }
  }, [checkoutReturn.data?.usageAllowed]);

  // Confirmação do sinal Pix: consulta o servidor até o pagamento resolver.
  const depositConfirmation = useQuery({
    queryKey: ["deposit-return", depositReturn?.sessionId],
    enabled: !!depositReturn,
    queryFn: () => getDepositStatus(depositReturn!.sessionId, pro.slug),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.paid || data.conflict || data.status === "expired")) return false;
      // Teto de ~2min com backoff: sem isso, uma aba esquecida consulta o
      // servidor a cada 3s para sempre.
      const attempts = query.state.dataUpdateCount;
      if (attempts > 40) return false;
      return attempts > 10 ? 5000 : 3000;
    },
    retry: 2,
  });

  // Prefetch da config de push já no formulário e no retorno do sinal:
  // na tela de sucesso o PushOptIn lê do cache (mesma queryKey), sem
  // esperar a rede para aparecer logo após o resumo.
  useQuery({
    queryKey: ["push-config", pro.slug],
    queryFn: () => fetchPushConfig(pro.slug),
    enabled: step === "form" || !!depositReturn,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  });

  const orderConfirmation = useQuery({
    queryKey: ["order-return", orderReturn?.sessionId],
    enabled: !!orderReturn,
    queryFn: () => getProductOrderStatus(orderReturn!.sessionId, pro.slug),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.paid || data.status === "expired")) return false;
      const attempts = query.state.dataUpdateCount;
      if (attempts > 40) return false;
      return attempts > 10 ? 5000 : 3000;
    },
    retry: 2,
  });

  // Pagamento confirmado: reconstrói o resumo mínimo e mostra a tela de sucesso.
  useEffect(() => {
    const data = depositConfirmation.data;
    if (!data?.paid || data.conflict || !data.accessCode || !data.appointmentId) return;
    setConfirmedId(data.appointmentId);
    setConfirmedCode(data.accessCode);
    setConfirmedBenefit(null);
    setWhen(data.startsAt ? new Date(data.startsAt) : new Date());
    setSelectedServices([
      {
        id: data.appointmentId,
        name: displayName(data.serviceName ?? "Atendimento"),
        duration_minutes: 0,
        price_cents: data.priceCents ?? 0,
        description: null,
        image_url: null,
        is_active: true,
      },
    ]);
    setStep("done");
  }, [depositConfirmation.data]);

  const { data: planos, isLoading: loadingPlanos } = useQuery({
    queryKey: ["public-planos", pro.id],
    // Retorno de checkout cancelado mostra "tentar de novo" já na landing.
    enabled: catalogEnabled || returnNotice?.kind === "cancelled",
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.planos)
        .select("id,name,description,price_cents,image_url")
        .eq("professional_id", pro.id)
        .eq("is_active", true)
        .order("price_cents");
      if (error) throw error;
      return ((data ?? []) as Plano[]).map((item) => ({
        ...item,
        name: displayName(item.name),
        description: item.description ? displayName(item.description) : item.description,
      }));
    },
  });

  // Plano do checkout cancelado: permite tentar de novo sem redigitar os dados.
  const retryPlan =
    returnNotice?.kind === "cancelled" && returnNotice.planId
      ? ((planos ?? []).find((p) => p.id === returnNotice.planId) ?? null)
      : null;

  const activePlanIds = useMemo(() => (planos ?? []).map((p) => p.id), [planos]);
  const { data: planoServicos } = useQuery({
    queryKey: ["public-plano-servicos", pro.id, activePlanIds.join(",")],
    enabled: activePlanIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await untypedFrom<
        { servico_id: string; plan_id: string; quantidade: number }[]
      >("plano_servicos")
        .select("servico_id,plan_id,quantidade")
        .in("plan_id", activePlanIds)
        .order("plan_id")
        .limit(1000);
      if (error) {
        if (isMissingSchemaError(error)) return [];
        throw error;
      }
      return (data ?? []) as {
        servico_id: string;
        plan_id: string;
        quantidade: number;
      }[];
    },
  });
  const eligibleServiceIds = useMemo(
    () => new Set((planoServicos ?? []).map((item) => item.servico_id)),
    [planoServicos],
  );

  const { data: services, isLoading: loadingServices } = useQuery({
    queryKey: ["public-services", pro.id],
    enabled: catalogEnabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id,name,duration_minutes,price_cents,description,image_url,is_active")
        .eq("professional_id", pro.id)
        .eq("is_active", true)
        .order("created_at");
      if (error) throw error;
      return (data as Service[]).map((item) => ({
        ...item,
        name: displayName(item.name),
        description: item.description ? displayName(item.description) : item.description,
      }));
    },
  });

  // Sinal Pix + venda avulsa de produtos: configuração pública lida pelo
  // servidor (/api/store/config). Ler direto do Supabase quebrava para
  // visitante logado: os grants por coluna dessas configurações só
  // existiam para anon, o papel authenticated recebia permission denied
  // e a página tratava a venda como desligada (exigia serviço) mesmo com
  // a chave ligada nas Configurações. Fallback direto mantém a página
  // viva se o endpoint falhar.
  const { data: storeConfigRows } = useQuery({
    queryKey: ["public-store-config", pro.slug],
    enabled: catalogEnabled,
    staleTime: 60 * 1000,
    queryFn: async () => {
      try {
        return await fetchPublicStoreConfigRows(pro.slug);
      } catch {
        const saleCols =
          "product_sales_enabled,delivery_enabled,delivery_fee_cents,delivery_free_above_cents,delivery_eta_text,delivery_area_text";
        const discountCols =
          "pix_discount_enabled,pix_discount_percent,qty_discount_enabled,qty_discount_min_quantity,qty_discount_type,qty_discount_value";
        const readSale = (cols: string) =>
          untypedFrom<Record<string, unknown>[]>(db.profissionais)
            .select(cols)
            .eq("id", pro.id)
            .limit(1);
        const [saleWithDiscounts, deposit] = await Promise.all([
          readSale(`${saleCols},${discountCols}`),
          untypedFrom<Record<string, unknown>[]>(db.profissionais)
            .select("deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours")
            .eq("id", pro.id)
            .limit(1),
        ]);
        // Sem a migração de descontos, a leitura combinada falha:
        // relê só as colunas base.
        const sale = saleWithDiscounts.error ? await readSale(saleCols) : saleWithDiscounts;
        return {
          productSaleRow: sale.error ? null : (sale.data?.[0] ?? null),
          depositRow: deposit.error ? null : (deposit.data?.[0] ?? null),
        };
      }
    },
  });
  const depositConfig: DepositConfig = storeConfigRows
    ? parseDepositConfig(storeConfigRows.depositRow)
    : DEPOSIT_DISABLED;
  const productSaleConfig: ProductSaleConfig | undefined = storeConfigRows
    ? parseProductSaleConfig(storeConfigRows.productSaleRow)
    : undefined;
  const productSaleEnabled = productSaleConfig?.enabled === true;

  // Benefício de assinatura: o cliente se identifica na etapa de serviços e a
  // confirmação consome o benefício escolhido. Nada é exibido antes de o
  // servidor validar WhatsApp + código.
  const benefitsQuery = useQuery({
    queryKey: ["subscription-benefits", pro.slug, benefitPhone, benefitCode],
    enabled: step === "service" && isValidPhoneBR(benefitPhone) && /^\d{6}$/.test(benefitCode),
    queryFn: () =>
      getSubscriptionBenefits({
        slug: pro.slug,
        contact: benefitPhone,
        code: benefitCode,
      }),
    retry: 1,
  });
  const benefits = useMemo<SubscriptionBenefit[]>(
    () => benefitsQuery.data?.benefits ?? [],
    [benefitsQuery.data?.benefits],
  );
  const selectedBenefit =
    benefits.find((item) => subscriptionBenefitKey(item) === selectedBenefitKey) ?? null;

  useEffect(() => {
    if (
      selectedBenefitKey &&
      !benefits.some((item) => subscriptionBenefitKey(item) === selectedBenefitKey)
    ) {
      setSelectedBenefitKey(null);
    }
  }, [benefits, selectedBenefitKey]);

  // Só guarda o acesso quando o servidor confirmou benefícios (código válido).
  useEffect(() => {
    if (benefits.length > 0) saveBenefitAccess({ phone: benefitPhone, code: benefitCode });
  }, [benefits.length, benefitPhone, benefitCode]);

  // Autoatendimento do assinante: portal do Stripe (cancelar, trocar cartão...).
  const [portalCaptchaToken, setPortalCaptchaToken] = useState<string | null>(null);
  const [portalCaptchaKey, setPortalCaptchaKey] = useState(0);
  const [portalError, setPortalError] = useState<string | null>(null);
  const benefitPortal = useMutation({
    mutationFn: (subscriptionId: string) => {
      requireCaptchaTokenProd(portalCaptchaToken);
      return openCustomerPortal({
        subscription_id: subscriptionId,
        code: benefitCode,
        captchaToken: portalCaptchaToken,
      });
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (e: Error) => {
      setPortalError(
        friendlyPublicError(e, "Não foi possível abrir o gerenciamento do plano. Tente de novo."),
      );
      setPortalCaptchaToken(null);
      setPortalCaptchaKey((key) => key + 1);
    },
  });

  function forgetBenefitAccess() {
    clearBenefitAccess();
    setBenefitPhone("");
    setBenefitCode("");
    setSelectedBenefitKey(null);
    setBenefitsOpen(false);
  }

  // Ao escolher o benefício, o serviço dele vira a única seleção do agendamento.
  useEffect(() => {
    if (!selectedBenefit) return;
    const service = services?.find((s) => s.id === selectedBenefit.serviceId);
    if (!service) return;
    setSelectedServices([service]);
    setSelectedProducts([]);
    setSelectedPlan(null);
  }, [selectedBenefit, services]);

  const { data: produtos, isLoading: loadingProdutos } = useQuery({
    queryKey: ["public-produtos", pro.id],
    enabled: catalogEnabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const base = "id,name,description,price_cents,image_url";
      let result = await untypedFrom<Produto[]>(db.produtos)
        .select(`${base},stock_quantity`)
        .eq("professional_id", pro.id)
        .eq("is_active", true)
        .order("created_at");
      if (result.error && isMissingSchemaError(result.error)) {
        // Migração de estoque ainda não aplicada: sem controle.
        result = await untypedFrom<Produto[]>(db.produtos)
          .select(base)
          .eq("professional_id", pro.id)
          .eq("is_active", true)
          .order("created_at");
      }
      if (result.error) throw result.error;
      return ((result.data ?? []) as Produto[]).map((item) => ({
        ...item,
        stock_quantity: parseStockQuantity(item.stock_quantity),
        name: displayName(item.name),
        description: item.description ? displayName(item.description) : item.description,
      }));
    },
  });

  // Load active employees + their service links (used to decide if the employee
  // step is shown and which employees can perform each service).
  const { data: employeesData, isLoading: loadingEmployees } = useQuery({
    queryKey: ["public-employees", pro.id],
    enabled: catalogEnabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data: emps, error } = await supabase
        .from(db.funcionarios)
        .select("id, name, photo_url, is_active")
        .eq("professional_id", pro.id)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      const ids = (emps ?? []).map((e) => e.id);
      if (ids.length === 0)
        return {
          employees: [] as Employee[],
          links: [] as Array<{ employee_id: string; service_id: string }>,
        };
      const { data: links, error: linkErr } = await supabase
        .from(db.servicosFuncionario)
        .select("employee_id, service_id")
        .in("employee_id", ids);
      if (linkErr) throw linkErr;
      return {
        employees: emps as Employee[],
        links: (links ?? []) as Array<{
          employee_id: string;
          service_id: string;
        }>,
      };
    },
  });

  useEffect(() => {
    preloadImages([
      ...(services ?? []).map((item) => item.image_url),
      ...(planos ?? []).map((item) => item.image_url),
      ...(produtos ?? []).map((item) => item.image_url),
      ...(employeesData?.employees ?? []).map((item) => item.photo_url),
    ]);
  }, [services, planos, produtos, employeesData]);

  const eligibleEmployees = useMemo(() => {
    if (!employeesData || selectedServices.length === 0) return [] as Employee[];
    const serviceIds = new Set(selectedServices.map((s) => s.id));
    const linked = new Set(
      employeesData.links.filter((l) => serviceIds.has(l.service_id)).map((l) => l.employee_id),
    );
    return employeesData.employees.filter((e) => linked.has(e.id));
  }, [employeesData, selectedServices]);

  const hasAnyEmployees = (employeesData?.employees.length ?? 0) > 0;

  function toggleService(s: Service) {
    // Mudar a seleção invalida o benefício escolhido (não dá para combinar).
    setSelectedBenefitKey(null);
    setSelectedServices((prev) =>
      prev.some((x) => x.id === s.id) ? prev.filter((x) => x.id !== s.id) : [...prev, s],
    );
  }

  function toggleProduct(p: Produto) {
    if (stockState(p.stock_quantity) === "out") return;
    setSelectedBenefitKey(null);
    setSelectedProducts((prev) =>
      prev.some((x) => x.id === p.id) ? prev.filter((x) => x.id !== p.id) : [...prev, p],
    );
  }

  function togglePlan(p: Plano) {
    setSelectedBenefitKey(null);
    const next = selectedPlan?.id === p.id ? null : p;
    setSelectedPlan(next);
    // "Assinar plano" abre o checkout de assinatura na hora. Fechar o modal
    // mantém o plano selecionado, então o agendamento com plano segue igual.
    setSubscribePlan(next);
  }

  function proceedFromServices() {
    if (loadingEmployees) return;
    setEmployee(null);
    setWhen(null);
    if (hasAnyEmployees) setStep("employee");
    else setStep("when");
  }

  function goBack() {
    if (step === "form") setStep("when");
    else if (step === "when") setStep(hasAnyEmployees ? "employee" : "service");
    else if (step === "employee") setStep("service");
    else if (step === "service") setStep("landing");
    else if (step === "done") {
      setSelectedServices([]);
      setSelectedProducts([]);
      setSelectedPlan(null);
      setEmployee(null);
      setWhen(null);
      setConfirmedId(null);
      setConfirmedCode(null);
      setConfirmedBenefit(null);
      setStep("landing");
    }
  }

  if (pagePaused) {
    return (
      <div className="booking-page grid min-h-screen place-items-center bg-booking-gradient px-4">
        <main className="w-full max-w-md rounded-[1.75rem] border border-border bg-card p-6 text-center shadow-[var(--shadow-card)]">
          <h1 className="text-xl font-bold tracking-tight text-foreground">{pro.business_name}</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Os agendamentos online estão temporariamente indisponíveis. Tente novamente mais tarde
            ou fale direto com o estabelecimento.
          </p>
          {pro.phone && (
            <a
              href={`tel:${pro.phone.replace(/[^+\d]/g, "")}`}
              className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-full bg-foreground px-6 text-sm font-semibold text-background"
            >
              Ligar para o estabelecimento
            </a>
          )}
        </main>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="booking-page min-h-screen bg-booking-gradient"
      style={
        {
          ...appearanceCssVars(ssrAppearance),
          ["--brand" as string]: ssrBrand,
        } as React.CSSProperties
      }
    >
      <header
        className="sticky top-0 z-30 border-b border-border"
        style={{ backgroundColor: "var(--header-color)" }}
      >
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-2 sm:gap-3">
          <SafeImage
            src={pro.logo_url}
            alt={`Logo de ${pro.business_name}`}
            optimizedWidth={192}
            loading="eager"
            fetchPriority="high"
            imgClassName="h-11 w-11 sm:h-12 sm:w-12 rounded-2xl object-cover border border-border shrink-0"
            placeholderClassName="h-11 w-11 sm:h-12 sm:w-12 rounded-2xl grid place-items-center text-lg font-bold text-brand-foreground shrink-0"
            placeholderStyle={{ backgroundColor: "var(--brand)" }}
            placeholderText={pro.business_name.charAt(0).toUpperCase()}
          />
          <div className="min-w-0 flex-1">
            <h1
              title={pro.business_name}
              className="text-base sm:text-xl font-bold tracking-tight text-foreground line-clamp-2 sm:truncate leading-tight"
            >
              {pro.business_name}
            </h1>
            {pro.description && (
              <p className="text-xs sm:text-sm mt-0.5 line-clamp-1 flex items-center gap-1.5">
                <BadgeCheck className="h-3.5 w-3.5 shrink-0 ui-icon-color" />
                <span className="text-muted-foreground truncate">
                  {displaySlogan(pro.description)}
                </span>
              </p>
            )}
            {(pro.address || (pro.lat != null && pro.lng != null)) && (
              <a
                href={
                  pro.lat != null && pro.lng != null
                    ? `https://www.google.com/maps?q=${pro.lat},${pro.lng}`
                    : `https://www.google.com/maps/search/${encodeURIComponent(pro.address ?? "")}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground mt-0.5 inline-flex items-center gap-1 hover:text-accent transition-colors max-w-full"
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span className="truncate">Ver localização</span>
              </a>
            )}
          </div>
          {pro.phone && (
            <a
              href={`tel:${pro.phone.replace(/[^+\d]/g, "")}`}
              className="box-border flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card p-0 text-foreground transition-colors hover:bg-muted"
              aria-label={`Ligar para ${pro.business_name}`}
              title="Ligar"
            >
              <Phone className="block h-5 w-5 shrink-0" />
            </a>
          )}
          <ThemeToggle className="shrink-0" />
          {step !== "landing" && (
            <button
              type="button"
              onClick={() => setStep("landing")}
              className="box-border flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card p-0 text-foreground transition-colors hover:bg-muted"
              title="Voltar ao início"
              aria-label="Voltar ao início"
            >
              <Home className="block h-5 w-5 shrink-0" />
            </button>
          )}
        </div>
      </header>

      <main
        className={`max-w-4xl mx-auto px-4 ${step === "landing" ? "pt-6 sm:pt-8" : "pt-5 sm:pt-8"} ${
          step === "service" || step === "form"
            ? // Espaço para a barra fixa (sticky) de resumo/confirmação e para o
              // botão flutuante do WhatsApp não cobrirem cards nem o formulário.
              "pb-[calc(9rem+env(safe-area-inset-bottom))]"
            : "pb-[calc(6rem+env(safe-area-inset-bottom))]"
        }`}
      >
        {returnNotice && (
          <div
            role="status"
            className={`mb-4 flex items-start gap-2 rounded-xl border p-4 text-sm animate-ui-slide-up ${
              returnNotice.kind === "success" && checkoutReturn.data?.usageAllowed
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : returnNotice.kind === "cancelled" || checkoutReturn.isError
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-border bg-muted/40 text-foreground"
            }`}
          >
            {returnNotice.kind === "success" ? (
              checkoutReturn.isFetching ? (
                <>
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Confirmando sua assinatura diretamente no Stripe...</span>
                </>
              ) : checkoutReturn.isError ? (
                <>
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Não foi possível confirmar automaticamente. Consulte sua assinatura em
                    &quot;Meus agendamentos&quot; com seu WhatsApp e código de acesso.
                  </span>
                </>
              ) : checkoutReturn.data?.usageAllowed ? (
                <div className="w-full space-y-3">
                  <p className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Assinatura ativa! Seu plano já pode ser usado nos agendamentos.</span>
                  </p>
                  {checkoutReturn.data.accessCode && (
                    <CheckoutAccessCode code={checkoutReturn.data.accessCode} slug={pro.slug} />
                  )}
                </div>
              ) : (
                <>
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Pagamento registrado, mas a assinatura ainda não está ativa (status:{" "}
                    {checkoutReturn.data?.status ?? "indefinido"}). Aguarde a confirmação do Stripe.
                  </span>
                </>
              )
            ) : returnNotice.kind === "cancelled" ? (
              <>
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="flex-1">Checkout cancelado. Nenhuma cobrança foi realizada.</span>
                {retryPlan && (
                  <button
                    type="button"
                    onClick={() => setSubscribePlan(retryPlan)}
                    className="font-semibold underline hover:text-foreground"
                  >
                    Tentar novamente
                  </button>
                )}
              </>
            ) : (
              <>
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Você voltou do portal do Stripe. Confira o estado da sua assinatura em &quot;Meus
                  agendamentos&quot;.
                </span>
              </>
            )}
          </div>
        )}
        {depositReturn && step !== "done" && !depositConfirmation.data?.paid && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-border bg-muted/40 p-4 text-sm animate-ui-slide-up"
          >
            {depositConfirmation.isError ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-start gap-2">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  Não foi possível confirmar o sinal automaticamente. Consulte seus agendamentos com
                  seu WhatsApp e código de acesso.
                </span>
                <button
                  type="button"
                  onClick={() => void depositConfirmation.refetch()}
                  className="font-semibold underline hover:text-foreground"
                >
                  Tentar novamente
                </button>
              </div>
            ) : depositConfirmation.data?.conflict ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-start gap-2">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />O horário foi reservado por outra
                  pessoa durante o pagamento. Seu sinal será devolvido.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDepositReturn(null);
                    setStep("service");
                  }}
                  className="font-semibold underline hover:text-foreground"
                >
                  Escolher outro horário
                </button>
              </div>
            ) : depositConfirmation.data?.status === "expired" ? (
              <span className="inline-flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />O pagamento do sinal expirou. Nenhum
                horário foi reservado.
              </span>
            ) : (
              <ConfirmingElapsed label="Confirmando seu pagamento Pix no Stripe..." />
            )}
          </div>
        )}
        {orderReturn && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-border bg-muted/40 p-4 text-sm animate-ui-slide-up"
          >
            {orderConfirmation.isError ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-start gap-2">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  Não foi possível confirmar o pedido automaticamente. Fale com o estabelecimento
                  pelo WhatsApp.
                </span>
                <button
                  type="button"
                  onClick={() => void orderConfirmation.refetch()}
                  className="font-semibold underline hover:text-foreground"
                >
                  Tentar novamente
                </button>
              </div>
            ) : orderConfirmation.data?.paid ? (
              <span className="inline-flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                Pedido confirmado e pago
                {orderConfirmation.data.totalCents !== null
                  ? ` (${formatBRL(orderConfirmation.data.totalCents)})`
                  : ""}
                .{" "}
                {orderConfirmation.data.method === "entrega"
                  ? "O estabelecimento vai preparar e entregar no endereço informado."
                  : "Retire no estabelecimento quando avisarem que está pronto."}
              </span>
            ) : orderConfirmation.data?.status === "expired" ? (
              <span className="inline-flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />O pagamento do pedido expirou. Nenhuma
                cobrança foi feita.
              </span>
            ) : (
              <ConfirmingElapsed label="Confirmando o pagamento do pedido no Stripe..." />
            )}
          </div>
        )}
        {step !== "landing" && step !== "done" && (
          <button
            type="button"
            onClick={goBack}
            className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" /> Voltar
          </button>
        )}

        {step !== "landing" && <BookingStepper step={step} hasEmployees={hasAnyEmployees} />}

        {step === "landing" && (
          <section className="space-y-8 sm:space-y-10">
            {/* Hero */}
            <SpotlightCard
              className="ui-card animate-ui-scale-in"
              style={{ borderRadius: "1.75rem" }}
              glow="var(--accent)"
              dotColor="var(--border)"
            >
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage:
                    "radial-gradient(120% 90% at 100% 0%, color-mix(in oklab, var(--accent) 22%, transparent) 0%, transparent 60%)",
                }}
              />
              <div className="relative p-6 sm:p-10">
                <UIBadge icon={CalendarCheck2}>
                  Agendamento <RotatingText texts={["fácil", "rápido", "seguro"]} accent />
                </UIBadge>
                <h2 className="mt-5 text-3xl sm:text-5xl font-black tracking-tight leading-[1.05] text-foreground">
                  <TextReveal text="Seu tempo é importante." accentWords={["importante."]} />
                  <br />
                  <TextReveal text={`Na ${pro.business_name}, cuidamos dele.`} delay={220} />
                </h2>
                <p className="mt-4 text-sm sm:text-base text-muted-foreground leading-relaxed max-w-lg">
                  Escolha o serviço, o horário e pronto: seu agendamento fica agendado em poucos
                  cliques, com toda praticidade e segurança.
                </p>
                <div className="mt-8 block w-full sm:w-fit">
                  <button
                    type="button"
                    className="flex h-16 w-full items-center justify-center gap-3 rounded-full bg-primary px-8 text-lg font-bold text-primary-foreground shadow-lg transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-[72px] sm:w-auto sm:min-w-[300px] sm:px-12 sm:text-xl"
                    onClick={() => goToCatalog()}
                    onPointerEnter={() => setCatalogIntent(true)}
                    onPointerDown={() => setCatalogIntent(true)}
                    onFocus={() => setCatalogIntent(true)}
                  >
                    <CalendarCheck2 className="h-6 w-6 shrink-0" />
                    Agendar agora <ArrowRight className="h-6 w-6 shrink-0" />
                  </button>
                </div>
                <p className="relative mt-6 flex text-xs sm:text-sm text-muted-foreground items-center gap-2">
                  <ShieldCheck className="h-4 w-4 ui-icon-color" /> Ambiente seguro e atendimento de
                  qualidade
                </p>
              </div>
              <BorderBeam
                duration={9}
                delay={0.5}
                size={48}
                borderWidth={1}
                colorFrom="var(--accent)"
                colorTo="var(--brand)"
              />
              <ShineBorder duration={11} borderWidth={1} shineColor="var(--accent)" />
            </SpotlightCard>

            {/* Diferenciais */}
            <div>
              <h3 className="text-center text-lg sm:text-2xl font-black tracking-tight text-foreground">
                Por que agendar com a gente?
              </h3>
              <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                {BENEFITS.map((b, i) => (
                  <div
                    key={b.title}
                    className="ui-card p-4 sm:p-5 text-center ui-stagger"
                    style={{ ["--i" as string]: i }}
                  >
                    <span className="ui-icon-bubble mx-auto h-11 w-11 grid place-items-center rounded-full">
                      <b.icon className="h-5 w-5" />
                    </span>
                    <p className="mt-3 font-bold text-sm text-foreground">{b.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{b.text}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Como funciona */}
            <div>
              <h3 className="flex items-center gap-2 text-lg sm:text-2xl font-black tracking-tight text-foreground mb-5">
                <MousePointerClick className="h-5 w-5 ui-icon-color" /> Como funciona
              </h3>
              <div className="relative grid gap-4 sm:grid-cols-3">
                <div
                  aria-hidden
                  className="hidden sm:block absolute top-7 left-[16%] right-[16%] border-t-2 border-dashed border-border"
                />
                {HOW_IT_WORKS.map((s, i) => (
                  <SpotlightCard
                    key={s.title}
                    className="ui-card p-5 ui-stagger"
                    style={{ ["--i" as string]: i }}
                    glow="var(--accent)"
                    dotColor="var(--border)"
                  >
                    <div className="flex items-center justify-between">
                      <span className="ui-icon-bubble h-12 w-12 grid place-items-center rounded-2xl">
                        <s.icon className="h-6 w-6" />
                      </span>
                      <span className="text-xs font-black tracking-wider ui-accent-text">
                        ETAPA {i + 1}
                      </span>
                    </div>
                    <h4 className="mt-4 text-lg font-bold tracking-tight text-foreground">
                      {s.title}
                    </h4>
                    <p className="mt-1 text-sm text-muted-foreground leading-relaxed">{s.text}</p>
                  </SpotlightCard>
                ))}
              </div>
            </div>

            {/* CTA final */}
            <div className="ui-card p-5 sm:p-6 flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
              <span className="ui-icon-bubble h-14 w-14 grid place-items-center rounded-2xl shrink-0">
                <CalendarCheck2 className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-foreground">Garanta o melhor horário</p>
                <p className="text-sm text-muted-foreground mt-0.5">
                  Agende online 24h por dia, sem precisar ligar ou esperar resposta.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                <UIButton
                  onClick={() => goToCatalog()}
                  onPointerEnter={() => setCatalogIntent(true)}
                  onPointerDown={() => setCatalogIntent(true)}
                  onFocus={() => setCatalogIntent(true)}
                  icon={ArrowRight}
                >
                  Agendar
                </UIButton>
                <a
                  href={`/meus-agendamentos?pro=${encodeURIComponent(pro.slug)}`}
                  className="ui-btn-outline ui-ripple inline-flex items-center justify-center gap-2 font-semibold rounded-2xl min-h-[48px] px-5 text-sm transition-all"
                >
                  <CalendarCheck2 className="h-4 w-4" /> Meus agendamentos
                </a>
              </div>
            </div>
          </section>
        )}

        {step === "service" && (
          <section className="animate-ui-slide-up space-y-4">
            {/* Assinante: identifica antes de escolher o serviço. */}
            <div className="ui-card rounded-[1.75rem] p-4">
              <button
                type="button"
                onClick={() => setBenefitsOpen((open) => !open)}
                aria-expanded={benefitsOpen}
                className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
              >
                <span className="text-sm font-semibold inline-flex items-center gap-2">
                  <Gift className="h-4 w-4 ui-icon-color" /> Já é assinante? Usar benefício do plano
                </span>
                <ChevronRight
                  className={cn(
                    "h-4 w-4 shrink-0 transition-transform",
                    benefitsOpen && "rotate-90",
                  )}
                />
              </button>
              {benefitsOpen && (
                <div className="mt-3 space-y-3">
                  <label className="block">
                    <span className="block text-sm font-semibold text-foreground mb-2">
                      WhatsApp da assinatura
                    </span>
                    <span className="ui-field">
                      <MessageCircle className="ui-field-icon" />
                      <PhoneInput
                        value={benefitPhone}
                        onChange={setBenefitPhone}
                        className="ui-field-input pl-11"
                      />
                    </span>
                  </label>
                  <UIInput
                    label="Código de acesso (6 dígitos)"
                    icon={Lock}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={benefitCode}
                    onChange={(e) => setBenefitCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                  />
                  {!isValidPhoneBR(benefitPhone) || benefitCode.length !== 6 ? (
                    <p className="text-xs text-muted-foreground">
                      Informe o WhatsApp e o código de acesso da sua assinatura.
                    </p>
                  ) : benefitsQuery.isFetching ? (
                    <div className="skeleton h-16" />
                  ) : benefitsQuery.isError ? (
                    <p className="text-xs text-destructive">
                      Não foi possível confirmar seus benefícios agora. Tente novamente.
                    </p>
                  ) : benefits.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Nenhum benefício disponível. Você pode agendar normalmente.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-muted-foreground">
                        Benefícios confirmados pelo servidor
                      </p>
                      {benefits.map((benefit) => {
                        const key = subscriptionBenefitKey(benefit);
                        const active = key === selectedBenefitKey;
                        const exhausted = benefit.remaining <= 0;
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={exhausted}
                            onClick={() =>
                              setSelectedBenefitKey((current) => (current === key ? null : key))
                            }
                            className={`w-full min-h-[44px] text-left rounded-xl border p-3 transition-colors disabled:opacity-50 ${
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border hover:border-primary"
                            }`}
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold truncate">
                                {displayName(benefit.serviceName)}
                              </span>
                              <span className="text-xs font-bold tabular-nums shrink-0">
                                {exhausted
                                  ? "Esgotado"
                                  : `${benefit.remaining}/${benefit.quantity}`}
                              </span>
                            </span>
                            <span className="block text-xs text-muted-foreground mt-1">
                              {displayName(benefit.planName)} · já usadas {benefit.used}
                              {benefit.currentPeriodEnd &&
                                ` · até ${new Date(benefit.currentPeriodEnd).toLocaleDateString("pt-BR")}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {selectedBenefit && (
                    <UINotice icon={Check} title="Benefício selecionado">
                      Você usará 1 utilização do plano{" "}
                      <strong>{displayName(selectedBenefit.planName)}</strong> para{" "}
                      <strong>{displayName(selectedBenefit.serviceName)}</strong>, sem cobrar o
                      serviço novamente.
                    </UINotice>
                  )}
                  {portalError && (
                    <InlineError message={portalError} onDismiss={() => setPortalError(null)} />
                  )}
                  {benefits.length > 0 && (
                    <CaptchaField onToken={setPortalCaptchaToken} resetKey={portalCaptchaKey} />
                  )}
                  {[...new Map(benefits.map((b) => [b.subscriptionId, b.planName])).entries()].map(
                    ([subscriptionId, planName]) => (
                      <UIButton
                        key={subscriptionId}
                        size="lg"
                        fullWidth
                        variant="outline"
                        icon={CreditCard}
                        disabled={benefitPortal.isPending}
                        onClick={() => benefitPortal.mutate(subscriptionId)}
                      >
                        {benefitPortal.isPending
                          ? "Abrindo..."
                          : `Gerenciar ${displayName(planName)}`}
                      </UIButton>
                    ),
                  )}
                  {benefits.length > 0 && (
                    <button
                      type="button"
                      onClick={forgetBenefitAccess}
                      className="text-xs underline text-muted-foreground hover:text-foreground"
                    >
                      Esquecer este acesso neste aparelho
                    </button>
                  )}
                </div>
              )}
            </div>
            <div
              id="catalogo-servicos"
              className="ui-card scroll-mt-24 rounded-[1.75rem] p-5 sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                    Escolha os serviços
                  </h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Selecione um ou mais serviços para continuar.
                  </p>
                </div>
                {(services ?? []).length > 0 && (
                  <div className="shrink-0">
                    <ViewToggle
                      value={serviceView}
                      onChange={setServiceView}
                      availableViews={CATALOG_VIEWS}
                    />
                  </div>
                )}
              </div>
            </div>

            {loadingServices ? (
              <PublicCardSkeleton rows={3} label="Carregando serviços" />
            ) : (services ?? []).length === 0 ? (
              <EmptyState
                icon={Tag}
                title="Nenhum serviço disponível"
                description="Este profissional ainda não cadastrou serviços para agendamento online."
              />
            ) : (
              <>
                {serviceView === "list" ? (
                  <ul className="space-y-3">
                    {services!.map((s, i) => {
                      const selected = selectedServices.some((x) => x.id === s.id);
                      return (
                        <li
                          key={s.id}
                          className="ui-stagger relative"
                          style={{ ["--i" as string]: i }}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleService(s)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                toggleService(s);
                              }
                            }}
                            aria-pressed={selected}
                            aria-label={`${selected ? "Remover" : "Adicionar"} ${displayName(s.name)}`}
                            data-selected={selected || undefined}
                            className="ui-card w-full rounded-[1.75rem] text-left cursor-pointer p-3.5 transition-colors active:scale-[0.99] data-[selected]:border-primary data-[selected]:ring-2 data-[selected]:ring-primary"
                          >
                            <div className="flex items-center gap-3.5">
                              <div className="relative shrink-0">
                                <SafeImage
                                  src={s.image_url}
                                  alt={displayName(s.name)}
                                  optimizedWidth={128}
                                  loading={i < 4 ? "eager" : "lazy"}
                                  imgClassName="h-14 w-14 rounded-2xl object-cover aspect-square border border-border"
                                  placeholderClassName="ui-icon-bubble h-14 w-14 grid place-items-center rounded-2xl"
                                  icon={Tag}
                                />
                                {selected && (
                                  <span className="absolute -top-1.5 -right-1.5 h-6 w-6 rounded-full grid place-items-center bg-primary text-primary-foreground">
                                    <Check className="h-3 w-3" />
                                  </span>
                                )}
                              </div>
                              <div className="flex min-w-0 flex-1 flex-col items-start">
                                <p className="max-w-full font-bold text-foreground truncate">
                                  {displayName(s.name)}
                                </p>
                                <p className="mt-0.5 max-w-full truncate text-[11px] font-semibold tabular-nums text-muted-foreground inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" /> {s.duration_minutes} min
                                  {eligibleServiceIds.has(s.id) && (
                                    <>
                                      {" · "}
                                      <Gift className="h-3 w-3" /> Incluído em plano
                                    </>
                                  )}
                                </p>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDetailService(s);
                                  }}
                                  aria-label={`Ver detalhes de ${displayName(s.name)}`}
                                  className="inline-flex min-h-[24px] items-center gap-0.5 rounded-full text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                                >
                                  Ver detalhes <ChevronRight className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1.5">
                                <p className="text-base font-bold tabular-nums tracking-tight text-foreground">
                                  {formatBRL(s.price_cents)}
                                </p>
                                <span
                                  className={
                                    selected
                                      ? "inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-primary-foreground"
                                      : "inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-full border border-border px-3 py-1 text-[11px] font-bold text-foreground"
                                  }
                                >
                                  {selected && <Check className="h-3 w-3" />}
                                  {selected ? "Adicionado" : "Adicionar"}
                                </span>
                              </div>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <ul className="grid gap-2.5 grid-cols-2 sm:gap-3 lg:grid-cols-3">
                    {services!.map((s, i) => {
                      const selected = selectedServices.some((x) => x.id === s.id);
                      return (
                        <li
                          key={s.id}
                          className="ui-stagger relative"
                          style={{ ["--i" as string]: i }}
                        >
                          <button
                            type="button"
                            onClick={() => toggleService(s)}
                            aria-pressed={selected}
                            aria-label={`${selected ? "Remover" : "Adicionar"} ${displayName(s.name)}`}
                            data-selected={selected || undefined}
                            className="ui-card w-full h-full rounded-[1.75rem] text-left cursor-pointer overflow-hidden transition-colors active:scale-[0.99] flex flex-col data-[selected]:border-primary data-[selected]:ring-2 data-[selected]:ring-primary"
                          >
                            <div className="relative">
                              <SafeImage
                                src={s.image_url}
                                alt={displayName(s.name)}
                                optimizedWidth={512}
                                loading={i < 4 ? "eager" : "lazy"}
                                imgClassName="w-full aspect-[4/3] object-cover"
                                placeholderClassName="w-full aspect-[4/3] grid place-items-center bg-secondary text-muted-foreground"
                                icon={Tag}
                              />
                              <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-background/95 px-2.5 py-1 text-[11px] font-bold text-foreground border border-border">
                                <Clock className="h-3 w-3" /> {s.duration_minutes} min
                              </span>
                              {selected && (
                                <span className="absolute top-2 right-2 h-7 w-7 rounded-full grid place-items-center bg-primary text-primary-foreground animate-check-in">
                                  <Check className="h-4 w-4" />
                                </span>
                              )}
                            </div>
                            <div className="p-3.5 pb-9 flex flex-col gap-1.5 flex-1">
                              <p className="font-bold truncate text-sm text-foreground">
                                {displayName(s.name)}
                              </p>
                              <p className="text-lg font-bold tabular-nums tracking-tight text-foreground">
                                {formatBRL(s.price_cents)}
                              </p>
                              {eligibleServiceIds.has(s.id) && (
                                <p className="text-[11px] font-semibold text-foreground inline-flex items-center gap-1">
                                  <Gift className="h-3 w-3" /> Incluído em plano
                                </p>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailService(s)}
                            aria-label={`Ver detalhes de ${displayName(s.name)}`}
                            className="absolute bottom-1 right-3 min-h-[44px] inline-flex items-center gap-0.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                          >
                            Ver detalhes <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <UINotice icon={Gift} title="Planos e benefícios">
                  Serviços incluídos em um plano podem ser agendados sem pagar novamente. Para ver
                  seus benefícios e utilizações restantes, use o bloco "Já é assinante?" no topo
                  desta página. O agendamento avulso continua disponível para todos.
                </UINotice>

                {/* Planos mensais */}
                {loadingPlanos ? (
                  <PublicCardSkeleton rows={2} label="Carregando planos" />
                ) : planos && planos.length > 0 ? (
                  <div id="catalogo-planos" className="scroll-mt-24">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-lg sm:text-2xl font-bold tracking-tight text-foreground mb-1 flex items-center gap-2">
                          <Sparkles className="h-5 w-5" /> Planos mensais
                        </h3>
                        <p className="mb-4 text-sm text-muted-foreground">
                          Toque em um plano para assinar pelo Stripe.
                        </p>
                      </div>
                      <div className="shrink-0">
                        <ViewToggle
                          value={planView}
                          onChange={setPlanView}
                          availableViews={CATALOG_VIEWS}
                        />
                      </div>
                    </div>
                    <div
                      className={
                        planView === "list"
                          ? "space-y-3"
                          : "grid gap-2.5 grid-cols-2 sm:gap-4 lg:grid-cols-3"
                      }
                    >
                      {planos.map((p, i) => {
                        const selected = selectedPlan?.id === p.id;
                        const includedCount = (planoServicos ?? []).filter(
                          (item) => item.plan_id === p.id,
                        ).length;
                        const description = [
                          p.description,
                          includedCount > 0
                            ? `Inclui ${includedCount} serviço(s) em cada ciclo.`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        return (
                          <SelectableItemCard
                            key={p.id}
                            name={displayName(p.name)}
                            description={description ? displayName(description) : null}
                            priceCents={p.price_cents}
                            image={p.image_url}
                            chip="Plano mensal"
                            selected={selected}
                            actionLabel={selected ? "Plano selecionado" : "Assinar plano"}
                            onToggle={() => togglePlan(p)}
                            icon={Sparkles}
                            layout={planView === "list" ? "list" : "grid"}
                            className="ui-stagger"
                            style={{ ["--i" as string]: i }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Produtos */}
                {loadingProdutos ? (
                  <PublicCardSkeleton rows={2} label="Carregando produtos" />
                ) : produtos && produtos.length > 0 ? (
                  <div id="catalogo-produtos" className="scroll-mt-24">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-lg sm:text-2xl font-bold tracking-tight text-foreground mb-1 flex items-center gap-2">
                          <ShoppingBag className="h-5 w-5" /> Produtos
                        </h3>
                        <p className="mb-4 text-sm text-muted-foreground">
                          {productSaleEnabled
                            ? "Compre só o produto, sem precisar agendar: Pix ou cartão, para retirar ou receber em casa."
                            : "Produtos são itens adicionais do agendamento: toque para adicionar ao seu pedido junto com um serviço."}
                        </p>
                      </div>
                      <div className="shrink-0">
                        <ViewToggle
                          value={productView}
                          onChange={setProductView}
                          availableViews={CATALOG_VIEWS}
                        />
                      </div>
                    </div>
                    <div
                      className={
                        productView === "list"
                          ? "space-y-3"
                          : "grid gap-2.5 grid-cols-2 sm:gap-4 lg:grid-cols-3"
                      }
                    >
                      {produtos.map((p, i) => {
                        const selected = selectedProducts.some((x) => x.id === p.id);
                        const outOfStock = stockState(p.stock_quantity) === "out";
                        const lowStock = stockState(p.stock_quantity) === "low";
                        return (
                          <SelectableItemCard
                            key={p.id}
                            name={displayName(p.name)}
                            description={p.description ? displayName(p.description) : null}
                            priceCents={p.price_cents}
                            image={p.image_url}
                            chip="Produto"
                            metaLabel={lowStock ? stockLabel(p.stock_quantity) : null}
                            disabled={outOfStock}
                            selected={productSaleEnabled ? false : selected}
                            actionLabel={
                              outOfStock
                                ? "Esgotado"
                                : productSaleEnabled
                                  ? "Comprar"
                                  : selected
                                    ? "Adicionado"
                                    : "Adicionar produto"
                            }
                            onToggle={() =>
                              outOfStock
                                ? undefined
                                : productSaleEnabled
                                  ? setBuyProduct(p)
                                  : toggleProduct(p)
                            }
                            icon={ShoppingBag}
                            layout={productView === "list" ? "list" : "grid"}
                            className="ui-stagger"
                            style={{ ["--i" as string]: i }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {(selectedServices.length > 0 || selectedProducts.length > 0 || selectedPlan) && (
                  <div className="ui-card rounded-[1.75rem] p-3 sm:p-5 space-y-3 sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 shadow-lg">
                    <div className="flex items-center justify-between gap-3 text-sm flex-wrap">
                      <span className="text-muted-foreground">
                        {selectedServices.length > 0 && (
                          <>
                            <strong className="text-foreground">{selectedServices.length}</strong>{" "}
                            serviço(s) ·{" "}
                            {selectedServices.reduce((a, s) => a + s.duration_minutes, 0)} min
                          </>
                        )}
                        {selectedProducts.length > 0 && (
                          <>
                            {selectedServices.length > 0 && " · "}
                            <strong className="text-foreground">
                              {selectedProducts.length}
                            </strong>{" "}
                            produto(s)
                          </>
                        )}
                        {selectedPlan && (
                          <>
                            {(selectedServices.length > 0 || selectedProducts.length > 0) && " · "}
                            <strong className="text-foreground">
                              {displayName(selectedPlan.name)}
                            </strong>
                          </>
                        )}
                      </span>
                      <span className="text-lg font-bold tabular-nums tracking-tight text-foreground">
                        {formatBRL(
                          selectedServices.reduce((a, s) => a + s.price_cents, 0) +
                            selectedProducts.reduce((a, p) => a + p.price_cents, 0),
                        )}
                        {selectedPlan && (
                          <span className="block text-right text-xs font-semibold text-muted-foreground">
                            + {formatBRL(selectedPlan.price_cents)}/mês do plano, à parte
                          </span>
                        )}
                      </span>
                    </div>
                    {selectedServices.length === 0 &&
                      selectedProducts.length > 0 &&
                      !productSaleEnabled && (
                        <p role="status" className="text-xs text-muted-foreground">
                          {selectedPlan
                            ? "Produto(s) só entram no pedido junto com um serviço agendado; na assinatura do plano sozinha eles não são cobrados."
                            : "Total parcial acima. Produtos são itens adicionais: adicione um serviço para continuar o agendamento."}
                        </p>
                      )}
                    {selectedServices.length === 0 && selectedPlan ? (
                      <UIButton
                        size="lg"
                        fullWidth
                        icon={CreditCard}
                        onClick={() => setSubscribePlan(selectedPlan)}
                      >
                        Assinar plano <ArrowRight className="h-5 w-5" />
                      </UIButton>
                    ) : (
                      <UIButton
                        size="lg"
                        fullWidth
                        icon={CalendarCheck2}
                        disabled={selectedServices.length === 0}
                        onClick={proceedFromServices}
                      >
                        Continuar <ArrowRight className="h-5 w-5" />
                      </UIButton>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {step === "employee" && selectedServices.length > 0 && (
          <section className="animate-fade-in-up">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground mb-2">
              Escolha o profissional
            </h2>
            <p className="mb-4 inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-xs font-semibold text-foreground">
              <span className="truncate">
                {selectedServices.map((s) => displayName(s.name)).join(" + ")}
              </span>
              <span className="shrink-0 tabular-nums">
                · {selectedServices.reduce((a, s) => a + s.duration_minutes, 0)} min
              </span>
            </p>
            {eligibleEmployees.length === 0 ? (
              <EmptyState
                icon={Users}
                title="Nenhum profissional disponível"
                description="Ninguém da equipe atende esses serviços no momento. Volte e escolha outro serviço."
              />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {eligibleEmployees.map((emp, i) => (
                  <li key={emp.id}>
                    <button
                      onClick={() => {
                        setEmployee(emp);
                        setStep("when");
                      }}
                      className="ui-card flex min-h-[72px] w-full items-center gap-3 rounded-[1.75rem] p-4 text-left transition-colors hover:bg-muted/60 active:scale-[0.99]"
                    >
                      <SafeImage
                        src={emp.photo_url}
                        alt={`Foto de ${emp.name}`}
                        optimizedWidth={128}
                        loading={i < 4 ? "eager" : "lazy"}
                        imgClassName="h-12 w-12 rounded-full object-cover border border-border shrink-0"
                        placeholderClassName="h-12 w-12 rounded-full grid place-items-center bg-primary text-base font-bold text-primary-foreground shrink-0"
                        placeholderText={emp.name.charAt(0).toUpperCase()}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold text-foreground">{emp.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          Toque para ver os horários
                        </span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {step === "when" && selectedServices.length > 0 && (
          <WhenStep
            pro={pro}
            selectedServices={selectedServices}
            selectedProducts={selectedProducts}
            selectedPlan={selectedPlan}
            employee={employee}
            initialWhen={when}
            onPick={(d) => {
              setWhen(d);
              setStep("form");
            }}
            brand={brand}
          />
        )}

        {step === "form" && selectedServices.length > 0 && when && (
          <FormStep
            pro={pro}
            selectedServices={selectedServices}
            selectedProducts={selectedProducts}
            selectedPlan={selectedPlan}
            employee={employee}
            when={when}
            brand={brand}
            benefit={selectedBenefit}
            benefitPhone={benefitPhone}
            benefitCode={benefitCode}
            depositConfig={depositConfig ?? DEPOSIT_DISABLED}
            onDone={(id, code, usedBenefit) => {
              setConfirmedId(id);
              setConfirmedCode(code);
              setConfirmedBenefit(usedBenefit);
              setStep("done");
            }}
          />
        )}

        {step === "done" && selectedServices.length > 0 && when && confirmedId && (
          <DoneStep
            pro={pro}
            selectedServices={selectedServices}
            selectedProducts={selectedProducts}
            selectedPlan={selectedPlan}
            employee={employee}
            when={when}
            agendamentoId={confirmedId}
            accessCode={confirmedCode}
            usedBenefitName={confirmedBenefit}
            onReset={() => {
              setSelectedServices([]);
              setSelectedProducts([]);
              setSelectedPlan(null);
              setEmployee(null);
              setWhen(null);
              setConfirmedId(null);
              setConfirmedCode(null);
              setConfirmedBenefit(null);
              setStep("service");
            }}
          />
        )}

        {detailService && (
          <Modal
            onClose={() => setDetailService(null)}
            hideFooter
            variant="sheet"
            ariaLabel={`Detalhes de ${displayName(detailService.name)}`}
            contentClassName="overflow-y-auto p-0 pb-0 sm:max-w-sm sm:p-0"
          >
            <div className="relative overflow-hidden rounded-t-[1.75rem] sm:rounded-t-3xl">
              <SafeImage
                src={detailService.image_url}
                alt={displayName(detailService.name)}
                optimizedWidth={768}
                imgClassName="w-full aspect-[16/10] object-cover sm:aspect-square"
                placeholderClassName="w-full aspect-[16/10] grid place-items-center bg-secondary text-muted-foreground sm:aspect-square"
                icon={Tag}
              />
              <button
                type="button"
                onClick={() => setDetailService(null)}
                aria-label="Fechar detalhes"
                className="absolute right-3 top-3 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-background/95 text-foreground shadow-[var(--shadow-card)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
              <h3 className="text-xl font-bold tracking-tight">
                {displayName(detailService.name)}
              </h3>
              <div className="flex items-center gap-4 text-sm">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Clock className="h-4 w-4" /> {detailService.duration_minutes} minutos
                </span>
                <span className="rounded-full bg-primary px-3 py-1.5 text-base font-bold tabular-nums text-primary-foreground">
                  {formatBRL(detailService.price_cents)}
                </span>
              </div>
              {detailService.description && (
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {displayName(detailService.description)}
                </p>
              )}
              <button
                onClick={() => {
                  toggleService(detailService);
                  setDetailService(null);
                }}
                className="btn-gradient w-full rounded-full"
              >
                {selectedServices.some((x) => x.id === detailService.id)
                  ? "Remover serviço"
                  : "Adicionar este serviço"}
              </button>
            </div>
          </Modal>
        )}

        {subscribePlan && (
          <PlanCheckoutModal
            plan={subscribePlan}
            professionalName={pro.business_name}
            onClose={() => setSubscribePlan(null)}
          />
        )}

        {buyProduct && productSaleConfig && (
          <ProductCheckoutModal
            slug={pro.slug}
            businessName={pro.business_name}
            businessAddress={pro.address ?? null}
            products={(produtos ?? []).map((item) => ({
              id: item.id,
              name: displayName(item.name),
              price_cents: item.price_cents,
              image_url: item.image_url,
              stock_quantity: item.stock_quantity ?? null,
            }))}
            initialProductId={buyProduct.id}
            config={productSaleConfig}
            onClose={() => setBuyProduct(null)}
          />
        )}
      </main>

      <footer className="text-center pt-8 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:pb-[calc(6.5rem+env(safe-area-inset-bottom))] text-xs text-muted-foreground">
        Agendamento por{" "}
        <a href="/" className="ui-link font-bold text-sm">
          Zodyn
        </a>
        <span className="mt-2 flex justify-center gap-5">
          <a href="/termos" className="ui-link">
            Termos de Uso
          </a>
          <a href="/privacidade" className="ui-link">
            Privacidade
          </a>
        </span>
      </footer>

      {pro.phone && step !== "done" && (
        <WhatsAppFloat phone={pro.phone} raised={step === "service" || step === "form"} />
      )}
    </div>
  );
}

/** Card selecionável de catálogo (produto/plano) na página pública. */
function SelectableItemCard({
  name,
  description,
  priceCents,
  image,
  chip,
  metaLabel,
  disabled = false,
  selected,
  actionLabel,
  onToggle,
  icon: Icon,
  layout = "grid",
  className,
  style,
}: {
  name: string;
  description?: string | null;
  priceCents: number;
  image?: string | null;
  chip: string;
  /** Selo curto extra (ex.: "Restam 2" no estoque baixo). */
  metaLabel?: string | null;
  /** Esgotado: card visível, mas não compra/adiciona. */
  disabled?: boolean;
  selected: boolean;
  actionLabel: string;
  onToggle: () => void;
  icon: LucideIcon;
  layout?: "list" | "grid";
  className?: string;
  style?: React.CSSProperties;
}) {
  const interactiveProps = {
    role: "button" as const,
    tabIndex: disabled ? -1 : 0,
    "aria-disabled": disabled || undefined,
    onClick: disabled ? undefined : onToggle,
    onKeyDown: disabled
      ? undefined
      : (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        },
    "data-selected": selected || undefined,
    style,
  };
  const actionPill = (
    <span
      className={cn(
        "inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold transition-colors",
        selected ? "bg-primary text-primary-foreground" : "border border-border text-foreground",
      )}
    >
      {selected && <Check className="h-3 w-3" />}
      {actionLabel}
    </span>
  );

  if (layout === "list") {
    return (
      <div
        {...interactiveProps}
        className={cn(
          "ui-card w-full rounded-[1.75rem] text-left p-4 transition-colors data-[selected]:border-primary data-[selected]:ring-2 data-[selected]:ring-primary",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer active:scale-[0.99]",
          className,
        )}
      >
        <div className="flex items-center gap-3.5">
          <div className="relative shrink-0">
            <SafeImage
              src={image}
              alt={displayName(name)}
              optimizedWidth={128}
              imgClassName="h-14 w-14 rounded-2xl object-cover aspect-square border border-border"
              placeholderClassName="ui-icon-bubble h-14 w-14 grid place-items-center rounded-2xl"
              icon={Icon}
            />
            {selected && (
              <span className="absolute -top-1.5 -right-1.5 h-6 w-6 rounded-full grid place-items-center bg-primary text-primary-foreground">
                <Check className="h-3 w-3" />
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-bold text-foreground truncate">{displayName(name)}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-muted-foreground">
              {chip}
              {metaLabel ? ` · ${metaLabel}` : ""}
            </p>
            {description && (
              <p className="text-sm text-muted-foreground mt-0.5 line-clamp-1">
                {displayName(description)}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <p className="text-base font-bold tabular-nums tracking-tight text-foreground">
              {formatBRL(priceCents)}
            </p>
            {actionPill}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      {...interactiveProps}
      className={cn(
        "ui-card w-full h-full rounded-[1.75rem] text-left overflow-hidden transition-colors flex flex-col data-[selected]:border-primary data-[selected]:ring-2 data-[selected]:ring-primary",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer active:scale-[0.99]",
        className,
      )}
    >
      <div className="relative">
        <SafeImage
          src={image}
          alt={displayName(name)}
          optimizedWidth={512}
          imgClassName="w-full aspect-[4/3] object-cover"
          placeholderClassName="w-full aspect-[4/3] grid place-items-center bg-secondary text-muted-foreground"
          icon={Icon}
        />
        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-background/95 px-2.5 py-1 text-[11px] font-bold text-foreground border border-border">
          {chip}
          {metaLabel ? ` · ${metaLabel}` : ""}
        </span>
        {selected && (
          <span className="absolute top-2 right-2 h-7 w-7 rounded-full grid place-items-center bg-primary text-primary-foreground animate-check-in">
            <Check className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="p-3.5 flex flex-col gap-1.5 flex-1">
        <p className="font-bold truncate text-sm text-foreground">{displayName(name)}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="text-lg font-bold tabular-nums tracking-tight text-foreground">
            {formatBRL(priceCents)}
          </p>
          {actionPill}
        </div>
        {description && (
          <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
            {displayName(description)}
          </p>
        )}
      </div>
    </div>
  );
}

/** Checkout direto da assinatura de um plano, sem exigir agendamento. */
function PlanCheckoutModal({
  plan,
  professionalName,
  onClose,
}: {
  plan: Plano;
  professionalName: string;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const checkout = useMutation({
    mutationFn: async () => {
      const errors = validateContactFields({ name, phone, email });
      const firstError = firstContactError(errors);
      if (firstError) {
        setFieldErrors(errors);
        throw new Error(firstError);
      }
      setFieldErrors({});
      setSubmitError(null);
      requireCaptchaTokenProd(captchaToken);
      const result = await startPlanCheckout({
        plan_id: plan.id,
        name: name.trim(),
        phone,
        email: email.trim() || undefined,
        captchaToken,
      });
      window.location.href = result.url;
    },
    onError: (e: Error) => {
      if (!isContactFieldError(e.message)) {
        setSubmitError(
          friendlyPublicError(e, "Não foi possível abrir o pagamento do plano. Tente de novo."),
        );
      }
      setCaptchaToken(null);
      setCaptchaKey((key) => key + 1);
    },
  });

  return (
    <Modal
      onClose={onClose}
      hideFooter
      variant="sheet"
      ariaLabel={`Assinar ${displayName(plan.name)}`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Fechar"
        className="absolute right-3 top-3 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-secondary text-foreground"
      >
        <X className="h-5 w-5" />
      </button>
      <div className="space-y-4 pr-12">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground">
            Assinar {displayName(plan.name)}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {professionalName} · {formatBRL(plan.price_cents)} por ciclo. O pagamento é feito no
            Stripe; seus dados de cartão não passam por este site.
          </p>
        </div>
        <UIInput
          label="Nome completo"
          icon={User}
          required
          value={name}
          error={fieldErrors.name}
          onChange={(e) => {
            setName(e.target.value);
            setFieldErrors((prev) => ({
              ...prev,
              name: e.target.value.trim()
                ? validateContactFields({ name: e.target.value, phone, email }).name
                : undefined,
            }));
          }}
          autoComplete="name"
          placeholder="Seu nome completo"
        />
        <label className="block">
          <span className="block text-sm font-semibold text-foreground mb-2">WhatsApp</span>
          <span className="ui-field">
            <MessageCircle className="ui-field-icon" />
            <PhoneInput
              value={phone}
              onChange={(value) => {
                setPhone(value);
                setFieldErrors((prev) => ({
                  ...prev,
                  phone: value.trim()
                    ? validateContactFields({ name, phone: value, email }).phone
                    : undefined,
                }));
              }}
              className="ui-field-input pl-11"
              aria-invalid={fieldErrors.phone ? true : undefined}
            />
          </span>
          {fieldErrors.phone && (
            <span role="alert" className="mt-1 block text-xs font-medium text-destructive">
              {fieldErrors.phone}
            </span>
          )}
        </label>
        <UIInput
          label="E-mail (opcional)"
          icon={Mail}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          error={fieldErrors.email}
          onChange={(e) => {
            setEmail(e.target.value);
            setFieldErrors((prev) => ({
              ...prev,
              email: e.target.value.trim()
                ? validateContactFields({ name, phone, email: e.target.value }).email
                : undefined,
            }));
          }}
          placeholder="seu@email.com"
        />
        <CaptchaField onToken={setCaptchaToken} resetKey={captchaKey} />
        {submitError && (
          <InlineError message={submitError} onDismiss={() => setSubmitError(null)} />
        )}
        <UIButton
          type="button"
          size="lg"
          fullWidth
          icon={CreditCard}
          disabled={checkout.isPending}
          onClick={() => checkout.mutate()}
        >
          {checkout.isPending ? "Abrindo pagamento..." : "Assinar plano com Stripe"}
        </UIButton>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] w-full rounded-full text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors"
        >
          Agora não
        </button>
      </div>
    </Modal>
  );
}

/** Skeleton na forma do card de lista (foto + nome/meta + preço/pílula). */
function PublicCardSkeleton({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div className="space-y-3" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} aria-hidden className="ui-card rounded-[1.75rem] p-4">
          <div className="flex items-center gap-3.5">
            <div className="skeleton h-14 w-14 shrink-0 !rounded-2xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton h-4 w-2/5 max-w-full" />
              <div className="skeleton h-3 w-3/5 max-w-full" />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <div className="skeleton h-5 w-16" />
              <div className="skeleton h-8 w-20 !rounded-full" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function WhatsAppFloat({ phone, raised }: { phone: string; raised?: boolean }) {
  const full = whatsappDigitsBR(phone);
  return (
    <a
      href={`https://wa.me/${full}`}
      target="_blank"
      rel="noopener noreferrer"
      className={`fixed right-4 z-40 hidden h-14 w-14 sm:grid place-items-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95 sm:right-6 ${
        raised
          ? "bottom-[calc(6.5rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(1.5rem+env(safe-area-inset-bottom))]"
      }`}
      aria-label="Fale conosco pelo WhatsApp"
    >
      <MessageCircle className="h-7 w-7" />
    </a>
  );
}

function WhenStep({
  pro,
  selectedServices,
  selectedProducts,
  selectedPlan,
  employee,
  initialWhen,
  onPick,
  brand,
}: {
  pro: {
    id: string;
    business_name: string;
    address?: string | null;
    timezone?: string | null;
  };
  selectedServices: Service[];
  selectedProducts: Produto[];
  selectedPlan: Plano | null;
  employee: Employee | null;
  /** Horário já escolhido (voltar do formulário preserva data e horário). */
  initialWhen?: Date | null;
  onPick: (d: Date) => void;
  brand: string;
}) {
  const combinedDuration = useMemo(
    () => selectedServices.reduce((a, s) => a + s.duration_minutes, 0),
    [selectedServices],
  );
  // Voltar do formulário: reabre no mês/dia do horário já escolhido, no fuso
  // do negócio, em vez de limpar a seleção.
  const initialDay = useMemo<Date | null>(() => {
    if (!initialWhen) return null;
    const [year, month, day] = zonedDateKey(initialWhen, pro.timezone).split("-").map(Number);
    return new Date(year, month - 1, day);
  }, [initialWhen, pro.timezone]);
  const [monthStart, setMonthStart] = useState(() => {
    const base = initialDay ?? new Date();
    const d = new Date(base.getFullYear(), base.getMonth(), 1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [selectedDay, setSelectedDay] = useState<Date | null>(initialDay);
  const [dayView, setDayView] = useState<"lista" | "calendario">("lista");
  const dayListRef = useRef<HTMLDivElement>(null);

  // Na lista, mantém o dia escolhido visível na linha rolável (sem rolar a página).
  useEffect(() => {
    if (dayView !== "lista" || !selectedDay) return;
    const el = dayListRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && dayListRef.current) {
      dayListRef.current.scrollTo({
        left: Math.max(0, el.offsetLeft - dayListRef.current.clientWidth / 2 + el.clientWidth / 2),
        behavior: "smooth",
      });
    }
  }, [dayView, selectedDay]);

  // Professional-wide availability (fallback when employee has none).
  const {
    data: proAvail,
    isLoading: loadingProAvail,
    isError: errorProAvail,
    refetch: refetchProAvail,
  } = useQuery({
    queryKey: ["public-avail", pro.id],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("weekday,start_time,end_time")
        .eq("professional_id", pro.id);
      if (error) throw error;
      return data as AvailabilityRow[];
    },
  });

  const {
    data: empAvail,
    isLoading: loadingEmpAvail,
    isError: errorEmpAvail,
    refetch: refetchEmpAvail,
  } = useQuery({
    queryKey: ["public-emp-avail", employee?.id],
    enabled: !!employee,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.disponibilidadeFuncionario)
        .select("weekday, start_time, end_time")
        .eq("employee_id", employee!.id);
      if (error) throw error;
      return data as AvailabilityRow[];
    },
  });

  const avail: AvailabilityRow[] | undefined = useMemo(() => {
    if (!employee) return proAvail;
    if (!empAvail || !proAvail) return undefined;
    // Use employee's own hours if defined; otherwise fall back to the business.
    return empAvail.length > 0 ? empAvail : proAvail;
  }, [employee, empAvail, proAvail]);

  const queryClient = useQueryClient();
  // Fetchers compartilhados entre as queries da tela e o prefetch em idle
  // (próximo mês/dias): mesma queryKey + mesma função, sem drift.
  const fetchBlocks = async (month: Date) => {
    const { start, end } = zonedMonthBounds(
      month.getFullYear(),
      month.getMonth() + 1,
      pro.timezone,
    );
    const { data, error } = await supabase
      .from(db.bloqueios)
      .select("starts_at,ends_at")
      .eq("professional_id", pro.id)
      .lt("starts_at", end.toISOString())
      .gt("ends_at", start.toISOString());
    if (error) throw error;
    return data as Block[];
  };
  const fetchEmpBlocks = async (month: Date) => {
    const { start, end } = zonedMonthBounds(
      month.getFullYear(),
      month.getMonth() + 1,
      pro.timezone,
    );
    const { data, error } = await supabase
      .from(db.bloqueiosFuncionario)
      .select("starts_at,ends_at")
      .eq("employee_id", employee!.id)
      .lt("starts_at", end.toISOString())
      .gt("ends_at", start.toISOString());
    if (error) throw error;
    return data as Block[];
  };
  const fetchBusy = async (day: Date) => {
    const { start: from, end: to } = zonedDayBounds(
      day.getFullYear(),
      day.getMonth() + 1,
      day.getDate(),
      pro.timezone,
    );
    if (employee) {
      const { data, error } = await supabase.rpc("get_employee_busy_slots", {
        _employee_id: employee.id,
        _from: from.toISOString(),
        _to: to.toISOString(),
      });
      if (error) throw error;
      return (data as BusySlot[]) ?? [];
    }
    const { data, error } = await supabase.rpc("get_busy_slots", {
      _professional_id: pro.id,
      _from: from.toISOString(),
      _to: to.toISOString(),
    });
    if (error) throw error;
    return (data as BusySlot[]) ?? [];
  };

  const {
    data: proBlocks,
    isLoading: loadingProBlocks,
    isError: errorProBlocks,
    refetch: refetchProBlocks,
  } = useQuery({
    queryKey: ["public-blocks", pro.id, monthStart.toISOString()],
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: () => fetchBlocks(monthStart),
  });

  const {
    data: empBlocks,
    isLoading: loadingEmpBlocks,
    isError: errorEmpBlocks,
    refetch: refetchEmpBlocks,
  } = useQuery({
    queryKey: ["public-emp-blocks", employee?.id, monthStart.toISOString()],
    staleTime: 0,
    refetchOnMount: "always",
    enabled: !!employee,
    queryFn: () => fetchEmpBlocks(monthStart),
  });

  const {
    data: busy,
    isLoading: loadingBusy,
    isError: errorBusy,
    refetch: refetchBusy,
  } = useQuery({
    queryKey: ["public-busy", pro.id, employee?.id ?? "none", selectedDay?.toISOString()],
    enabled: !!selectedDay,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: () => fetchBusy(selectedDay!),
  });

  // Deixa o próximo pronto: em idle, aquece bloqueios do mês seguinte e
  // horários ocupados dos próximos 3 dias. Trocar de mês/dia mostra o
  // cache na hora (o refetchOnMount continua conferindo em segundo plano).
  // Só idle para não competir com o carregamento da tela.
  useEffect(() => {
    const warm = () => {
      const nextMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
      void queryClient.prefetchQuery({
        queryKey: ["public-blocks", pro.id, nextMonth.toISOString()],
        queryFn: () => fetchBlocks(nextMonth),
      });
      if (employee) {
        void queryClient.prefetchQuery({
          queryKey: ["public-emp-blocks", employee.id, nextMonth.toISOString()],
          queryFn: () => fetchEmpBlocks(nextMonth),
        });
      }
      const base = selectedDay ?? new Date();
      for (let i = 1; i <= 3; i++) {
        const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        void queryClient.prefetchQuery({
          queryKey: ["public-busy", pro.id, employee?.id ?? "none", day.toISOString()],
          queryFn: () => fetchBusy(day),
        });
      }
    };
    const idle = window.requestIdleCallback?.(warm, { timeout: 3000 });
    const timer = idle === undefined ? window.setTimeout(warm, 2000) : undefined;
    return () => {
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // fetchBlocks/fetchEmpBlocks/fetchBusy fecham sobre pro/employee atuais.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, pro.id, employee?.id, monthStart, selectedDay]);

  const daysGrid = useMemo(() => {
    const first = new Date(monthStart);
    const startWeekday = weekdayInTimeZone(first, pro.timezone);
    const cells: Array<Date | null> = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    const end = new Date(monthStart);
    end.setMonth(end.getMonth() + 1);
    for (let d = new Date(first); d < end; d.setDate(d.getDate() + 1)) cells.push(new Date(d));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [monthStart, pro.timezone]);

  const listDays = useMemo(() => {
    const [y, m, d] = zonedTodayKey(pro.timezone).split("-").map(Number);
    return Array.from({ length: 14 }, (_, i) => new Date(y, m - 1, d + i));
  }, [pro.timezone]);

  const todayKey = useMemo(() => zonedTodayKey(pro.timezone), [pro.timezone]);

  const dayHasAvailability = (day: Date) => {
    if (!avail) return false;
    return avail.some((r) => r.weekday === weekdayInTimeZone(day, pro.timezone));
  };

  // Dia coberto por bloqueio (estabelecimento ou funcionário) não é
  // selecionável: sem isso o cliente clicava e só então via zero horários,
  // ou pior, horários livres se a consulta de bloqueios viesse vazia.
  const dayFullyBlocked = (day: Date) => {
    const { start, end } = zonedDayBounds(
      day.getFullYear(),
      day.getMonth() + 1,
      day.getDate(),
      pro.timezone,
    );
    const ranges = [...(proBlocks ?? []), ...(employee ? (empBlocks ?? []) : [])];
    return ranges.some((b) => new Date(b.starts_at) <= start && new Date(b.ends_at) >= end);
  };

  const combinedBlocks = useMemo<Block[]>(() => {
    const list: Block[] = [];
    if (proBlocks) list.push(...proBlocks);
    if (employee && empBlocks) list.push(...empBlocks);
    return list;
  }, [proBlocks, empBlocks, employee]);

  const slots = useMemo(() => {
    if (!selectedDay || !avail || !proBlocks || !busy) return [];
    if (employee && !empBlocks) return [];
    return computeSlots({
      day: selectedDay,
      serviceDurationMinutes: combinedDuration,
      availability: avail,
      blocks: combinedBlocks,
      busy,
      timeZone: pro.timezone,
    });
  }, [
    selectedDay,
    avail,
    proBlocks,
    empBlocks,
    busy,
    combinedDuration,
    employee,
    combinedBlocks,
    pro.timezone,
  ]);

  const loadingAvail =
    loadingProAvail || loadingProBlocks || (!!employee && (loadingEmpAvail || loadingEmpBlocks));
  const errorAvail =
    errorProAvail || errorProBlocks || (!!employee && (errorEmpAvail || errorEmpBlocks));
  const slotsLoading = loadingBusy || loadingAvail;

  // Primeiro dia disponível já selecionado: cliente cai direto nos horários,
  // como na referência, em vez de um card vazio pedindo a data.
  useEffect(() => {
    if (selectedDay || loadingAvail || errorAvail || !avail) return;
    const first = listDays.find((d) => dayHasAvailability(d) && !dayFullyBlocked(d));
    if (first) {
      setSelectedDay(first);
      setMonthStart(new Date(first.getFullYear(), first.getMonth(), 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDay, loadingAvail, errorAvail, avail, proBlocks, empBlocks, employee]);

  return (
    <section className="animate-fade-in-up">
      <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            Escolha data e horário
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {selectedServices.map((s) => displayName(s.name)).join(" + ")} · {combinedDuration} min
            {employee ? ` · com ${employee.name}` : ""}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-bold tabular-nums text-primary-foreground">
            <Clock className="h-3.5 w-3.5" /> {combinedDuration} min no total
          </span>
        </span>
      </div>

      <div
        className="mb-4 inline-flex rounded-full border border-border bg-muted/50 p-1"
        role="group"
        aria-label="Visualização dos dias"
      >
        {(
          [
            ["lista", "Lista"],
            ["calendario", "Calendário"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={dayView === value}
            onClick={() => setDayView(value)}
            className={`min-h-[40px] rounded-full px-4 text-sm font-bold transition active:scale-95 ${
              dayView === value
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)] lg:items-start">
        <div
          className={
            dayView === "lista"
              ? "ui-card grid gap-0 rounded-[1.75rem] p-4 sm:p-5"
              : "grid gap-4 sm:grid-cols-2 lg:items-start"
          }
        >
          {dayView === "lista" ? (
            <div className="min-w-0">
              <div
                ref={dayListRef}
                className="flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:grid lg:grid-cols-7 lg:overflow-visible lg:pb-0"
                aria-label="Próximos 14 dias"
              >
                {listDays.map((d) => {
                  const pad = (n: number) => String(n).padStart(2, "0");
                  const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                  const blocked = dayFullyBlocked(d);
                  const canSelect = dayHasAvailability(d) && !blocked;
                  const selected =
                    selectedDay &&
                    key ===
                      `${selectedDay.getFullYear()}-${pad(selectedDay.getMonth() + 1)}-${pad(selectedDay.getDate())}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={!canSelect || loadingAvail}
                      aria-pressed={!!selected}
                      aria-label={`${formatLongDate(d, pro.timezone)}${blocked ? " — indisponível" : !canSelect ? " — sem horários" : ""}`}
                      onClick={() => {
                        setSelectedDay(d);
                        setMonthStart(new Date(d.getFullYear(), d.getMonth(), 1));
                      }}
                      className={`flex h-[92px] shrink-0 basis-[calc((100%-1.5rem)/4.35)] sm:basis-[calc((100%-3rem)/7)] lg:w-full lg:basis-auto snap-start flex-col items-center justify-center gap-1 rounded-[1.75rem] border transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-35 ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground shadow-lg shadow-primary/25"
                          : "border-border bg-background hover:bg-muted"
                      }`}
                    >
                      <span
                        className={`text-[13px] font-semibold uppercase tracking-wide ${selected ? "text-primary-foreground/85" : "text-muted-foreground"}`}
                      >
                        {d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "")}
                      </span>
                      <span className="text-[28px] font-extrabold leading-none tabular-nums">
                        {d.getDate()}
                      </span>
                      {key === todayKey && (
                        <span
                          className={`text-[10px] font-bold uppercase ${selected ? "text-primary-foreground/85" : "text-primary"}`}
                        >
                          Hoje
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="ui-card rounded-[1.75rem] p-4">
              <div className="flex items-center justify-between mb-3">
                <button
                  onClick={() => {
                    const d = new Date(monthStart);
                    d.setMonth(d.getMonth() - 1);
                    const target = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
                    if (target >= todayKey.slice(0, 7)) setMonthStart(d);
                  }}
                  className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-md hover:bg-muted"
                  aria-label="Mês anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="font-semibold whitespace-nowrap first-letter:uppercase">
                  {monthStart.toLocaleDateString("pt-BR", {
                    month: "long",
                    year: "numeric",
                  })}
                </span>
                <button
                  onClick={() => {
                    const d = new Date(monthStart);
                    d.setMonth(d.getMonth() + 1);
                    setMonthStart(d);
                  }}
                  className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-md hover:bg-muted"
                  aria-label="Próximo mês"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground mb-1">
                {WEEKDAYS_PT_SHORT.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {daysGrid.map((d, i) => {
                  if (!d) return <div key={i} />;
                  const pad = (n: number) => String(n).padStart(2, "0");
                  const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                  const past = key < todayKey;
                  const blocked = dayFullyBlocked(d);
                  const canSelect = !past && dayHasAvailability(d) && !blocked;
                  const selected =
                    selectedDay &&
                    key ===
                      `${selectedDay.getFullYear()}-${pad(selectedDay.getMonth() + 1)}-${pad(selectedDay.getDate())}`;
                  const isToday = key === todayKey;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!canSelect}
                      onClick={() => setSelectedDay(d)}
                      aria-label={`${formatLongDate(d, pro.timezone)}${isToday ? " — hoje" : ""}${blocked ? " — indisponível" : !canSelect ? " — sem horários" : ""}`}
                      title={blocked ? "Dia indisponível" : undefined}
                      data-selected={selected || undefined}
                      data-today={isToday || undefined}
                      className={`aspect-square w-full max-w-11 justify-self-center rounded-full text-sm font-semibold tabular-nums transition active:scale-95 disabled:cursor-not-allowed ${
                        blocked && !past
                          ? "bg-muted text-muted-foreground line-through opacity-70"
                          : "disabled:opacity-30 hover:bg-muted"
                      } data-[today]:ring-2 data-[today]:ring-primary data-[selected]:!bg-primary data-[selected]:!text-primary-foreground data-[selected]:ring-0`}
                    >
                      {d.getDate()}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1">
                  <span className="h-2.5 w-2.5 rounded-full ring-2 ring-primary" /> Hoje
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-primary" /> Selecionado
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-muted line-through" /> Indisponível
                </span>
              </div>
            </div>
          )}

          <div className={`animate-fade-in-up ${dayView === "lista" ? "" : "lg:min-h-[320px]"}`}>
            {selectedDay ? (
              <div
                className={
                  dayView === "lista"
                    ? "h-full border-t border-border pt-4 mt-4"
                    : "ui-card h-full rounded-[1.75rem] p-4"
                }
              >
                <h3
                  className={
                    dayView === "lista"
                      ? "sr-only"
                      : "font-semibold mb-3 flex items-center justify-between gap-2 flex-wrap"
                  }
                >
                  <span>
                    Horários ·{" "}
                    <span className="inline-block first-letter:uppercase">
                      {formatLongDate(selectedDay, pro.timezone)}
                    </span>
                  </span>
                  {!loadingBusy && slots.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-bold tabular-nums text-foreground">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {slots.length} disponíveis
                    </span>
                  )}
                </h3>
                {errorAvail || errorBusy ? (
                  <EmptyState
                    icon={CalendarX}
                    title="Não foi possível carregar os horários"
                    description="Verifique sua conexão e tente de novo."
                    variant="error"
                    action={
                      <button
                        type="button"
                        onClick={() => {
                          void refetchProAvail();
                          void refetchProBlocks();
                          void refetchBusy();
                          if (employee) {
                            void refetchEmpAvail();
                            void refetchEmpBlocks();
                          }
                        }}
                        className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground"
                      >
                        Tentar novamente
                      </button>
                    }
                    className="rounded-[1.75rem] py-8"
                  />
                ) : slotsLoading ? (
                  <div
                    className={
                      dayView === "lista"
                        ? "grid grid-cols-4 gap-2.5 sm:grid-cols-6"
                        : "grid grid-cols-3 gap-2.5 min-[480px]:grid-cols-4"
                    }
                  >
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="skeleton h-[52px] rounded-full" />
                    ))}
                  </div>
                ) : slots.length === 0 ? (
                  <EmptyState
                    icon={CalendarX}
                    title="Sem horários nesse dia"
                    description="Todos os horários estão ocupados ou bloqueados. Escolha outro dia no calendário."
                    className="rounded-[1.75rem] py-8"
                  />
                ) : (
                  <div className="space-y-5">
                    {initialWhen &&
                      initialDay &&
                      selectedDay &&
                      selectedDay.getFullYear() === initialDay.getFullYear() &&
                      selectedDay.getMonth() === initialDay.getMonth() &&
                      selectedDay.getDate() === initialDay.getDate() &&
                      (slots.some((s) => s.getTime() === initialWhen.getTime()) ? (
                        <p role="status" className="text-xs text-muted-foreground">
                          Horário anterior mantido:{" "}
                          <strong className="text-foreground">
                            {formatTime(initialWhen, pro.timezone)}
                          </strong>
                          . Toque nele para confirmar ou escolha outro.
                        </p>
                      ) : (
                        <p role="status" className="text-xs text-muted-foreground">
                          O horário anterior ({formatTime(initialWhen, pro.timezone)}) não está mais
                          disponível. Escolha outro horário.
                        </p>
                      ))}
                    {[
                      { label: "Manhã", range: "até 12h", from: 0, to: 12, Icon: Sunrise },
                      { label: "Tarde", range: "12h às 18h", from: 12, to: 18, Icon: Sun },
                      {
                        label: "Noite",
                        range: "a partir das 18h",
                        from: 18,
                        to: 24,
                        Icon: MoonStar,
                      },
                    ].map(({ label, range, from, to, Icon }) => {
                      const periodSlots = slots.filter((s) => {
                        const h = hourInTimeZone(s, pro.timezone);
                        return h >= from && h < to;
                      });
                      if (periodSlots.length === 0) return null;
                      return (
                        <section
                          key={label}
                          aria-label={`Horários da ${label.toLowerCase()}`}
                          className="border-t border-border/70 pt-4 first:border-t-0 first:pt-0"
                        >
                          <div className="mb-3 flex items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                              <Icon className="h-4 w-4" aria-hidden />
                            </span>
                            <h4 className="text-sm font-bold text-foreground">{label}</h4>
                            <span className="hidden text-xs font-medium text-muted-foreground min-[420px]:inline">
                              {range}
                            </span>
                            <span className="ml-auto rounded-full bg-muted px-2.5 py-1 text-[11px] font-bold tabular-nums text-muted-foreground">
                              {periodSlots.length}{" "}
                              {periodSlots.length === 1 ? "horário" : "horários"}
                            </span>
                          </div>
                          <div
                            className={
                              dayView === "lista"
                                ? "grid grid-cols-4 gap-2.5 sm:grid-cols-6"
                                : "grid grid-cols-3 gap-2.5 min-[480px]:grid-cols-4"
                            }
                          >
                            {periodSlots.map((s) => {
                              const chosen =
                                initialWhen !== null &&
                                initialWhen !== undefined &&
                                s.getTime() === initialWhen.getTime();
                              return (
                                <button
                                  key={s.toISOString()}
                                  type="button"
                                  onClick={() => onPick(s)}
                                  aria-pressed={chosen}
                                  aria-label={`${formatTime(s, pro.timezone)}${chosen ? " — horário escolhido anteriormente" : ""}`}
                                  className={`flex h-[52px] min-h-[52px] w-full items-center justify-center gap-1 self-start rounded-full border px-1 py-0 text-[15px] font-bold leading-none tabular-nums transition active:scale-[0.96] sm:text-base ${
                                    chosen
                                      ? "border-primary bg-primary text-primary-foreground shadow-lg shadow-primary/25"
                                      : "border-border bg-background text-foreground hover:bg-muted"
                                  }`}
                                >
                                  {formatTime(s, pro.timezone)}
                                  {chosen && <Check className="h-4 w-4 shrink-0" strokeWidth={3} />}
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div
                className={
                  dayView === "lista"
                    ? "grid h-full min-h-[180px] place-items-center border-t border-border pt-4 mt-4 text-center"
                    : "ui-card grid h-full place-items-center rounded-[1.75rem] p-4 text-center"
                }
              >
                <div>
                  <CalendarIcon className="h-8 w-8 mx-auto text-muted-foreground/50 mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Selecione uma data para ver os horários disponíveis.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        <OrderSummary
          services={selectedServices}
          products={selectedProducts}
          plan={selectedPlan}
          employee={employee}
          businessName={pro.business_name}
          address={pro.address ?? null}
          timeZone={pro.timezone}
        />
      </div>
    </section>
  );
}

function FormStep({
  pro,
  selectedServices,
  selectedProducts,
  selectedPlan,
  employee,
  when,
  onDone,
  brand,
  benefit,
  benefitPhone,
  benefitCode,
  depositConfig,
}: {
  pro: {
    id: string;
    slug: string;
    business_name: string;
    address?: string | null;
    timezone?: string | null;
  };
  selectedServices: Service[];
  selectedProducts: Produto[];
  selectedPlan: Plano | null;
  employee: Employee | null;
  when: Date;
  onDone: (id: string, accessCode: string, usedBenefitName: string | null) => void;
  brand: string;
  /** Benefício validado na etapa de serviços (o servidor confirma de novo ao agendar). */
  benefit: SubscriptionBenefit | null;
  benefitPhone: string;
  benefitCode: string;
  depositConfig: DepositConfig;
}) {
  // Rascunho local só com dados de contato (nunca segredos). Não se aplica ao
  // fluxo de benefício, onde o WhatsApp já foi validado na etapa anterior.
  const draftKey = `booking-form:${pro.slug}`;
  const bookingDraft = useDraft(
    draftKey,
    { name: "", phone: benefitPhone, email: "", notes: "" },
    { enabled: !benefit },
  );
  const contact = bookingDraft.value;
  const { name, phone, email, notes } = contact;
  function setContactField<K extends keyof typeof contact>(key: K, value: (typeof contact)[K]) {
    bookingDraft.setValue((current) => ({ ...current, [key]: value }));
  }
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  // Saldo só após ação explícita + Turnstile dedicado (CashbackBalance,
  // abaixo do WhatsApp): consultar ao digitar enumerava saldo alheio.
  const [cashback, setCashback] = useState<CashbackBalanceInfo | null>(null);
  const [useCashback, setUseCashback] = useState(false);
  // Uma tentativa de agendamento mantém id e código entre retries: se a resposta
  // se perder (timeout/queda de rede), o INSERT repete a mesma PK e o conflito
  // prova que o agendamento já foi gravado, em vez de criar um duplicado.
  const bookingAttempt = useRef<{ id: string; accessCode: string } | null>(null);
  // A site key é pública. Pode vir do build (VITE_) ou, em ambientes onde o
  // .env não é editável (Lovable), de um secret lido via /api/site-config.
  const [remoteSiteKey, setRemoteSiteKey] = useState<string | undefined>();
  useEffect(() => {
    let active = true;
    fetch("/api/site-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { turnstileSiteKey?: string | null } | null) => {
        if (active && typeof data?.turnstileSiteKey === "string" && data.turnstileSiteKey) {
          setRemoteSiteKey(data.turnstileSiteKey);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const captchaSiteKey =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
    publicRuntimeEnv().TURNSTILE_SITE_KEY ||
    remoteSiteKey;
  // Em produção, booking sem CAPTCHA é recusado (fail-closed). Em dev, segue
  // opcional para não travar desenvolvimento local.
  const captchaRequired = import.meta.env.PROD;
  const captchaUnavailable = captchaRequired && !captchaSiteKey;
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  // Erro de pagamento/agendamento fica inline no formulário até fechar ou
  // tentar de novo — toast sozinho some em ~4s e o cliente perde a causa.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const showSubmitError = (e: Error, fallback: string) => {
    if (!isContactFieldError(e.message)) setSubmitError(friendlyPublicError(e, fallback));
  };

  const benefitServiceId = benefit?.serviceId ?? null;

  // Valor do AGENDAMENTO: serviços + produtos. O plano é cobrado à parte no
  // Stripe (assinatura), então não entra aqui para não contar a mesma receita
  // duas vezes no faturamento.
  const combinedPrice = useMemo(
    () =>
      selectedServices.reduce((a, s) => a + (s.id === benefitServiceId ? 0 : s.price_cents), 0) +
      selectedProducts.reduce((a, p) => a + p.price_cents, 0),
    [selectedServices, selectedProducts, benefitServiceId],
  );
  const combinedDuration = useMemo(
    () => selectedServices.reduce((a, s) => a + s.duration_minutes, 0),
    [selectedServices],
  );
  // Sinal via Pix (0 quando desligado ou quando o atendimento é coberto por benefício).
  const depositCents = useMemo(
    () => (benefit ? 0 : depositAmountCents(depositConfig, combinedPrice)),
    [benefit, depositConfig, combinedPrice],
  );
  // Pagamento antecipado do total (opcional, se o dono ativou).
  const [payChoice, setPayChoice] = useState<"local" | "full">("local");
  const prepayAvailable =
    !benefit && depositConfig.prepayEnabled && combinedPrice > 0 && depositConfig.type !== "full";
  const payFull = prepayAvailable && payChoice === "full";
  const cashbackUsedCents =
    payFull && useCashback
      ? Math.max(0, Math.min(cashback?.balanceCents ?? 0, Math.max(0, combinedPrice - 50)))
      : 0;
  const fullAmountCents = combinedPrice - cashbackUsedCents;

  // O token vai na MESMA requisição que cria o agendamento/checkout e o
  // servidor verifica lá (uso único). Não chamar endpoint de verificação
  // separado: ele consumiria o token sem amarrar nada ao insert.
  function requireCaptchaToken(): void {
    if (!captchaRequired) return;
    if (captchaUnavailable)
      throw new Error("Verificação de segurança indisponível. Contate o estabelecimento.");
    if (!captchaToken) throw new Error("Conclua a verificação de segurança antes de continuar.");
  }

  const create = useMutation({
    mutationFn: async () => {
      const errors = validateContactFields({ name, phone, email });
      const firstError = firstContactError(errors);
      if (firstError) {
        setFieldErrors(errors);
        throw new Error(firstError);
      }
      setFieldErrors({});
      const ends = new Date(when.getTime() + combinedDuration * 60 * 1000);

      // Caminho com assinatura: o servidor valida posse, tenant, período e limite,
      // e grava agendamento + consumo em uma única transação no banco.
      if (benefit) {
        if (selectedServices.length !== 1 || selectedServices[0].id !== benefit.serviceId)
          throw new Error("Selecione apenas o serviço escolhido para usar o benefício.");
        if (selectedProducts.length > 0 || selectedPlan)
          throw new Error(
            "Não é possível combinar benefício do plano com produtos ou nova assinatura.",
          );
        if (email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()))
          throw new Error("Informe um e-mail válido ou deixe em branco.");
        requireCaptchaToken();
        return await bookWithSubscription({
          slug: pro.slug,
          contact: benefitPhone,
          code: benefitCode,
          subscription_id: benefit.subscriptionId,
          service_id: benefit.serviceId,
          employee_id: employee?.id ?? null,
          starts_at: when.toISOString(),
          ends_at: ends.toISOString(),
          client_name: name.trim(),
          client_phone: phone,
          client_email: email.trim() || undefined,
          notes: notes.trim() || undefined,
          captchaToken: captchaToken ?? undefined,
        });
      }

      // Agendamento avulso: criação no servidor (Turnstile + pausa do SaaS
      // + tenant/preço/janela validados lá). Nada de insert direto anon.
      requireCaptchaToken();
      // Gera uma única vez por tentativa e reaproveita em retries: se a
      // resposta se perder, o servidor reconhece a própria linha pelo
      // id + telefone + código em vez de duplicar.
      const attempt = (bookingAttempt.current ??= {
        id: crypto.randomUUID(),
        // Código de confirmação: prova de posse para consultar/cancelar depois
        accessCode: String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(
          6,
          "0",
        ),
      });
      return await createPublicBooking({
        slug: pro.slug,
        service_ids: selectedServices.map((s) => s.id),
        product_ids: selectedProducts.map((p) => p.id),
        employee_id: employee?.id ?? null,
        starts_at: when.toISOString(),
        ends_at: ends.toISOString(),
        client_name: name.trim(),
        client_phone: phone,
        client_email: email.trim() || undefined,
        notes: notes.trim() || undefined,
        attempt_id: attempt.id,
        access_code: attempt.accessCode,
        captchaToken: captchaToken ?? undefined,
        use_cashback: useCashback && (cashback?.balanceCents ?? 0) > 0,
      });
    },
    onSuccess: ({ id, accessCode }) => {
      clearDraft(draftKey);
      onDone(id, accessCode, benefit?.planName ?? null);
    },
    onError: (e: Error) => {
      showSubmitError(e, "Não foi possível confirmar o agendamento. Tente de novo.");
    },
    onSettled: () => {
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    },
  });

  const checkout = useMutation({
    mutationFn: async () => {
      if (!selectedPlan) throw new Error("Selecione um plano.");
      const errors = validateContactFields({ name, phone, email });
      const firstError = firstContactError(errors);
      if (firstError) {
        setFieldErrors(errors);
        throw new Error(firstError);
      }
      setFieldErrors({});
      requireCaptchaToken();
      const result = await startPlanCheckout({
        plan_id: selectedPlan.id,
        name: name.trim(),
        phone,
        email: email.trim() || undefined,
        // Código informado na etapa de serviços (identificação do assinante):
        // evita duplicar cliente quando o WhatsApp já existe no estabelecimento.
        code: benefitCode || undefined,
        captchaToken: captchaToken ?? undefined,
      });
      window.location.href = result.url;
    },
    onError: (e: Error) => showSubmitError(e, "Não foi possível abrir o pagamento. Tente de novo."),
    onSettled: () => {
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    },
  });

  // Sinal via Pix: cria a sessão de pagamento no servidor e redireciona.
  const depositCheckout = useMutation({
    mutationFn: async () => {
      const errors = validateContactFields({ name, phone, email });
      const firstError = firstContactError(errors);
      if (firstError) {
        setFieldErrors(errors);
        throw new Error(firstError);
      }
      setFieldErrors({});
      requireCaptchaToken();
      const result = await startDepositCheckout({
        slug: pro.slug,
        service_ids: selectedServices.map((s) => s.id),
        product_ids: selectedProducts.map((p) => p.id),
        employee_id: employee?.id ?? null,
        starts_at: when.toISOString(),
        ends_at: new Date(when.getTime() + combinedDuration * 60 * 1000).toISOString(),
        client_name: name.trim(),
        client_phone: phone,
        client_email: email.trim() || undefined,
        notes: notes.trim() || undefined,
        captchaToken: captchaToken ?? undefined,
        pay_full: payFull,
        use_cashback: payFull && useCashback,
      });
      window.location.href = result.url;
    },
    onError: (e: Error) => showSubmitError(e, "Não foi possível abrir o pagamento. Tente de novo."),
    onSettled: () => {
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    },
  });

  return (
    <section className="space-y-6">
      <header className="animate-ui-slide-up">
        <p className="mb-2 inline-flex rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground">
          Último passo
        </p>
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          Confirmar agendamento
        </h2>
        <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <ShieldCheck className="h-4 w-4 ui-icon-color" /> Ambiente seguro · dados usados só para o
          agendamento
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
        {/* Resumo do pedido */}
        <div className="lg:sticky lg:top-24">
          <OrderSummary
            services={selectedServices}
            products={selectedProducts}
            plan={selectedPlan}
            benefitServiceId={benefitServiceId}
            benefitLabel={benefit ? displayName(benefit.planName) : null}
            employee={employee}
            when={when}
            businessName={pro.business_name}
            address={pro.address ?? null}
            timeZone={pro.timezone}
          />
        </div>

        {/* Seus dados */}
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitError(null);
            if (payFull || depositCents > 0) depositCheckout.mutate();
            else create.mutate();
          }}
          className="space-y-5"
        >
          <UICard className="rounded-[1.75rem] p-5 sm:p-6">
            <UICardHeader icon={User} title="Seus dados" />
            {bookingDraft.restored && (
              <p className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                <span>Rascunho dos seus dados foi recuperado.</span>
                <button
                  type="button"
                  onClick={bookingDraft.discard}
                  className="font-semibold underline hover:text-foreground"
                >
                  Descartar
                </button>
              </p>
            )}
            <div className="space-y-4">
              <UIInput
                label="Nome completo"
                icon={User}
                required
                value={name}
                error={fieldErrors.name}
                onChange={(e) => {
                  setContactField("name", e.target.value);
                  setFieldErrors((prev) => ({
                    ...prev,
                    name: e.target.value.trim()
                      ? validateContactFields({
                          name: e.target.value,
                          phone,
                          email,
                        }).name
                      : undefined,
                  }));
                }}
                autoComplete="name"
                placeholder="Seu nome completo"
              />
              <label className="block">
                <span className="block text-sm font-semibold text-foreground mb-2">WhatsApp</span>
                <span className="ui-field">
                  <MessageCircle className="ui-field-icon" />
                  <PhoneInput
                    value={phone}
                    onChange={(value) => {
                      setContactField("phone", value);
                      setFieldErrors((prev) => ({
                        ...prev,
                        phone: value.trim()
                          ? validateContactFields({ name, phone: value, email }).phone
                          : undefined,
                      }));
                    }}
                    className="ui-field-input pl-11"
                    aria-invalid={fieldErrors.phone ? true : undefined}
                  />
                </span>
                {fieldErrors.phone && (
                  <span role="alert" className="mt-1 block text-xs font-medium text-destructive">
                    {fieldErrors.phone}
                  </span>
                )}
              </label>
              <CashbackBalance
                slug={pro.slug}
                phone={phone}
                contextLabel="neste agendamento"
                onBalance={setCashback}
                useCashback={useCashback}
                onUseCashbackChange={setUseCashback}
              />
              <UIInput
                label="E-mail (opcional)"
                icon={Mail}
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                error={fieldErrors.email}
                onChange={(e) => {
                  setContactField("email", e.target.value);
                  setFieldErrors((prev) => ({
                    ...prev,
                    email: e.target.value.trim()
                      ? validateContactFields({
                          name,
                          phone,
                          email: e.target.value,
                        }).email
                      : undefined,
                  }));
                }}
                placeholder="seu@email.com"
              />
              <UITextarea
                label="Observação (opcional)"
                icon={Pencil}
                rows={3}
                value={notes}
                onChange={(e) => setContactField("notes", e.target.value)}
                placeholder="Alguma preferência ou observação?"
              />
            </div>

            <div className="mt-5">
              <UINotice icon={ShieldCheck} title="Importante">
                Você poderá cancelar ou reagendar até 24 horas antes do horário marcado.
              </UINotice>
            </div>
          </UICard>

          {captchaUnavailable && (
            <p role="alert" className="text-sm text-destructive text-center">
              Verificação de segurança não configurada. Não é possível concluir o agendamento.
            </p>
          )}
          {captchaSiteKey && (
            <div className="ui-card rounded-[1.75rem] p-4">
              <p className="text-xs font-semibold text-muted-foreground mb-3 text-center">
                Verificação de segurança
              </p>
              <Turnstile key={captchaKey} siteKey={captchaSiteKey} onToken={setCaptchaToken} />
            </div>
          )}

          {prepayAvailable && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">Como quer pagar?</legend>
              {[
                {
                  value: "local" as const,
                  label:
                    depositCents > 0
                      ? `Pagar sinal de ${formatBRL(depositCents)} agora e o restante no local`
                      : "Pagar no local",
                },
                {
                  value: "full" as const,
                  label: `Pagar o total agora: ${formatBRL(fullAmountCents)} (Pix ou cartão)`,
                },
              ].map((option) => (
                <label
                  key={option.value}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-border p-4 text-sm"
                >
                  <input
                    type="radio"
                    name="pay-choice"
                    checked={payChoice === option.value}
                    onChange={() => setPayChoice(option.value)}
                    className="h-5 w-5 shrink-0"
                  />
                  <span>{option.label}</span>
                </label>
              ))}
              {payFull && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  O horário só é confirmado depois do pagamento. Cancelamento com devolução até{" "}
                  {depositConfig.cancelHours}h antes do atendimento.
                </p>
              )}
            </fieldset>
          )}

          {depositCents > 0 && !payFull && (
            <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-sm">
              <p className="font-semibold">Sinal via Pix: {formatBRL(depositCents)}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {depositRuleLabel(depositConfig)}. O horário só é confirmado depois do pagamento do
                Pix. Cancelamento com devolução até {depositConfig.cancelHours}h antes do
                atendimento.
              </p>
            </div>
          )}

          {submitError && (
            <InlineError message={submitError} onDismiss={() => setSubmitError(null)} />
          )}

          <div className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 rounded-full border border-border bg-card p-1.5 shadow-lg">
            <UIButton
              type="submit"
              size="lg"
              fullWidth
              // Não desabilitar por campo/captcha: o clique precisa disparar a
              // validação e mostrar a mensagem de cada campo inválido.
              disabled={create.isPending || depositCheckout.isPending}
              icon={CalendarCheck2}
            >
              {depositCheckout.isPending
                ? "Abrindo pagamento..."
                : create.isPending
                  ? "Confirmando..."
                  : benefitServiceId
                    ? "Confirmar com benefício do plano"
                    : payFull
                      ? `Pagar ${formatBRL(fullAmountCents)} e confirmar`
                      : depositCents > 0
                        ? `Pagar sinal de ${formatBRL(depositCents)} e confirmar`
                        : "Confirmar agendamento"}
            </UIButton>
          </div>

          {selectedPlan && (
            <div className="ui-card rounded-[1.75rem] p-4 space-y-3">
              <p className="text-sm font-semibold inline-flex items-center gap-2">
                <CreditCard className="h-4 w-4 ui-icon-color" /> Assinatura do plano
              </p>
              <p className="text-xs text-muted-foreground">
                Quer assinar <strong>{displayName(selectedPlan.name)}</strong>? O pagamento é feito
                com segurança no Stripe; seus dados de cartão não ficam salvos aqui.
              </p>
              <UIButton
                type="button"
                size="lg"
                fullWidth
                variant="outline"
                disabled={checkout.isPending}
                icon={CreditCard}
                onClick={() => checkout.mutate()}
              >
                {checkout.isPending ? "Abrindo pagamento..." : "Assinar plano com Stripe"}
              </UIButton>
            </div>
          )}

          <p className="text-center text-xs text-muted-foreground inline-flex items-start gap-1.5 justify-center w-full">
            <Lock className="h-3.5 w-3.5 shrink-0 mt-px" />
            <span>
              Ao confirmar, você concorda com nossos{" "}
              <a href="/termos" target="_blank" rel="noreferrer" className="ui-link">
                Termos de Uso
              </a>{" "}
              e{" "}
              <a href="/privacidade" target="_blank" rel="noreferrer" className="ui-link">
                Política de Privacidade
              </a>
              .
            </span>
          </p>
        </form>
      </div>
    </section>
  );
}

function CheckoutAccessCode({ code, slug }: { code: string; slug: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="rounded-xl border border-border bg-background/70 p-4 text-left text-foreground">
      <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        <ShieldCheck className="h-4 w-4 ui-icon-color" /> Seu código de acesso
      </p>
      <p className="mt-2 text-3xl font-bold tabular-nums tracking-[0.35em] text-foreground">
        {code}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        Guarde este código. Ele e seu WhatsApp serão necessários para consultar benefícios e
        agendamentos.
      </p>
      <div className="mt-3 flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onClick={async () => {
            const ok = await copyText(code);
            if (ok) {
              setCopied(true);
              toast.success("Código copiado!");
            } else {
              toast.error("Não foi possível copiar. Anote o código manualmente.");
            }
          }}
          className="btn-pill-outline inline-flex items-center justify-center gap-2"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "Código copiado" : "Copiar código"}
        </button>
        <a
          href={`/meus-agendamentos?pro=${encodeURIComponent(slug)}`}
          className="btn-pill-outline inline-flex items-center justify-center"
        >
          Ver minha assinatura
        </a>
      </div>
    </div>
  );
}

function DoneStep({
  pro,
  selectedServices,
  selectedProducts,
  selectedPlan,
  employee,
  when,
  agendamentoId,
  accessCode,
  usedBenefitName,
  onReset,
}: {
  pro: { business_name: string; slug: string; timezone?: string | null };
  selectedServices: Service[];
  selectedProducts: Produto[];
  selectedPlan: Plano | null;
  employee: Employee | null;
  when: Date;
  agendamentoId: string;
  accessCode: string | null;
  usedBenefitName: string | null;
  onReset: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const combinedName = useMemo(
    () => selectedServices.map((s) => displayName(s.name)).join(" + "),
    [selectedServices],
  );
  // Só o agendamento: o plano é assinatura cobrada à parte no Stripe
  // e não pode inflar o valor mostrado como deste agendamento.
  const combinedPrice = useMemo(
    () =>
      selectedServices.reduce((a, s) => a + (usedBenefitName ? 0 : s.price_cents), 0) +
      selectedProducts.reduce((a, p) => a + p.price_cents, 0),
    [selectedServices, selectedProducts, usedBenefitName],
  );
  const extras = [
    ...selectedProducts.map((p) => `Produto: ${displayName(p.name)}`),
    ...(selectedPlan
      ? [
          `Plano mensal: ${displayName(selectedPlan.name)} (${formatBRL(selectedPlan.price_cents)}/mês, cobrado à parte)`,
        ]
      : []),
    ...(usedBenefitName ? [`Benefício usado: ${usedBenefitName}`] : []),
  ];
  return (
    <section className="text-center py-8 animate-fade-in-up">
      <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-primary text-primary-foreground animate-check-in">
        <Check className="h-10 w-10" strokeWidth={3} />
      </div>
      <h2 className="mt-6 text-3xl font-bold tracking-tight text-foreground">
        Agendado com sucesso!
      </h2>
      <p className="mt-2 text-muted-foreground">{pro.business_name} está te esperando.</p>
      <div className="ui-card mx-auto mt-6 max-w-sm space-y-2 rounded-[1.75rem] p-5 text-left">
        <p className="font-semibold">{combinedName}</p>
        {extras.length > 0 && <p className="text-sm text-muted-foreground">{extras.join(" · ")}</p>}
        <p className="text-sm text-muted-foreground">{formatBRL(combinedPrice)}</p>
        <p className="text-sm text-muted-foreground">
          <span className="inline-block first-letter:uppercase">
            {formatLongDate(when, pro.timezone)}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">às {formatTime(when, pro.timezone)}</p>
        {employee && <p className="text-sm text-muted-foreground">com {employee.name}</p>}
      </div>
      <PushOptIn slug={pro.slug} agendamentoId={agendamentoId} accessCode={accessCode} />
      {accessCode && (
        <div className="ui-card mx-auto mt-4 max-w-sm rounded-[1.75rem] p-5 text-center">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            <ShieldCheck className="h-4 w-4 ui-icon-color" /> Código de confirmação
          </p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-[0.35em] text-foreground">
            {accessCode}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Toque em copiar ou tire um print. Ele é necessário para consultar seu agendamento em
            "Meus agendamentos".
          </p>
          <button
            type="button"
            onClick={async () => {
              const ok = await copyText(accessCode);
              if (ok) {
                setCopied(true);
                toast.success("Código copiado!");
              } else {
                toast.error("Não foi possível copiar. Anote o código manualmente.");
              }
            }}
            className="btn-pill-outline mt-3 w-full inline-flex items-center justify-center gap-2"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Código copiado" : "Copiar código"}
          </button>
        </div>
      )}
      <div className="ui-card mx-auto mt-4 max-w-sm rounded-[1.75rem] p-5 text-left">
        <p className="font-bold text-foreground">Próximos passos</p>
        <ol className="mt-3 space-y-2.5 text-sm text-muted-foreground">
          <li className="flex gap-2.5">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              1
            </span>
            Chegue alguns minutos antes do horário marcado.
          </li>
          <li className="flex gap-2.5">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              2
            </span>
            Guarde o código de confirmação para consultar ou cancelar.
          </li>
          <li className="flex gap-2.5">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              3
            </span>
            Precisou remarcar? Use "Meus agendamentos" com seu WhatsApp e o código.
          </li>
        </ol>
        <button
          type="button"
          onClick={async () => {
            const text = `Agendei ${combinedName} na ${pro.business_name} — ${formatLongDate(when, pro.timezone)} às ${formatTime(when, pro.timezone)}.${accessCode ? ` Código: ${accessCode}.` : ""}`;
            if (navigator.share) {
              try {
                await navigator.share({ title: "Meu agendamento", text });
              } catch {
                /* cliente cancelou o compartilhamento */
              }
            } else if (await copyText(text)) {
              toast.success("Resumo copiado!");
            } else {
              toast.error("Não foi possível compartilhar. Tire um print desta tela.");
            }
          }}
          className="btn-pill-outline mt-4 inline-flex min-h-[52px] w-full items-center justify-center gap-2"
        >
          <Share2 className="h-4 w-4" /> Compartilhar resumo
        </button>
      </div>
      <div className="mx-auto mt-6 flex max-w-sm flex-col justify-center gap-2 sm:max-w-none sm:flex-row">
        <button
          onClick={onReset}
          className="btn-gradient inline-flex min-h-[52px] items-center justify-center rounded-full"
        >
          Fazer outro agendamento
        </button>
        <a
          href={`/meus-agendamentos?pro=${encodeURIComponent(pro.slug)}`}
          className="btn-pill-outline inline-flex items-center justify-center"
        >
          Ver meus agendamentos
        </a>
      </div>
    </section>
  );
}

const cls =
  "w-full min-h-[48px] px-3 py-2 rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-ring mt-1";
function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

/** Resumo fixo do pedido durante o fluxo (serviços, produtos, plano, horário, profissional e total). */
function OrderSummary({
  services,
  products,
  plan,
  benefitServiceId,
  benefitLabel,
  employee,
  when,
  businessName,
  address,
  timeZone,
}: {
  services: Service[];
  products?: Produto[];
  plan?: Plano | null;
  benefitServiceId?: string | null;
  benefitLabel?: string | null;
  employee: Employee | null;
  when?: Date | null;
  businessName?: string | null;
  address?: string | null;
  timeZone?: string | null;
}) {
  // Total do AGENDAMENTO (serviços + produtos), igual ao sinal/total
  // antecipado: o plano é assinatura cobrada à parte no Stripe. Somar
  // os dois fazia um plano promo de R$ 5 virar resumo de R$ 15 junto
  // de um serviço de R$ 10, sem o cliente dever R$ 15 neste pedido.
  const totalPrice =
    services.reduce((a, s) => a + (s.id === benefitServiceId ? 0 : s.price_cents), 0) +
    (products ?? []).reduce((a, p) => a + p.price_cents, 0);
  const totalDuration = services.reduce((a, s) => a + s.duration_minutes, 0);
  const catalogItems = (products ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    meta: "Produto",
    price: p.price_cents,
    image: p.image_url,
  }));
  if (plan) {
    catalogItems.push({
      id: plan.id,
      name: plan.name,
      meta: "Plano mensal",
      price: plan.price_cents,
      image: plan.image_url,
    });
  }
  return (
    <div className="ui-card overflow-hidden rounded-[1.75rem] lg:sticky lg:top-24">
      <div className="p-5 sm:p-6">
        <UICardHeader icon={ShoppingBag} title="Resumo do pedido" />
        <ul className="space-y-3">
          {services.map((s) => (
            <li key={s.id} className="flex items-center gap-3">
              <SafeImage
                src={s.image_url}
                alt={displayName(s.name)}
                optimizedWidth={128}
                imgClassName="h-10 w-10 rounded-xl object-cover shrink-0 border border-border"
                placeholderClassName="ui-icon-bubble h-10 w-10 grid place-items-center rounded-xl shrink-0"
                icon={Tag}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground truncate">
                  {displayName(s.name)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {s.duration_minutes} min
                  {s.id === benefitServiceId && benefitLabel && (
                    <> · incluído no plano {benefitLabel}</>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">
                {formatBRL(s.id === benefitServiceId ? 0 : s.price_cents)}
              </span>
            </li>
          ))}
          {catalogItems.map((item) => (
            <li key={item.id} className="flex items-center gap-3">
              <SafeImage
                src={item.image}
                alt={displayName(item.name)}
                optimizedWidth={128}
                imgClassName="h-10 w-10 rounded-xl object-cover shrink-0 border border-border"
                placeholderClassName="ui-icon-bubble h-10 w-10 grid place-items-center rounded-xl shrink-0"
                icon={plan && plan.id === item.id ? Sparkles : ShoppingBag}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground truncate">
                  {displayName(item.name)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {item.meta}
                  {plan && plan.id === item.id && (
                    <span className="font-semibold text-foreground">
                      {" "}
                      · cobrado à parte, fora do total
                    </span>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">
                {formatBRL(item.price)}
                {plan && plan.id === item.id && (
                  <span className="text-xs font-semibold text-muted-foreground">/mês</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-4 pt-3 border-t border-border space-y-2">
          {when && (
            <UISummaryRow icon={CalendarIcon}>
              <span className="inline-block first-letter:uppercase">
                {formatLongDate(when, timeZone)}
              </span>
            </UISummaryRow>
          )}
          {when && <UISummaryRow icon={Clock}>{formatTime(when, timeZone)}</UISummaryRow>}
          {employee && <UISummaryRow icon={User}>com {employee.name}</UISummaryRow>}
          {businessName && (
            <UISummaryRow icon={MapPin} sub={address ? "Ver localização" : undefined}>
              {businessName}
            </UISummaryRow>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-border space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>Duração total</span>
            <span className="font-semibold text-foreground">{totalDuration} min</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-muted-foreground">
              Total do agendamento
            </span>
            <span className="text-2xl font-bold tabular-nums tracking-tight text-foreground">
              {formatBRL(totalPrice)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Progresso do fluxo em pill: passo X de Y + barra sólida (mobile e desktop). */
function BookingStepper({ step, hasEmployees }: { step: Step; hasEmployees: boolean }) {
  const labels = hasEmployees
    ? ["Serviços", "Profissional", "Data e horário", "Seus dados"]
    : ["Serviços", "Data e horário", "Seus dados"];
  const activeIndex = useMemo(() => {
    switch (step) {
      case "service":
        return 0;
      case "employee":
        return 1;
      case "when":
        return hasEmployees ? 2 : 1;
      case "form":
        return hasEmployees ? 3 : 2;
      default:
        return labels.length - 1;
    }
  }, [step, hasEmployees, labels.length]);
  const allDone = step === "done";
  const current = Math.min(activeIndex + 1, labels.length);

  return (
    <nav
      aria-label="Progresso do agendamento"
      className="ui-card mb-5 w-full rounded-full px-4 py-3 sm:px-5"
    >
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-full bg-primary px-3 py-1 text-xs font-bold tabular-nums text-primary-foreground">
          Passo {current} de {labels.length}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">
          {allDone ? "Concluído" : labels[current - 1]}
        </span>
        <span className="flex shrink-0 items-center gap-1.5" aria-hidden>
          {labels.map((label, i) => (
            <span
              key={label}
              className={`h-2.5 w-2.5 rounded-full ${
                allDone || i <= activeIndex ? "bg-primary" : "bg-muted-foreground/40"
              }`}
            />
          ))}
        </span>
      </div>
      <div
        className="mt-2.5 flex gap-1.5"
        role="progressbar"
        aria-label="Progresso do agendamento"
        aria-valuenow={current}
        aria-valuemin={1}
        aria-valuemax={labels.length}
        aria-valuetext={`Passo ${current} de ${labels.length}: ${allDone ? "Concluído" : labels[current - 1]}`}
      >
        {labels.map((label, i) => (
          <span
            key={label}
            aria-hidden
            className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
              allDone || i <= activeIndex ? "bg-primary" : "bg-muted-foreground/40"
            }`}
          />
        ))}
      </div>
    </nav>
  );
}
