import { useCallback, useState, type ReactNode } from "react";
import { ConfirmDialog, type ConfirmRequest } from "@/components/confirm-dialog";

/**
 * Uso: const { askConfirm, confirmDialog } = useConfirmDialog();
 * onClick={() => askConfirm({ title, confirmLabel, onConfirm })} e renderize
 * {confirmDialog} no fim do componente (depois de qualquer Modal pai, para
 * ficar por cima dele).
 */
export function useConfirmDialog(): {
  askConfirm: (request: ConfirmRequest) => void;
  confirmDialog: ReactNode;
} {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const askConfirm = useCallback((next: ConfirmRequest) => setRequest(next), []);
  const confirmDialog = request ? (
    <ConfirmDialog request={request} onClose={() => setRequest(null)} />
  ) : null;
  return { askConfirm, confirmDialog };
}
