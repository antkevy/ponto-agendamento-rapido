# Faturamento e comissão por funcionário

A aba **Faturamento** fica em `/app/faturamento` (menu lateral do painel, ícone de carteira).

## O que a tela mostra

- Períodos **semanal**, **mensal**, **anual** e **Período** (personalizado). Nas setas ao lado do
  filtro é possível avançar/retroceder o período.
- No filtro personalizado, um **mini calendário** de intervalo: toque numa data de início e em
  outra de fim. Atalhos: **Hoje**, **7 dias**, **30 dias**, **Este mês**, **Mês passado** e **Limpar**.
  Datas futuras ficam desabilitadas.
- Gráfico de evolução diária (até 62 dias) ou mensal (acima disso), com média, melhor e pior dia,
  valor ao passar o mouse e ao clicar para fixar.
- Indicadores: entradas, comissões, resultado, quantidade de atendimentos e ticket médio.
- Demonstrativo por profissional com receita, **percentual de comissão configurável** e valor devido.
- Receita por serviço e explicação dos cálculos.

Todas as datas usam o fuso horário configurado no perfil do estabelecimento. Cancelamentos não
entram nos cálculos. Atendimentos sem funcionário responsável contam no bruto, mas não geram
comissão.

## Mobile

- Filtros em faixa rolável, com toque mínimo de 44px.
- Mini calendário em uma coluna, sem popup: ocupa a largura da tela e usa dias de 44px.
- O grid é o **mesmo usado no agendamento público** (`/p/:slug`), sem biblioteca de calendário.
- O mini calendário é carregado **sob demanda** (`React.lazy`), então a rota abre leve no celular.
- No lugar da tabela, cada profissional vira um cartão com comissão editável e valor a pagar.
- Gráfico com rolagem horizontal suave (`touch-pan-x`).

## Configuração necessária (UMA vez)

A comissão é gravada numa coluna nova de `public.funcionarios`. No **Supabase → SQL Editor →
New query → Run**, rode o conteúdo de:

```text
supabase/migrations/20261126000000_employee_commission.sql
```

O arquivo é idempotente: pode ser rodado mais de uma vez sem erro. Ele apenas adiciona
`commission_percent NUMERIC(5,2)` com valor padrão `0` e uma restrição de `0` a `100`.

Sem essa migração a tela continua funcionando, mas exibe o aviso “Migração de comissão pendente” e
os percentuais ficam como `0`.

## Quem pode editar

Somente usuários com papel **admin** ou **editor** (`user_security.role`) conseguem alterar o
percentual. A política de escrita e o trigger de RBAC já existentes em `funcionarios` continuam
valendo no banco; o painel esconde o lápis para os demais.

Para alterar: toque no percentual (na tabela no desktop ou no cartão no celular), informe um número
de `0` a `100` (aceita vírgula, ex.: `12,5`) e confirme com Enter ou com o botão de ✓.

## Arquivos relacionados

- `src/routes/app.faturamento.tsx` — página e cálculos.
- `src/components/faturamento/period-calendar.tsx` — mini calendário (carregado sob demanda).
- `src/lib/faturamento-dates.ts` — helpers de data compartilhados.
- `src/components/app-shell.tsx` — link no menu.
- `src/integrations/supabase/types.ts` — tipo da nova coluna.
- `supabase/migrations/20261126000000_employee_commission.sql` — migração.

## Separação contábil: avulso vs. assinatura (migration Stripe Billing)

Após aplicar `supabase/migrations/20261126020000_stripe_billing_bootstrap.sql`, cada
atendimento guarda:

- `agendamentos.billing_source`: `'single'` (serviço avulso) ou `'subscription'`
  (atendimento incluído/consumido de um plano, `customer_subscription_id` preenchido);
- `agendamentos.service_snapshot_price_cents`: **valor cobrado ao cliente** no atendimento
  (`0` quando coberto por plano). Nada é sobrescrito em registros históricos;
- `agendamentos.service_list_price_cents`: **preço de tabela** do serviço no momento
  (valor comercial original preservado);
- `agendamentos.covered_amount_cents`: valor do serviço coberto pelo plano (informativo).

### Regras de cálculo (não duplica receita, não gera comissão indevida)

1. **Faturamento avulso** (`single`, não cancelado): soma `service_snapshot_price_cents`.
2. **Atendimento por assinatura** (`subscription`, não cancelado): `service_snapshot_price_cents = 0`
   ⇒ **não** soma receita avulsa e **não** gera comissão da equipe. O valor coberto
   (`covered_amount_cents`) aparece apenas como indicador separado ("coberto por plano"),
   nunca somado ao bruto nem à base de comissão.
3. **Serviço avulso incluído/grátis**: `single` com `service_snapshot_price_cents = 0` conta como
   atendimento, sem receita e sem comissão (igual ao comportamento anterior).
4. **Cancelamentos** (`status = 'cancelled'`): fora dos cálculos.
5. **Receita recorrente da assinatura** é medida separadamente no ledger
   `public.payment_transactions` (`kind = 'subscription'`, `status = 'confirmed'`,
   `amount_cents`; `application_fee_amount` é a comissão fixa da plataforma por fatura, não é
   receita do estabelecimento). **Pagamento recebido** ≠ receita recorrente mensal.
6. **Preço contratado**: o snapshot `subscription_periods.allowances` e
   `customer_subscriptions.contracted_allowances` guardam os serviços/quantidades contratados;
   alterar o plano depois não reescreve ciclos já abertos nem registros antigos.

### Views de relatório (não alteram histórico)

- `public.booking_revenue_split` (`security_invoker`, RLS): por atendimento, `revenue_category` =
  `single_paid` | `single_included_free` | `subscription_covered` | `cancelled`, com
  `charged_amount_cents`, `commercial_price_cents`, `covered_amount_cents`.
- `public.payment_revenue_split` (`security_invoker`, RLS): `revenue_class` = `recurring`
  (`kind='subscription'`) | `single`, com `status`, `amount_cents`, `application_fee_amount`.

Exemplo:

```sql
-- Faturamento avulso vs. cobertura por plano no mês
SELECT revenue_category, count(*), sum(charged_amount_cents), sum(covered_amount_cents)
FROM public.booking_revenue_split
WHERE professional_id = '<id>'
  AND starts_at >= date_trunc('month', now())
GROUP BY 1;

-- Receita recorrente confirmada vs. pagamentos avulsos recebidos
SELECT revenue_class, sum(amount_cents) FILTER (WHERE status = 'confirmed')
FROM public.payment_revenue_split
WHERE professional_id = '<id>'
GROUP BY 1;
```

Na tela **Faturamento**, "Entradas" = avulso; a contagem "por plano (não somam)" e o indicador
informativo de valor coberto por plano não entram no bruto nem na comissão. A comissão inicial da
plataforma sobre assinaturas é zero; a estrutura `saas_application_fee_amount` permite comissão
fixa futura sem alterar cálculos.
