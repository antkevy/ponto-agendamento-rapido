/**
 * Decisão pura do GET público /api/saas/public-status (sem rede).
 *
 * Correção C-07 (auditoria 2026-12-22): a rota pública NÃO escreve no
 * banco. Antes ela chamava ensurePlans/ensureTrial, então quem soubesse
 * o slug (público, está no sitemap) iniciava o relógio dos 14 dias de
 * trial de um estabelecimento que ainda não tinha assinatura.
 *
 * Desenho escolhido para "estabelecimento existe, sem assinatura":
 * paused=true (fail-closed), coerente com o entitlement
 * (saasAccess(null) => sem_assinatura, página inativa), com a função SQL
 * saas_access_allowed (sem linha => false) e com o booking público
 * (assertSaasPublicPageActive bloqueia sem assinatura). Mostrar a
 * página aberta aqui só faria o cliente preencher tudo e tomar 403 no
 * envio.
 *
 * Estabelecimento novo legítimo não nasce pausado por causa disto: o
 * trial nasce no cadastro (trigger saas_create_trial em profissionais,
 * migração 20261222010000) e, como rede de segurança, no primeiro
 * acesso autenticado do dono (/api/saas/status e demais rotas logadas
 * chamam ensureTrial). Sem assinatura só fica quem é anterior ao
 * trigger e nunca abriu o painel, ou se o trigger falhou (ex.: plano
 * Essencial ausente) — nesses casos o dono abre o painel uma vez, o
 * trial é criado e a página volta. Nenhum visitante consegue mais
 * disparar esse relógio.
 *
 * Slug inexistente continua paused=false: não confirmar existência de
 * estabelecimento para quem está enumerando slugs (comportamento
 * anterior, mantido).
 *
 * Falha de leitura da assinatura também é paused=false: esta rota é só
 * uma dica de UI; a trava de verdade (booking no servidor + trigger no
 * banco) é fail-closed, então uma falha transitória aqui não libera
 * agendamento nenhum — só evita pausar a página de todo mundo por um
 * erro passageiro de leitura.
 */

// Extensão .ts explícita: este módulo puro é importado direto pelo
// node --test (tests/unit), que não resolve import sem extensão.
import { saasAccess, type SaasSubscriptionLike } from "./saas-entitlement.ts";

export type PublicStatusDecision = {
  paused: boolean;
  reason:
    | "slug_not_found"
    | "read_failed"
    | "no_subscription"
    | "subscription_active"
    | "subscription_paused";
};

export function decidePublicPagePaused(input: {
  proFound: boolean;
  subscription: SaasSubscriptionLike;
  readFailed?: boolean;
}): PublicStatusDecision {
  if (!input.proFound) return { paused: false, reason: "slug_not_found" };
  if (input.readFailed) return { paused: false, reason: "read_failed" };
  if (!input.subscription) return { paused: true, reason: "no_subscription" };
  const paused = !saasAccess(input.subscription).publicPageActive;
  return { paused, reason: paused ? "subscription_paused" : "subscription_active" };
}
