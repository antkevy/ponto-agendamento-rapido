# Assinaturas Stripe Connect

- [x] Examinar a integração atual e conferir o esquema remoto sem modificá-lo.
- [x] Completar edição de planos e benefícios com gravação transacional preparada em SQL.
- [x] Completar painel de assinantes e consulta de benefícios/pagamentos pelo cliente.
- [x] Corrigir compatibilidade com banco anterior às migrações.
- [x] Preparar endpoints públicos de webhook reutilizando os verificadores existentes.
- [x] Testar regras locais e documentar entrega e bloqueios.
- [ ] Aplicar e validar o bootstrap Stripe e o complemento SQL no banco conectado (autorizado pelo usuário nesta etapa).
- [ ] Entrega segura do código de acesso após primeira compra: regra implementada; falta validar o retorno do Checkout na tela.
- [ ] Configurar os dois webhooks Stripe e validar onboarding, Checkout, consumo, cancelamento e renovação no ambiente de teste.
