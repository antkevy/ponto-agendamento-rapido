# Segurança — operação e rotação de secrets

Resumo prático para operar o Agendaí em produção. Nunca cole valores de
secret em chat, git, issues ou variáveis `VITE_*` (tudo que é `VITE_` vai
para o bundle do browser).

## Variáveis de ambiente (Worker/Lovable secrets)

| Variável                              | Para quê                                                       | Sem ela                                           |
| ------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| `APP_ENABLE_CSP`                      | `1` força CSP; `0` desliga; ausente/`report` = Report-Only     | CSP só reporta violações                          |
| `APP_DATA_ENCRYPTION_KEY`             | AES-256-GCM (32 bytes em base64) para PII em logs de auditoria | PII vira `[redacted]`; hash cai para SHA-256 puro |
| `LOGTAIL_SOURCE_TOKEN`                | Envio de logs de auditoria ao Better Stack/Logtail             | Auditoria vira no-op silencioso                   |
| `SUPABASE_SERVICE_ROLE_KEY`           | Acesso admin ao Supabase, só em módulos `.server.ts`           | Rotas server de billing/team falham               |
| `STRIPE_SECRET_KEY` + signing secrets | Stripe Connect e webhooks (test/live separados)                | Pagamentos/webhooks falham                        |
| `TURNSTILE_SECRET_KEY`                | Verificação anti-bot server-side                               | Verificação falha fechada                         |

Confira presença nos painéis do Lovable/Supabase. `/api/diagnostics` foi fechado ao público (404) na auditoria de 2026-12-27: mesmo só com booleanos, mapeava quais secrets existem no Worker.

## CSP

Padrão: Report-Only. Depois de alguns dias sem violações legítimas no
console/relatórios, defina `APP_ENABLE_CSP=1` para forçar. Se algo quebrar
em produção, `APP_ENABLE_CSP=0` é o kill-switch imediato. Ao adicionar
serviço externo novo (script, iframe, imagem, websocket), ajuste as
diretivas em `src/server.ts` (`withSecurityHeaders`) antes de forçar.

## Rotação de secrets

Ordem geral: gere o novo → atualize no Lovable/Cloudflare → publique →
valide → revogue o antigo. Nunca revogue antes de validar o novo, exceto
em vazamento confirmado (revogue primeiro, rotacione depois e revise logs).

- **Stripe webhook signing secret**: crie/atualize o endpoint no Dashboard
  (sandbox e live são separados), copie o novo secret direto para o
  Lovable sem passar pelo chat, publique, reenvie um evento e confirme
  HTTP 200 antes de apagar o endpoint antigo.
- **`STRIPE_SECRET_KEY`**: gere nova chave restrita no Dashboard, atualize,
  publique, valide um checkout de teste, revogue a antiga.
- **`SUPABASE_SERVICE_ROLE_KEY`**: rotacione em Supabase → Settings → API,
  atualize no Lovable, publique e valide uma rota
  server. Atenção: rotacionar invalida a antiga na hora.
- **`TURNSTILE_SECRET_KEY`**: gere novo par no Cloudflare Turnstile,
  atualize site key e secret juntos, publique e teste o agendamento público.
- **`APP_DATA_ENCRYPTION_KEY`**: trocar a chave torna ilegível PII cifrada
  com a antiga nos logs; só rotacione aceitando essa perda ou mantendo a
  antiga arquivada fora do repo para leitura histórica.
- **`LOGTAIL_SOURCE_TOKEN`**: gere novo token na fonte do Better Stack,
  atualize, publique e confirme chegada de logs.

## Login e abuso

O login vai do browser direto ao Supabase Auth. Lockout por conta não é
implementado de propósito (permitiria travar a conta da vítima). Proteção
vem de: limites do Supabase Auth (Authentication → Rate Limits), checagem
de senha vazada já existente e, recomendado, CAPTCHA Turnstile no Auth
(Authentication → Settings → Bot and Abuse Protection) — ative no painel
somente depois que o frontend enviar `captchaToken`, senão todo login quebra.

## Service role

