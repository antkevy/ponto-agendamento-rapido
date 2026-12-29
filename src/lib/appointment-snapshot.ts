/**
 * Snapshot do agendamento manual: primeiro serviço é o service_id, os
 * demais viram itens_snapshot, e o total é a soma dos preços de tabela.
 *
 * O total daqui é só exibição/reserva pré-migração: quem decide o
 * service_snapshot_price_cents gravado é o trigger
 * agendamentos_snapshot_preco_trg (migração 20261229140000), que
 * recalcula do catálogo no banco e ignora preço enviado pelo front.
 * Módulo puro.
 */
export type SnapshotService = {
  id: string;
  /** Nome já formatado para exibição (displayServiceName). */
  name: string;
  price_cents: number;
};

export type SnapshotItem = {
  tipo: "servico" | "produto" | "plano";
  id: string;
  nome: string;
  preco_cents: number;
};

export function buildManualAppointmentSnapshot(services: SnapshotService[]): {
  service_id: string;
  itens_snapshot: SnapshotItem[];
  total_cents: number;
} {
  if (services.length === 0) throw new Error("Selecione ao menos um serviço.");
  return {
    service_id: services[0].id,
    itens_snapshot: services.slice(1).map((s) => ({
      tipo: "servico" as const,
      id: s.id,
      nome: s.name,
      preco_cents: s.price_cents,
    })),
    total_cents: services.reduce((sum, s) => sum + s.price_cents, 0),
  };
}
