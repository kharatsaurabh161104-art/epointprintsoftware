import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FlipHorizontal2, FlipVertical2, Printer, X } from 'lucide-react';
import type { DuplexBinding, PdfQueueItem } from '../types';

interface ManualDuplexModalProps {
  open: boolean;
  item: PdfQueueItem | null;
  phase: 'confirm_pass1' | 'awaiting_pass2';
  sheetsPerCopy: number;
  totalSheets: number;
  blankSidesPerCopy: number;
  pass1JobId?: string;
  printing: boolean;
  onStartPass1: () => void;
  onStartPass2: (reverseOrder: boolean, rotateBack180ForShortEdge: boolean) => void;
  onClose: () => void;
}

export const ManualDuplexModal: React.FC<ManualDuplexModalProps> = ({
  open,
  item,
  phase,
  sheetsPerCopy,
  totalSheets,
  blankSidesPerCopy,
  pass1JobId,
  printing,
  onStartPass1,
  onStartPass2,
  onClose,
}) => {
  const [reverseOrder, setReverseOrder] = useState(true);
  const [rotateShort180, setRotateShort180] = useState(true);

  if (!open || !item) return null;

  const binding: DuplexBinding = item.duplexBinding;
  const copies = Math.max(1, item.copies || 1);

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 560 }} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h3 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {binding === 'short_edge' ? <FlipVertical2 size={18} color="#0057d9" /> : <FlipHorizontal2 size={18} color="#0057d9" />}
              Manual Duplex Workflow ({phase === 'confirm_pass1' ? 'Pass 1 of 2' : 'Pass 2 of 2'})
            </h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {item.fileName} → {item.printerName} (Simplex-only printer)
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" disabled={printing} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {phase === 'confirm_pass1' ? (
            <>
              <div className="alert alert-warning" style={{ fontSize: 12.5 }}>
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>"{item.printerName}"</strong> does not report automatic duplex hardware. ePoint will print your mixed/double-sided job in <strong>two single-sided passes</strong> so no page order or single-sided boundary is lost.
                </span>
              </div>
              <div className="card" style={{ padding: 12, fontSize: 13 }}>
                <div><strong>Pass 1 (Front Sides):</strong> Prints <strong>{totalSheets}</strong> sheet(s) ({sheetsPerCopy}/copy × {copies} {copies === 1 ? 'copy' : 'copies'}).</div>
                <div style={{ marginTop: 6 }}><strong>Pass 2 (Back Sides):</strong> After you flip &amp; reload the printed stack, prints aligned back pages (inserting <strong>{blankSidesPerCopy}</strong> blank backing side{blankSidesPerCopy === 1 ? '' : 's'}/copy for single-sided sheets).</div>
              </div>
            </>
          ) : (
            <>
              <div className="alert alert-success" style={{ fontSize: 12.5 }}>
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>Pass 1 submitted{pass1JobId ? ` (${pass1JobId})` : ''}!</strong> Wait until all <strong>{totalSheets}</strong> front sheet(s) finish exiting the printer before continuing.
                </span>
              </div>

              <div className="card" style={{ padding: 12, fontSize: 12.5, lineHeight: 1.55 }}>
                <div style={{ fontWeight: 700, color: 'var(--brand-navy)', marginBottom: 4 }}>
                  How to reload your paper stack ({binding === 'short_edge' ? 'Short-Edge Flip' : 'Long-Edge Flip'}):
                </div>
                <ol style={{ margin: 0, paddingLeft: 18 }}>
                  <li>Remove the entire printed stack ({totalSheets} sheet{totalSheets === 1 ? '' : 's'}) keeping the sheets together.</li>
                  <li>
                    {binding === 'short_edge'
                      ? 'Flip the stack top-to-bottom (short edge) like a notepad/calendar.'
                      : 'Flip the stack left-to-right (long edge) like turning a book page.'}
                  </li>
                  <li>Place the stack back into the input tray (blank side ready to print).</li>
                </ol>
              </div>

              <div className="field">
                <span className="field-label">Pass 2 Page Order (match your printer output tray)</span>
                <div className="segmented" style={{ width: '100%' }}>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={reverseOrder ? 'active' : ''}
                    onClick={() => setReverseOrder(true)}
                  >
                    Reverse (N → 1) · Face-Down Tray
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={!reverseOrder ? 'active' : ''}
                    onClick={() => setReverseOrder(false)}
                  >
                    Normal (1 → N) · Face-Up Tray
                  </button>
                </div>
              </div>

              {binding === 'short_edge' && (
                <label className="row" style={{ gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={rotateShort180}
                    onChange={(e) => setRotateShort180(e.target.checked)}
                  />
                  <span>Rotate back pages 180° for Short-Edge manual reload</span>
                </label>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" disabled={printing} onClick={onClose}>
            {phase === 'confirm_pass1' ? 'Cancel' : 'Skip / Stop Pass 2'}
          </button>
          {phase === 'confirm_pass1' ? (
            <button type="button" className="btn btn-primary" disabled={printing} onClick={onStartPass1}>
              <Printer size={15} /> {printing ? 'Submitting Pass 1...' : `Print Pass 1 (${totalSheets} Fronts)`}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={printing}
              onClick={() => onStartPass2(reverseOrder, rotateShort180)}
            >
              <Printer size={15} /> {printing ? 'Submitting Pass 2...' : 'Print Pass 2 (Back Sides)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
