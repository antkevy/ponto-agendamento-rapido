# Assinaturas do Agendaí — entrega e ativação pendente

## Implementado nesta etapa

- **Planos:** periodicidade mensal/anual, ativação/desativação, seleção de serviços e quantidades por ciclo no formulário existente. O plano e os benefícios são enviados à nova função SQL transacional `save_customer_plan`, com validação de proprietário, função de acesso, serviços do mesmo estabelecimento, quantidade inteira e preço positivo.
- **Assinantes:** nova página `/app/assinantes`, com busca, filtros de status, paginação de 20 registros, totais calculados no banco, próximas renovações, serviços utilizados/restantes e últimos pagamentos. Totais excluem a cobrança SaaS do Agendaí.
- **Cliente:** a seção existente em `/meus-agendamentos` agora mostra ciclos, benefícios e últimos pagamentos, além do botão do portal Stripe; contato e código são verificados juntos pelo SQL existente.
- **Snapshots:** a edição dos planos não escreve nos benefícios contratados nem nos períodos já criados. Uma alteração de preço/periodicidade invalida o Price de vendas futuras, exigindo a publicação pelo fluxo existente.
- **Compatibilidade:** o app compila sem editar os tipos gerados e informa configuração pendente quando tabelas/funções ainda não foram instaladas.
- **Webhooks:** novos endereços `/api/public/stripe/webhook` e `/api/public/stripe/platform-webhook`, utilizando os mesmos verificadores, contas e controles de idempotência existentes. Os endereços antigos continuam disponíveis.

## Reaproveitado, não reconstruído

- Stripe Connect Accounts v2 e onboarding hospedado.
- Direct Charges por `stripeAccount`, Product/Price, Checkout e Customer Portal.
- Taxa fixa `application_fee_amount` em `invoice.created`; não foram adicionados `transfer_data`, `on_behalf_of` ou taxas percentuais.
- Sincronização de pagamentos/renovações/status e verificação da conta de origem nos handlers Stripe existentes.
- `get_subscription_benefits` e `book_with_subscription`, com validação de saldo, horários/bloqueios/funcionário e transação de agendamento + consumo.
- Separação entre assinaturas dos clientes finais e a cobrança SaaS do Agendaí.

## Verificado

- Consulta somente leitura ao banco conectado: apenas `planos` existe dentre as tabelas de assinaturas consultadas; suas colunas Stripe/periodicidade não existem. As funções de assinatura consultadas também não existem.
- A lista de secrets não contém `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` ou `STRIPE_PLATFORM_WEBHOOK_SECRET`. A conexão informa que a chave privilegiada do banco não está vinculada.
- **10 testes locais** passaram em PostgreSQL isolado (PGlite): gravação de benefícios, rejeição de serviços de outro estabelecimento, rejeição de quantidade fracionária, imutabilidade do saldo contratado após editar plano, consulta por contato + código, separação SaaS e bloqueio de painel de outro proprietário.
- Teste visual com dados fictícios isolados em 1337×767 e 390×844: criação de plano de R$149,90 com 3 consultas, salvamento, reabertura com quantidade 3, assinantes e pagamentos visíveis, sem erros de execução ou rolagem horizontal.
- A página inicial pública carregou normalmente. A compilação automática terminou sem erros.

**Limites da verificação:** os testes de tela usam respostas simuladas, e os testes SQL usam um esquema mínimo local; não provam que o bootstrap completo funciona com todos os triggers do banco remoto. Não foi possível obter uma sessão real do profissional para testar as páginas autenticadas. Não houve transações Stripe reais nem criação de agendamentos remotos.

## Arquivos SQL e ordem futura (nenhum foi executado remotamente)

1. Fazer backup e revisar o diagnóstico somente leitura já existente em `docs/stripe-pre-migration-diagnostics.sql`.
2. Revisar o bootstrap existente `supabase/migrations/20261126020000_stripe_billing_bootstrap.sql`. **Não executar todas as migrações antigas indiscriminadamente.** Conferir conflitos com triggers, colunas e políticas atuais em ambiente de teste.
3. Após o bootstrap, aplicar `docs/sql/stripe-subscription-ui.sql`. Esse complemento inclui a correção da CTE da consulta existente para retornar o nome do cliente.
4. Atualizar os tipos gerados somente pelo fluxo da integração, nunca manualmente.

## Pendências que impedem o funcionamento completo

1. **Banco:** autorização e aplicação futura do bootstrap e do complemento SQL, com validação dos triggers/RLS reais. A aplicação permanece bloqueada por instrução do usuário.
2. **Credenciais:** configurar as três chaves Stripe acima em Project Settings → Secrets; não salvar em código ou no banco. O proprietário da integração deve atualizar a vinculação da chave privilegiada do banco em Project Settings. Não é necessário compartilhar credenciais no chat.
3. **Stripe:** validar disponibilidade de Accounts v2, Direct Charges e `customer_account`/portal no ambiente de teste da plataforma brasileira; conectar um estabelecimento e configurar os dois endpoints públicos com os respectivos signing secrets. O código usa uma versão instalada do SDK, mas as capacidades da conta não foram confirmadas.
4. **Código de acesso após a primeira compra:** o Checkout existente cria código no registro do cliente, mas o retorno atual não entrega esse código ao novo assinante. Antes da ativação, completar um canal seguro de entrega/identificação, sem revelar o código de um cliente existente apenas porque alguém informou o telefone dele. Sem isso, um cliente sem agendamento anterior não consegue acessar os benefícios após comprar.
5. **Fluxo real completo:** testar contratação → pagamento → webhook → ciclo → benefício → agendamento, consumo simultâneo da última unidade, cancelamento, inadimplência e renovação. O código existente foi reaproveitado, não certificado contra Stripe real nesta etapa.

A integração está **preparada, não ativada nem certificada de ponta a ponta**. Nenhuma migração foi executada, nenhum dado remoto foi alterado e não foi usado `supabase db push`.
