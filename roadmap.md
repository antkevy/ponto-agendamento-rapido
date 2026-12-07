# Assinaturas Stripe Connect

- [x] Examinar a integração atual e conferir o esquema remoto sem modificá-lo.
- [x] Completar edição de planos e benefícios com gravação transacional preparada em SQL.
- [x] Completar painel de assinantes e consulta de benefícios/pagamentos pelo cliente.
- [x] Corrigir compatibilidade com banco anterior às migrações.
- [x] Preparar endpoints públicos de webhook reutilizando os verificadores existentes.
- [x] Testar regras locais e documentar entrega e bloqueios.
- [ ] Entrega segura do código de acesso após primeira compra: depende da ativação e validação do Checkout existente, bloqueadas pelas credenciais e pelo esquema ausentes.
- [ ] Validação real de onboarding, Checkout, webhooks e consumo: bloqueada pelas migrações não aplicadas e pelas credenciais Stripe/servidor ausentes; não executar alterações remotas.
