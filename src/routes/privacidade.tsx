import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, type LegalSection } from "@/components/legal-page";

export const Route = createFileRoute("/privacidade")({
  head: () => ({
    meta: [
      { title: "Política de Privacidade — Agendaí" },
      {
        name: "description",
        content:
          "Como o Agendaí coleta, usa, compartilha e protege dados pessoais, conforme a LGPD.",
      },
    ],
    links: [{ rel: "canonical", href: "https://agendai-br.lovable.app/privacidade" }],
  }),
  component: Privacidade,
});

const sections: LegalSection[] = [
  {
    title: "Quem trata os dados",
    paragraphs: [
      "O Agendaí é a plataforma de agendamento online descrita nos Termos de Uso. Para os dados da conta do negócio e do uso da plataforma, o Agendaí é o controlador. Para os dados dos clientes finais cadastrados por cada negócio (nome, telefone, agendamentos e pedidos), o negócio é o controlador e o Agendaí é o operador, tratando os dados somente para prestar o serviço ao negócio.",
      "Pedidos sobre dados de cliente final devem ser dirigidos primeiro ao negócio com o qual você agendou. Pedidos sobre a conta do negócio ou sobre esta Política podem ser enviados pelos canais oficiais de suporte do Agendaí informados no site e no painel.",
    ],
  },
  {
    title: "Dados que coletamos",
    paragraphs: [
      "Conta do negócio: nome do negócio e do responsável, e-mail, senha (armazenada de forma protegida pelo provedor de autenticação), dados do estabelecimento, equipe, serviços, preços e configurações.",
      "Clientes finais: nome, telefone/WhatsApp, e-mail quando informado, agendamentos, pedidos, endereço de entrega quando houver, uso de cupons e saldo de cashback do negócio.",
      "Pagamentos: processados pela Stripe. O Agendaí não armazena número completo de cartão; recebe apenas status, valores e identificadores da transação. Dados de verificação de identidade para recebimentos são enviados pelo negócio diretamente à Stripe.",
      "Uso e segurança: registros de acesso e eventos de segurança, endereço IP, tipo de dispositivo/navegador, cookies e tecnologias semelhantes necessárias ao funcionamento, à segurança (incluindo verificação anti-robô) e à medição de uso da plataforma. Inscrições de notificação push, quando o cliente final autoriza, guardam o identificador do dispositivo para envio dos lembretes.",
    ],
  },
  {
    title: "Para que usamos e bases legais (LGPD)",
    paragraphs: [
      "Prestação do serviço (execução de contrato): criar e manter contas, exibir a página pública, registrar agendamentos e pedidos, processar pagamentos e assinaturas, enviar confirmações e lembretes solicitados.",
      "Segurança e prevenção a fraude (legítimo interesse e obrigação legal): autenticação, verificação anti-robô, registros de auditoria e proteção contra abuso.",
      "Comunicações do negócio com seus clientes (execução de contrato e legítimo interesse do negócio): confirmações, lembretes e avisos de cancelamento. Mensagens promocionais dependem da base legal do próprio negócio.",
      "Cumprimento de obrigações legais e regulatórias, incluindo registros fiscais e de transações quando exigidos.",
      "Melhoria do produto (legítimo interesse): estatísticas agregadas de uso, sem venda de dados pessoais.",
    ],
  },
  {
    title: "Com quem compartilhamos",
    paragraphs: [
      "Não vendemos dados pessoais. Compartilhamos apenas o necessário com prestadores que operam a plataforma: hospedagem e banco de dados/autenticação (como Supabase e provedores de nuvem), pagamentos (Stripe), proteção anti-robô e rede (Cloudflare), envio de notificações e ferramentas de registro/monitoramento de erros e segurança.",
      "O negócio acessa os dados dos seus próprios clientes finais. Outros negócios não têm acesso a esses dados. Autoridades podem receber dados quando houver obrigação legal ou ordem válida.",
    ],
  },
  {
    title: "Cookies e armazenamento local",
    paragraphs: [
      "Usamos cookies e armazenamento local essenciais para login, preferências (como tema) e segurança. Ferramentas de medição, quando utilizadas, servem para entender o uso da plataforma de forma agregada. Você pode bloquear cookies no navegador, mas partes do serviço (como manter o login) podem deixar de funcionar.",
    ],
  },
  {
    title: "Por quanto tempo guardamos",
    paragraphs: [
      "Guardamos os dados enquanto a conta estiver ativa e pelo prazo necessário às finalidades desta Política e a obrigações legais (por exemplo, registros de transações). Encerrada a conta, os dados são excluídos ou anonimizados, salvo retenção exigida por lei ou para defesa de direitos.",
      "O negócio pode excluir clientes e registros no painel; exclusões feitas pelo negócio refletem nos dados que ele controla.",
    ],
  },
  {
    title: "Seus direitos como titular",
    paragraphs: [
      "Conforme a LGPD, você pode pedir confirmação do tratamento, acesso, correção, anonimização, bloqueio ou exclusão de dados desnecessários ou excessivos, portabilidade, informação sobre compartilhamentos e revogação de consentimento, quando aplicável.",
      "Clientes finais devem pedir primeiro ao negócio controlador dos seus dados. Para dados controlados pelo Agendaí, use os canais oficiais de suporte. Podemos pedir informações para confirmar sua identidade antes de atender ao pedido. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).",
    ],
  },
  {
    title: "Segurança",
    paragraphs: [
      "Aplicamos controles como criptografia em trânsito, controle de acesso por conta, políticas de segurança no banco de dados, autenticação reforçada opcional (verificação em duas etapas) e registros de auditoria. Nenhum sistema é totalmente imune; em caso de incidente relevante, comunicaremos os afetados e a ANPD nos termos da lei.",
      "Mantenha sua senha em sigilo e ative a verificação em duas etapas no painel para proteger a conta do negócio.",
    ],
  },
  {
    title: "Crianças e adolescentes",
    paragraphs: [
      "O Agendaí é voltado a negócios e a clientes com capacidade para contratar. Dados de crianças e adolescentes só devem ser cadastrados pelo negócio quando houver base legal adequada e, quando exigido, consentimento do responsável.",
    ],
  },
  {
    title: "Alterações desta Política",
    paragraphs: [
      "Esta Política pode ser atualizada. A versão vigente fica publicada nesta página, com a data de atualização. Mudanças relevantes serão comunicadas no painel ou por e-mail com antecedência razoável.",
    ],
  },
];

function Privacidade() {
  return (
    <LegalPage
      title="Política de Privacidade"
      intro="Esta Política explica, em linguagem direta, quais dados pessoais o Agendaí trata, para quê, com quem compartilha e quais são os seus direitos, conforme a Lei Geral de Proteção de Dados (LGPD)."
      sections={sections}
      otherLabel="Termos de Uso"
      otherTo="/termos"
    />
  );
}
