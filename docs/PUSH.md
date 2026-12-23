# Web Push — confirmação e lembrete 1h antes

Recurso do plano **Profissional**. O período grátis libera como demonstração
(em qualquer plano); ao fim do trial, só o Profissional mantém. Essencial pago
não oferece nem envia. O dono liga/desliga em Configurações > Mensagens
(`profissionais.push_reminders_enabled`, padrão ligado).

## Como funciona

1. Cliente agenda na página pública e, na tela de sucesso, vê
   "Receber confirmação e lembrete 1h antes" (só se o gate liberar).
2. No clique em **Ativar notificações**: permissão do navegador, registro de
   `/sw.js`, `pushManager.subscribe` com a chave pública VAPID
   (`src/lib/push.ts`) e `POST /api/push/subscribe` (amarra ao agendamento
   conferindo o código de confirmação). Confirmação imediata via push.
3. Lembrete: agendamentos confirmados começando em 50–70 min recebem 1 push
   (claim atômico em `reminder_sent_at`; subscription 404/410 é apagada).
4. iOS: push só com a página instalada na tela inicial (iOS 16.4+); a UI
   explica isso em vez de mostrar botão que falha.

## Secrets do Worker (Lovable)

- `VAPID_PRIVATE_KEY` — privada do par cuja pública está em `src/lib/push.ts`.
  Sem ela, push fica desligado (oferta some; nada quebra).
- `PUSH_CRON_SECRET` — protege o endpoint de lembretes.
- `VAPID_SUBJECT` (opcional) — `mailto:` ou URL de contato; padrão
  `APP_SITE_URL`/site publicado.

## Cron do lembrete (pontualidade)

O Worker não tem cron garantido. Há disparo oportunista best-effort
(throttle de 10 min por isolate) em visitas à página pública, mas o caminho
pontual é um cron externo (cron-job.org, Supabase pg_cron + pg_net etc.)
chamando a cada 10 minutos:

```
POST /api/push/reminders/run
Header: x-push-cron-secret: <PUSH_CRON_SECRET>
```

Resposta: `{ ok, checked, sent, cleaned, skipped }`.

## Banco

Migração idempotente `supabase/migrations/20261223160000_push_reminders.sql`:
coluna `push_reminders_enabled`, tabela `push_subscriptions` (endpoint único,
RLS fechada — service_role escreve; dono lê/apaga as suas). O código tolera o
schema ausente sem quebrar agendamento.

## Envio

Protocolo Web Push (RFC 8291 `aes128gcm` + RFC 8292 VAPID) com WebCrypto
nativo do Worker — sem dependência nova (`src/lib/push.ts` cifra,
`src/lib/push.server.ts` envia). Round-trip de cifragem coberto em
`tests/unit/push.test.ts`.