`SUPABASE_SERVICE_ROLE_KEY` só pode ser lida em módulos `.server.ts`.
Nunca importe `client.server.ts` de rota/componente cliente; há guarda em
runtime que lança erro se instanciado no browser.

## Cloudflare (painel, fora do repo)

WAF, Bot Fight Mode e SSL/TLS Full (Strict) são configuração do painel
Cloudflare/Lovable e não vivem no repositório. Revise periodicamente:
SSL Full (Strict), Bot Fight Mode ligado com cuidado para não barrar
webhooks da Stripe (crie exceção para `/api/public/stripe/*` se necessário)
e regras de rate limit para `/api/*`.

## Auditoria alto/seguro 2026-12-27

Correções no código/Worker: onboarding de horários (crash + substituição),
cashback com saldo exato via RPC e teto no servidor, captcha + rate limit
no portal/checkout de plano, AAL2 nas ações financeiras do Worker,
`/api/diagnostics` fechado, sinal só futuro com teto, total do checkout
com cashback abatido, WhatsApp DDD 55 e updates de dinheiro/config com
RETURNING.

**Pendente de aplicação manual no Supabase:**
`supabase/migrations/20261228000000_rbac_tenant_cashback_atomico.sql`
(RBAC por tenant em `team_members.role` + débito/reserva de cashback
atômicos com lock). O app funciona sem ela; com ela, o vazamento de
role entre tenants e a corrida de débito fecham no banco. Aplicar o
arquivo inteiro de uma vez no SQL Editor e rodar as conferências do
rodapé da migração.

## Auditoria médio/baixo 2026-12-27 (frente restante)

- **Webhook claim concorrente**: reprocessamento com CAS no estado exato
  (status+created_at+attempts) — antes dois concorrentes que liam
  `failed` reivindicavam o mesmo evento; `finishEvent` com fencing por
  attempts; entrega "busy" responde 409 (Stripe reentrega) em vez de 200,
  para evento não se perder se quem reivindicou morrer no meio.
- **Push anti-SSRF**: endpoint de subscription só nos push services reais
  (FCM, Mozilla autopush, Apple, WNS), sem credencial/porta/fragmento;
  envio confere de novo e apaga linha antiga fora da allowlist.
- **Rate-limit distribuído sem infra nova**: bucket atômico no Postgres
  (RPC `rate_limit_hit`, chave = SHA-256 de escopo+IP) para as rotas de
  criação/convite; sem a migração, fallback local por isolate com
  circuit-breaker. Limiter global segue local (latência).
- **CSP enforcing por padrão**: diretivas conferidas contra o que o app
  carrega (fontes self-hosted, Storage, tiles OSM/ArcGIS, Turnstile,
  Stripe frame). `APP_ENABLE_CSP=report` volta a Report-Only; `=0` é o
  kill-switch. Se algo externo novo entrar, ajuste `src/server.ts` antes.
- **MFA tabelas novas**: restrictive `session_is_compliant()` em
  `push_subscriptions` (select+delete) e `cashback_movimentos`, que
  ficaram fora da varredura de 2026-12-22.
- **Convite de equipe com consentimento**: convidar não cria conta, senha
  nem acesso; gera link de uso único (7 dias, só hash no banco) e o
  vínculo nasce no aceite autenticado com o mesmo e-mail
  (`/convite-equipe`). Sem a migração, convite responde 503.
- **Robots**: `Disallow: /app, /admin, /api/` + `X-Robots-Tag: noindex`
  nessas respostas.
- **`.env.example`**: placeholders de push (`VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT`, `PUSH_CRON_SECRET`) sem valores reais.

**Pendente de aplicação manual no Supabase:**
`supabase/migrations/20261228020000_seguranca_medio_baixo.sql`
(rate-limit distribuído + `team_invites` + MFA tabelas novas). Aplicar o
arquivo inteiro de uma vez no SQL Editor, de preferência antes de
publicar: sem ela o rate-limit fica só local e o convite de equipe
responde 503 (nenhum acesso é concedido sem consentimento).
