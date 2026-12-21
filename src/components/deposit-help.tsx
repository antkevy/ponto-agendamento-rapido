import { useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  FlaskConical,
  ListChecks,
  X,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const CHECKLIST = [
  "Documento com foto e CPF (RG ou CNH)",
  "Nome completo igual ao do CPF, com todos os sobrenomes",
  "Conta bancária no seu nome (no seu CPF)",
  "Comprovante de endereço recente no seu nome (luz, água, internet ou fatura do banco)",
  "Celular por perto: guarde o código de backup que a Stripe mostrar (tire print)",
];

const ACTIVATION_STEPS = [
  <>
    Cadastre sua conta de recebimento no cartão{" "}
    <strong className="text-foreground">Stripe</strong>, no início desta aba. É
    feito aqui mesmo, com a Stripe — a empresa que processa os pagamentos. Leva
    uns 5 minutos: dados pessoais, documento e a conta do banco onde quer
    receber.
  </>,
  <>
    <strong className="text-foreground">Espere a aprovação.</strong> Costuma
    levar de alguns minutos a algumas horas. Se faltar algum dado, aparece um
    aviso aqui mesmo. Enquanto não for aprovado, seus clientes agendam
    normalmente, sem sinal.
  </>,
  <>
    <strong className="text-foreground">Escolha quanto cobrar e salve.</strong>{" "}
    Pode ser um valor fixo, uma porcentagem do agendamento ou o valor total.
    Você também escolhe até quando o cliente pode cancelar e receber de volta.
  </>,
];

const TEST_STEPS = [
  <>
    Coloque um sinal de <strong className="text-foreground">R$ 5,00</strong> e
    salve.
  </>,
  <>
    Pelo celular, abra a sua própria página pública, agende um horário e pague o
    Pix (use "Copiar código Pix" e cole no app do banco).
  </>,
  <>
    Volte para a página: deve aparecer{" "}
    <strong className="text-foreground">"Agendamento confirmado!"</strong>
  </>,
  <>
    Confira em <strong className="text-foreground">Agendamentos</strong> que o
    horário está confirmado. Se precisar desfazer, cancele e devolva o sinal
    pelo painel da Stripe — em poucos minutos o dinheiro volta para o cliente.
  </>,
];

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-bold text-accent">
        {n}
      </span>
      <span className="text-sm leading-relaxed text-muted-foreground">
        {children}
      </span>
    </li>
  );
}

function Bullet({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground">
      <span
        aria-hidden
        className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60"
      />
      <span>{children}</span>
    </li>
  );
}

/**
 * Guia "Antes de usar, leia isto" do sinal via Pix (mesmo formato do TTime):
 * introdução sempre visível, tópicos em acordeão e botão para ir à configuração.
 */
