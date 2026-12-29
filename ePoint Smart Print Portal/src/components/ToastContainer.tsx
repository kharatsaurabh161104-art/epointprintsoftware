import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../hooks/useToast';

interface Props {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<Props> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.type}`}>
          <div style={{ marginTop: 1, flexShrink: 0 }}>
            {t.type === 'success' && <CheckCircle2 size={17} color="#0d8a55" />}
            {t.type === 'error' && <XCircle size={17} color="#c62828" />}
            {t.type === 'warning' && <AlertTriangle size={17} color="#b4690e" />}
            {t.type === 'info' && <Info size={17} color="#0057d9" />}
          </div>
          <div className="toast-body">
            <div className="toast-title">{t.title}</div>
            {t.message && <div className="toast-msg">{t.message}</div>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};
