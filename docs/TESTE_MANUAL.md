# Checklist de testes manuais

Cobre o que não roda em CI (depende de sandbox Stripe, dispositivo real ou leitor de tela).
Marque cada item com data e resultado.

## Pagamentos (Stripe em modo de teste)

Use cartões de teste: `4242 4242 4242 4242` (sucesso) e `4000 0000 0000 0002` (recusa).

- [ ] **01 · Ligação no pagamento (P1):** iniciar assinatura → no Checkout, alternar de janela/atender a ligação → concluir → voltar. Esperado: aviso "Assinatura ativa" (ou "Ainda não ativa" com status), sem segunda cobrança.
- [ ] **07 · Timeout após pagamento (P1):** pagar e retornar; conferir que o app consulta o Stripe e nunca diz "falhou" sem consultar.
- [ ] **08 · Voltar durante checkout (P1):** iniciar, voltar/reload, iniciar de novo. Esperado: mesma sessão de checkout, sem novo pedido (`customer_subscriptions` sem linha nova).
- [ ] **09 · Cartão recusado (P2):** pagar com `4000...0002` → voltar ao app. Esperado: aviso de cancelamento + botão "Tentar novamente" reabrindo o checkout do mesmo plano.
- [ ] **10 · Confirmação do pedido (P1):** após pagar, conferir em "Meus agendamentos" que status/valor/id batem com o painel da Stripe.
- [ ] **06 · Duplo clique (P1):** confirmar agendamento com dois toques rápidos e em duas abas. Esperado: um único agendamento.

## Rascunhos e rede (dispositivo real)

- [ ] **02/14 · Recarregar no meio:** preencher nome/WhatsApp/e-mail no agendamento → F5. Esperado: campos restaurados com o aviso "Rascunho recuperado" e opção Descartar.
- [ ] **11 · Internet cai ao salvar:** desligar a rede ao confirmar. Esperado: mensagem de erro, dados do formulário preservados.
- [ ] **13 · Reconexão:** voltar a rede e repetir. Esperado: sem duplicidade.
- [ ] **19 · Sessão expirada:** deixar a sessão expirar durante uma tarefa. Esperado: pedir login e não expor dados.

## Uploads

- [ ] **03 · Troca de app no upload:** enviar imagem, trocar de app, voltar. Esperado: envio concluído ou botão "Tentar novamente".
- [ ] **16 · Arquivo grande:** 3 MB (aceita) e >3 MB (erro claro).
- [ ] **17 · Arquivo incompatível:** GIF/SVG (erro) e PNG/JPG/WEBP (aceita).
- [ ] **18 · Upload interrompido:** cancelar/derrubar a rede no meio. Esperado: retry e nenhum arquivo órfão no bucket.

## Interface e acessibilidade

- [ ] **04 · Copiar código MFA:** sair do app na etapa do código → voltar/reload. Esperado: etapa do MFA retomada, código aceito pelo autofill.
- [ ] **24 · Tela pequena e teclado:** 390×844, zoom 200%, teclado virtual aberto. Esperado: campos e botões acessíveis.
- [ ] **25 · Navegação acessível:** percorrer o agendamento só com Tab/Shift+Tab e com leitor de tela. Esperado: foco visível, ordem lógica, modal prende o foco e Esc fecha.
