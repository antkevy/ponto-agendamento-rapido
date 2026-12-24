import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, type LegalSection } from "@/components/legal-page";

export const Route = createFileRoute("/termos")({
  head: () => ({
    meta: [
      { title: "Termos de Uso — Agendaí" },
      {
        name: "description",
        content: "Termos de Uso do Agendaí: planos, pagamentos, cancelamento e reembolso.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agendai-br.lovable.app/termos" }],
  }),
  component: Termos,
});

const sections: LegalSection[] = [
  {
    title: "O que é o Agendaí",
    paragraphs: [
      'O Agendaí é uma plataforma de agendamento online que permite a estabelecimentos ("negócios") oferecer página pública de agendamento, catálogo de serviços, planos e produtos, e a clientes finais agendar horários e, quando o negócio ativar, pagar online.',
      "O Agendaí fornece a tecnologia. O serviço agendado, o produto vendido e o atendimento são de responsabilidade exclusiva do negócio escolhido pelo cliente final. O Agendaí não é parte da relação de consumo entre o cliente final e o negócio.",
    ],
  },
  {
    title: "Conta e cadastro",
    paragraphs: [
      "Para usar o painel, o negócio cria uma conta com informações verdadeiras e atualizadas e é responsável por manter a senha em sigilo e por tudo o que acontecer na conta. O aceite destes Termos e da Política de Privacidade é registrado no cadastro.",
      "O negócio é responsável pelos dados que cadastra (serviços, preços, horários, equipe e políticas próprias de cancelamento) e por mantê-los corretos na página pública.",
    ],
  },
  {
    title: "Planos do Agendaí, teste grátis e cobrança",
    paragraphs: [
      "Os planos pagos do Agendaí (como Essencial e Profissional) têm os preços e limites exibidos na página de planos e no painel no momento da contratação. Novos negócios podem ter período de teste grátis sem cartão, conforme exibido na contratação.",
      "A assinatura é cobrada de forma recorrente pelo meio de pagamento cadastrado, processada pela Stripe. Em caso de falha de pagamento, pode haver período de carência exibido no painel; após ele, o painel pode ficar em modo de leitura e a página pública pode ser pausada até a regularização.",
      "Preços e recursos dos planos podem mudar. Mudanças que afetem uma assinatura ativa serão comunicadas com antecedência razoável e só valem para ciclos futuros.",
    ],
  },
  {
    id: "cancelamento",
    title: "Cancelamento e reembolso",
    paragraphs: [
      "Assinatura do Agendaí: o negócio pode cancelar a qualquer momento no painel (Configurações > Plano do Agendaí). O cancelamento interrompe as próximas cobranças e o acesso pago continua até o fim do ciclo já pago, sem reembolso proporcional do período restante, salvo quando a lei determinar o contrário (incluindo o direito de arrependimento do art. 49 do Código de Defesa do Consumidor, quando aplicável à contratação).",
      "Agendamentos, planos e produtos do negócio: cancelamento, remarcação, falta (no-show), sinal, pagamento antecipado e reembolso seguem a política definida pelo próprio negócio e exibida ao cliente final. Cabe ao negócio processar reembolsos devidos aos seus clientes; o Agendaí disponibiliza as ferramentas, mas não retém os valores das vendas do negócio.",
      "Quando um pagamento online não puder ser concluído ou um horário pago não puder ser confirmado por conflito de agenda, o valor será estornado ao pagador pelo mesmo meio de pagamento, nos prazos da instituição de pagamento.",
      "Estornos e contestações (chargebacks) de vendas do negócio são de responsabilidade do negócio perante a instituição de pagamento, incluindo eventuais taxas previstas no contrato dela.",
    ],
  },
  {
    title: "Pagamentos dos clientes finais (Stripe Connect)",
    paragraphs: [
      "Quando o negócio ativa recebimentos online, os pagamentos dos clientes finais (sinal, pagamento antecipado, planos e produtos, via Pix ou cartão) são processados pela Stripe e creditados diretamente na conta Stripe do negócio (Stripe Connect). O Agendaí não cobra comissão sobre essas vendas, salvo se isso for exibido de forma clara antes da ativação.",
      "Para receber online, o negócio precisa concluir o cadastro e a verificação de identidade exigidos pela Stripe e aceitar os termos dela. Taxas da Stripe, prazos de repasse e regras de contestação são os do contrato do negócio com a Stripe.",
      "Recursos como cupons, descontos e cashback são definidos e custeados pelo negócio. Cashback é saldo interno de desconto no próprio negócio, sem valor em dinheiro e sem saque.",
    ],
  },
  {
    title: "Uso aceitável",
    paragraphs: [
      "É proibido usar o Agendaí para atividades ilícitas, fraude, spam, envio de mensagens em massa sem consentimento, coleta indevida de dados de terceiros, tentativa de acesso não autorizado, ou qualquer uso que prejudique a plataforma, outros negócios ou clientes finais.",
      "Contas que violem estes Termos podem ser suspensas ou encerradas, com aviso quando possível, sem prejuízo das medidas legais cabíveis.",
    ],
  },
  {
    title: "Dados pessoais e LGPD",
    paragraphs: [
      "O tratamento de dados pessoais segue a Política de Privacidade do Agendaí. Em relação aos dados dos clientes finais cadastrados pelo negócio, o negócio é o controlador e o Agendaí atua como operador, tratando os dados apenas para prestar o serviço e conforme as instruções do negócio.",
      "O negócio é responsável por ter base legal para cadastrar e contatar seus clientes (incluindo lembretes e mensagens) e por atender aos pedidos dos titulares relativos aos dados que ele controla.",
    ],
  },
  {
    title: "Disponibilidade e limitação de responsabilidade",
    paragraphs: [
      'Trabalhamos para manter o Agendaí disponível e seguro, mas o serviço é fornecido "como está", sem garantia de funcionamento ininterrupto. Manutenções, falhas de terceiros (como provedores de nuvem e de pagamento) e eventos fora do nosso controle podem causar indisponibilidade temporária.',
      "Na máxima extensão permitida pela lei, o Agendaí não responde por lucros cessantes, perda de clientela ou danos indiretos decorrentes do uso da plataforma, nem pelo atendimento prestado pelo negócio ao cliente final. Nada nestes Termos limita direitos que a lei garante ao consumidor.",
    ],
  },
  {
    title: "Alterações destes Termos",
    paragraphs: [
      "Estes Termos podem ser atualizados. A versão vigente fica publicada nesta página, com a data de atualização. Mudanças relevantes serão comunicadas no painel ou por e-mail com antecedência razoável; continuar usando o Agendaí após a vigência significa aceitar a nova versão.",
    ],
  },
  {
    title: "Lei aplicável",
    paragraphs: [
      "Estes Termos são regidos pelas leis do Brasil. Fica eleito o foro do domicílio do consumidor para as relações de consumo, quando aplicável; nos demais casos, o foro competente conforme a legislação brasileira.",
    ],
  },
];

function Termos() {
  return (
    <LegalPage
      title="Termos de Uso"
      intro="Estes Termos regulam o uso do Agendaí por negócios e clientes finais. Ao criar uma conta, agendar ou pagar pela plataforma, você concorda com eles."
      sections={sections}
      otherLabel="Política de Privacidade"
      otherTo="/privacidade"
    />
  );
}