export function DepositHelp() {
  const [open, setOpen] = useState(false);

  function goToConfig() {
    setOpen(false);
    document
      .getElementById("config-sinal")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  return (
    <section
      aria-labelledby="deposit-help-title"
      className="card-elevated p-5 sm:p-6"
    >
      {/* Introdução — sempre visível. */}
      <div className="flex items-start gap-3">
        <span className="ui-icon-bubble grid h-10 w-10 shrink-0 place-items-center rounded-xl">
          <BookOpen className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 id="deposit-help-title" className="font-bold tracking-tight">
            Pagamento antecipado
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            O cliente paga um{" "}
            <strong className="text-foreground">
              sinal ou o valor total via Pix
            </strong>{" "}
            para confirmar o horário. O dinheiro cai direto na sua conta de
            recebimento, processado com segurança pela Stripe.
          </p>
        </div>
      </div>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-border bg-muted/40 p-4 text-left transition-colors hover:border-accent/40 hover:bg-muted/70"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
            <BookOpen className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">
              Antes de usar, leia isto
            </span>
            <span className="block text-xs leading-relaxed text-muted-foreground">
              Uns 3 minutos para entender como funciona o sinal via Pix. Toque
              em cada tópico para abrir.
            </span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      ) : (
        <div className="mt-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold">Antes de usar, leia isto</p>
              <p className="text-xs text-muted-foreground">
                Uns 3 minutos para entender como funciona o sinal via Pix.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar guia"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <Accordion
            type="single"
            collapsible
            className="mt-3 rounded-2xl border border-border bg-muted/30 px-4"
          >
            <AccordionItem
              value="o-que-e"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                1. O que é e para que serve
              </AccordionTrigger>
              <AccordionContent className="space-y-2.5 leading-relaxed text-muted-foreground">
                <p>
                  Com o sinal ligado, o cliente paga uma parte (ou o valor
                  total) via Pix na hora de agendar.{" "}
                  <strong className="text-foreground">
                    O horário só é confirmado depois do pagamento.
                  </strong>
                </p>
                <p>
                  Isso diminui faltas e agendamentos furados: quem paga antes
                  costuma aparecer, e se faltar,{" "}
                  <strong className="text-foreground">
                    o sinal fica com você
                  </strong>
                  .
                </p>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem
              value="como-ativar"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                2. Como ativar (3 passos)
              </AccordionTrigger>
              <AccordionContent>
                <ol className="space-y-3">
                  {ACTIVATION_STEPS.map((step, i) => (
                    <Step key={i} n={i + 1}>
                      {step}
                    </Step>
                  ))}
                </ol>
                <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-3.5">
                  <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    <ListChecks className="h-3.5 w-3.5" /> Tenha em mãos
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {CHECKLIST.map((item) => (
                      <li
                        key={item}
                        className="flex gap-2 text-sm leading-relaxed text-muted-foreground"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
                    Seus documentos vão direto para a Stripe. A Agendaí não
                    guarda CPF, documentos nem dados bancários.
                  </p>
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem
              value="quem-paga"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                3. Quem paga o quê
              </AccordionTrigger>
              <AccordionContent>
                <p className="leading-relaxed text-muted-foreground">
                  O cliente paga{" "}
                  <strong className="text-foreground">apenas o sinal</strong> —
                  sem taxa extra. A tarifa do Pix é cobrada pela Stripe na sua
                  conta, como em qualquer maquininha.
                </p>
                <div className="mt-3 overflow-hidden rounded-2xl border border-border">
                  <p className="border-b border-border bg-muted/50 px-3.5 py-2.5 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    Serviço de R$ 100,00 com sinal de 30%
                  </p>
                  <dl className="divide-y divide-border">
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <dt className="text-sm text-muted-foreground">
                        Cliente paga no Pix
                      </dt>
                      <dd className="text-sm font-bold tabular-nums">
                        R$ 30,00
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <dt className="text-sm text-muted-foreground">
                        Cliente paga no atendimento
                      </dt>
                      <dd className="text-sm font-bold tabular-nums">
                        R$ 70,00
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 bg-[var(--success)]/5 px-3.5 py-2.5">
                      <dt className="text-sm text-muted-foreground">
                        Você recebe pelo Pix
                      </dt>
                      <dd className="text-sm font-bold tabular-nums text-[var(--success)]">
                        R$ 30,00
                      </dd>
                    </div>
                  </dl>
                </div>
                <p className="mt-3 leading-relaxed text-muted-foreground">
                  O dinheiro entra na sua conta Stripe e é transferido para o
                  seu banco depois de alguns dias. Você acompanha tudo pelo
                  botão{" "}
                  <strong className="text-foreground">
                    "Abrir painel Stripe"
                  </strong>
                  .
                </p>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem
              value="confirmacao"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                4. O horário só é confirmado depois do Pix
              </AccordionTrigger>
              <AccordionContent className="space-y-2.5 leading-relaxed text-muted-foreground">
                <p>
                  Quando o cliente gera o Pix, o agendamento ainda não está
                  confirmado. Assim que o pagamento cai, a Stripe avisa o
                  sistema na hora e o horário é confirmado — o cliente vê{" "}
                  <strong className="text-foreground">
                    "Agendamento confirmado!"
                  </strong>
                  .
                </p>
                <p>
                  Se nesse meio tempo outro cliente fechar o mesmo horário, o
                  sistema avisa e{" "}
                  <strong className="text-foreground">
                    devolve o sinal automaticamente
                  </strong>
                  . Se o Pix expirar sem pagamento, nada é cobrado e nenhum
                  horário fica ocupado.
                </p>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem
              value="cancelamentos"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                5. Cancelamentos, faltas e devoluções
              </AccordionTrigger>
              <AccordionContent>
                <ul className="space-y-2.5">
                  <Bullet>
                    O prazo que você configurar aparece para o cliente antes de
                    pagar:{" "}
                    <strong className="text-foreground">
                      "Cancelamento com devolução até Xh antes do atendimento"
                    </strong>
                    .
                  </Bullet>
                  <Bullet>
                    <strong className="text-foreground">
                      Cancelou dentro do prazo:
                    </strong>{" "}
                    o sinal é devolvido ao cliente pelo painel da Stripe, e o
                    valor volta pelo Pix.
                  </Bullet>
                  <Bullet>
                    <strong className="text-foreground">
                      Cancelou fora do prazo:
                    </strong>{" "}
                    você decide se devolve ou fica com o valor (por exemplo,
                    devolver se foi você quem precisou desmarcar).
                  </Bullet>
                  <Bullet>
                    <strong className="text-foreground">Faltou:</strong> o sinal
                    fica com você.
                  </Bullet>
                  <Bullet>
                    <strong className="text-foreground">
                      Conflito no pagamento:
                    </strong>{" "}
                    se o horário já tiver sido ocupado, o sinal é devolvido
                    automaticamente.
                  </Bullet>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem
              value="teste"
              className="border-border/60 last:border-0"
            >
              <AccordionTrigger className="py-3.5 text-sm font-bold hover:no-underline">
                6. Antes de divulgar para os clientes, faça um teste
              </AccordionTrigger>
              <AccordionContent>
                <ol className="space-y-3">
                  {TEST_STEPS.map((step, i) => (
                    <Step key={i} n={i + 1}>
                      {step}
                    </Step>
                  ))}
                </ol>
                <p className="mt-4 flex items-start gap-2 rounded-2xl border border-border bg-muted/50 p-3.5 text-sm leading-relaxed text-muted-foreground">
                  <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>
                    Deu tudo certo? Pode ajustar o valor do sinal e divulgar
                    para os seus clientes.
                  </span>
                </p>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          <button
            type="button"
            onClick={goToConfig}
            className="btn-brand mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-6"
          >
            Entendi, mostrar a configuração
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      )}
    </section>
  );
}
