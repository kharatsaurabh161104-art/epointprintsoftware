import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  FileText,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { DuplexBinding, PdfQueueItem, PrinterInfo, PrintSides } from '../types';
import { parsePageRangeClient } from '../utils/pageRange';
import { renderPdfPageToDataUrl } from '../utils/pdfPreview';
import {
  buildMixedSheetPlan,
  findOverlappingPages,
  getEffectivePageSide,
  parseSingleRangeSpec,
  summarizeSideRanges,
} from '../utils/mixedDuplex';

interface MixedSidesModalProps {
  item: PdfQueueItem | null;
  printer: PrinterInfo | undefined;
  onSave: (
    itemId: string,
    nextMap: Record<number, PrintSides> | undefined,
    nextBinding: DuplexBinding
  ) => void;
  onClose: () => void;
}

type ModalTab = 'pages' | 'ranges' | 'preview';

export const MixedSidesModal: React.FC<MixedSidesModalProps> = ({
  item,
  printer,
  onSave,
  onClose,
}) => {
  const [tab, setTab] = useState<ModalTab>('pages');
  const [draftMap, setDraftMap] = useState<Record<number, PrintSides>>({});
  const [draftBinding, setDraftBinding] = useState<DuplexBinding>('long_edge');
  const [selectedPagesSet, setSelectedPagesSet] = useState<Set<number>>(new Set());
  const [lastClickedPage, setLastClickedPage] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [loadingThumbs, setLoadingThumbs] = useState(false);

  // Range form state
  const [rangeSpec, setRangeSpec] = useState('');
  const [rangeSide, setRangeSide] = useState<PrintSides>('single');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [pendingOverlap, setPendingOverlap] = useState<{
    start: number;
    end: number;
    side: PrintSides;
    overlaps: number[];
    normalized: string;
  } | null>(null);

  const activePathRef = useRef<string>('');

  useEffect(() => {
    if (!item) return;
    setTab('pages');
    setDraftMap({ ...(item.pageSideMap || {}) });
    setDraftBinding(item.duplexBinding);
    setSelectedPagesSet(new Set());
    setLastClickedPage(null);
    setRangeSpec('');
    setRangeSide(item.printSides === 'single' ? 'duplex' : 'single');
    setRangeError(null);
    setPendingOverlap(null);

    // Pre-seed thumbnails already rendered on card
    const seed: Record<number, string> = {};
    item.thumbnails.forEach((url, idx) => {
      seed[idx + 1] = url;
    });
    setThumbs(seed);

    const pathToLoad = item.printablePath;
    activePathRef.current = pathToLoad;
    if (!pathToLoad || item.isEncrypted || item.pageCount <= 0) return;

    // Lazy-render thumbnails for up to 60 pages so large docs stay responsive
    const maxRender = Math.min(item.pageCount, 60);
    setLoadingThumbs(true);
    void (async () => {
      try {
        for (let p = 1; p <= maxRender; p++) {
          if (activePathRef.current !== pathToLoad) return;
          if (seed[p]) continue;
          try {
            const url = await renderPdfPageToDataUrl(pathToLoad, p, 140);
            if (activePathRef.current !== pathToLoad) return;
            setThumbs((prev) => ({ ...prev, [p]: url }));
          } catch {
            // keep placeholder tile if a single page fails thumb render
          }
        }
      } finally {
        if (activePathRef.current === pathToLoad) setLoadingThumbs(false);
      }
    })();

    return () => {
      activePathRef.current = '';
    };
  }, [item]);

  const activeDocPages = useMemo(() => {
    if (!item) return [];
    const evalRes =
      item.pageMode === 'custom'
        ? parsePageRangeClient(item.pageRange, item.pageCount)
        : { ok: true, pages: Array.from({ length: Math.max(0, item.pageCount) }, (_, i) => i + 1) };
    return evalRes.ok
      ? evalRes.pages
      : Array.from({ length: Math.max(0, item.pageCount) }, (_, i) => i + 1);
  }, [item]);

  const plan = useMemo(() => {
    if (!item) return null;
    return buildMixedSheetPlan(activeDocPages, item.printSides, draftMap);
  }, [item, activeDocPages, draftMap]);

  const compressedRanges = useMemo(() => {
    if (!item) return [];
    return summarizeSideRanges(activeDocPages, item.printSides, draftMap);
  }, [item, activeDocPages, draftMap]);

  if (!item || !plan) return null;

  const copies = Math.max(1, item.copies || 1);
  const totalPhysicalSheets = plan.physicalSheetsPerCopy * copies;
  const printerDuplexSupported = printer ? printer.supportsDuplex : true;

  const handleTogglePageSelect = (pageNum: number, shiftKey: boolean) => {
    setSelectedPagesSet((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedPage !== null) {
        const a = Math.min(lastClickedPage, pageNum);
        const b = Math.max(lastClickedPage, pageNum);
        for (const p of activeDocPages) {
          if (p >= a && p <= b) next.add(p);
        }
      } else if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      return next;
    });
    setLastClickedPage(pageNum);
  };

  const applySideToPages = (pages: number[], side: PrintSides) => {
    if (pages.length === 0) return;
    setDraftMap((prev) => {
      const next = { ...prev };
      for (const p of pages) {
        next[p] = side;
      }
      return next;
    });
  };

  const handleResetAll = () => {
    setDraftMap({});
    setPendingOverlap(null);
    setRangeError(null);
    setSelectedPagesSet(new Set());
  };

  const handleAddRange = (forceOverwrite = false) => {
    setRangeError(null);
    const parsed = parseSingleRangeSpec(rangeSpec, item.pageCount);
    if (!parsed.ok) {
      setRangeError(parsed.error);
      setPendingOverlap(null);
      return;
    }

    const overlaps = findOverlappingPages(parsed.start, parsed.end, draftMap);
    if (overlaps.length > 0 && !forceOverwrite) {
      setPendingOverlap({
        start: parsed.start,
        end: parsed.end,
        side: rangeSide,
        overlaps,
        normalized: parsed.normalized,
      });
      return;
    }

    setDraftMap((prev) => {
      const next = { ...prev };
      for (let p = parsed.start; p <= parsed.end; p++) {
        next[p] = rangeSide;
      }
      return next;
    });
    setPendingOverlap(null);
    setRangeSpec('');
  };

  const handleSave = () => {
    const cleaned: Record<number, PrintSides> = {};
    for (const [k, v] of Object.entries(draftMap)) {
      const num = Number(k);
      if (Number.isInteger(num) && num >= 1 && num <= item.pageCount && (v === 'single' || v === 'duplex')) {
        cleaned[num] = v;
      }
    }
    const hasAnyDiff = activeDocPages.some(
      (p) => (cleaned[p] ?? item.printSides) !== item.printSides
    );
    onSave(
      item.id,
      Object.keys(cleaned).length > 0 && hasAnyDiff ? cleaned : undefined,
      draftBinding
    );
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card mixed-modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Mixed Single-Sided and Double-Sided Settings"
      >
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h3 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={18} color="#0057d9" />
              Mixed Single-Sided &amp; Double-Sided Printing
            </h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {item.fileName} · {item.pageCount} page(s) · Default:{' '}
              <strong>{item.printSides === 'duplex' ? 'Double-sided' : 'Single-sided'}</strong>
              {printer ? ` · Printer: ${printer.name} (${printer.supportsDuplex ? 'Auto Duplex' : 'Manual Duplex'})` : ''}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Live Counters Strip */}
        <div className="mixed-counters-bar">
          <div className="mixed-stat">
            <span>Doc Pages</span>
            <strong>{plan.totalDocumentPages}</strong>
          </div>
          <div className="mixed-stat">
            <span>Single-Sided</span>
            <strong>{plan.singleSidedPages}</strong>
          </div>
          <div className="mixed-stat">
            <span>Double-Sided</span>
            <strong>{plan.doubleSidedPages}</strong>
          </div>
          <div className="mixed-stat">
            <span>Blank Sides</span>
            <strong>{plan.blankBackingSides}</strong>
          </div>
          <div className="mixed-stat">
            <span>Copies</span>
            <strong>{copies}</strong>
          </div>
          <div className="mixed-stat highlight">
            <span>Physical Sheets</span>
            <strong>
              {totalPhysicalSheets}
              {copies > 1 ? ` (${plan.physicalSheetsPerCopy}/copy)` : ''}
            </strong>
          </div>
        </div>

        {!printerDuplexSupported && plan.hasDuplex && (
          <div className="alert alert-warning" style={{ margin: '0 20px 10px', padding: '8px 12px', fontSize: 12 }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>Manual Duplex Printer Detected:</strong> "{printer?.name}" does not support automatic duplex. When printing, ePoint will guide you through a safe <strong>Pass 1 (Fronts) → Flip Stack → Pass 2 (Backs)</strong> workflow keeping all single-sided blank backs aligned.
            </span>
          </div>
        )}

        {/* Tabs + Binding Toggle */}
        <div className="mixed-toolbar">
          <div className="segmented">
            <button type="button" className={tab === 'pages' ? 'active' : ''} onClick={() => setTab('pages')}>
              1. Pages ({activeDocPages.length})
            </button>
            <button type="button" className={tab === 'ranges' ? 'active' : ''} onClick={() => setTab('ranges')}>
              2. Ranges ({compressedRanges.length})
            </button>
            <button type="button" className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')}>
              3. Sheet Preview ({plan.physicalSheetsPerCopy} sheets)
            </button>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <span className="field-label" style={{ margin: 0 }}>Flip Edge:</span>
            <div className="segmented">
              <button
                type="button"
                className={draftBinding === 'long_edge' ? 'active' : ''}
                onClick={() => setDraftBinding('long_edge')}
              >
                Long Edge
              </button>
              <button
                type="button"
                className={draftBinding === 'short_edge' ? 'active' : ''}
                onClick={() => setDraftBinding('short_edge')}
              >
                Short Edge
              </button>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetAll} title="Clear all page-level overrides">
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        </div>

        <div className="modal-body mixed-modal-body">
          {tab === 'pages' && (
            <>
              <div className="mixed-pages-actions">
                <div className="row wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedPagesSet(new Set(activeDocPages))}
                  >
                    <CheckSquare size={14} /> Select All
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={selectedPagesSet.size === 0}
                    onClick={() => setSelectedPagesSet(new Set())}
                  >
                    <Square size={14} /> Clear ({selectedPagesSet.size})
                  </button>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    Click pages (non-consecutive supported) or Shift+Click for a range.
                  </span>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={selectedPagesSet.size === 0}
                    onClick={() => applySideToPages(Array.from(selectedPagesSet), 'single')}
                  >
                    Set Selected → Single-Sided
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={selectedPagesSet.size === 0}
                    onClick={() => applySideToPages(Array.from(selectedPagesSet), 'duplex')}
                  >
                    Set Selected → Double-Sided
                  </button>
                </div>
              </div>

              {loadingThumbs && (
                <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 size={13} className="spin" /> Rendering page thumbnails (up to first 60 pages)...
                </div>
              )}

              <div className="mixed-page-grid">
                {activeDocPages.map((p) => {
                  const side = getEffectivePageSide(p, item.printSides, draftMap);
                  const isSel = selectedPagesSet.has(p);
                  const isOverridden = draftMap[p] !== undefined && draftMap[p] !== item.printSides;
                  return (
                    <div
                      key={p}
                      className={`mixed-page-tile ${isSel ? 'selected' : ''} ${side === 'duplex' ? 'is-duplex' : 'is-single'}`}
                      onClick={(e) => handleTogglePageSelect(p, e.shiftKey)}
                    >
                      <div className="mixed-page-thumb">
                        {thumbs[p] ? (
                          <img src={thumbs[p]} alt={`Page ${p}`} />
                        ) : (
                          <div className="mixed-page-placeholder">
                            <FileText size={20} />
                            <span>P{p}</span>
                          </div>
                        )}
                        <span className="mixed-page-num">P{p}</span>
                        {isSel && <span className="mixed-page-check">✓</span>}
                        {isOverridden && <span className="mixed-page-override" title="Custom page override">●</span>}
                      </div>
                      <button
                        type="button"
                        className={`mixed-side-toggle ${side}`}
                        title="Click to switch this page between Single-Sided and Double-Sided"
                        onClick={(e) => {
                          e.stopPropagation();
                          applySideToPages([p], side === 'single' ? 'duplex' : 'single');
                        }}
                      >
                        {side === 'duplex' ? 'Double-Sided' : 'Single-Sided'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'ranges' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--brand-navy)' }}>
                  Add Page Range Rule
                </div>
                <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                  <div className="field" style={{ flex: '1 1 180px' }}>
                    <span className="field-label">Page or Range (1–{item.pageCount})</span>
                    <input
                      type="text"
                      className="input"
                      placeholder={`e.g. 1-2 or 3-${Math.min(6, item.pageCount)} or 7`}
                      value={rangeSpec}
                      onChange={(e) => {
                        setRangeSpec(e.target.value);
                        setRangeError(null);
                        setPendingOverlap(null);
                      }}
                    />
                  </div>
                  <div className="field" style={{ width: 220 }}>
                    <span className="field-label">Assign Mode</span>
                    <div className="segmented" style={{ width: '100%' }}>
                      <button
                        type="button"
                        style={{ flex: 1 }}
                        className={rangeSide === 'single' ? 'active' : ''}
                        onClick={() => setRangeSide('single')}
                      >
                        Single-Sided
                      </button>
                      <button
                        type="button"
                        style={{ flex: 1 }}
                        className={rangeSide === 'duplex' ? 'active' : ''}
                        onClick={() => setRangeSide('duplex')}
                      >
                        Double-Sided
                      </button>
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary" onClick={() => handleAddRange(false)}>
                    <Plus size={15} /> Add Range
                  </button>
                </div>

                {rangeError && (
                  <div className="alert alert-danger" style={{ padding: '8px 12px', fontSize: 12 }}>
                    <AlertTriangle size={14} /> <span>{rangeError}</span>
                  </div>
                )}

                {pendingOverlap && (
                  <div className="alert alert-warning" style={{ padding: '10px 12px', fontSize: 12, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <span>
                      <strong>Overlap detected:</strong> Range <strong>{pendingOverlap.normalized}</strong> overlaps existing assignment(s) on page(s){' '}
                      <strong>{pendingOverlap.overlaps.slice(0, 10).join(', ')}{pendingOverlap.overlaps.length > 10 ? '…' : ''}</strong>.
                      Replace those existing assignments with <strong>{pendingOverlap.side === 'duplex' ? 'Double-Sided' : 'Single-Sided'}</strong>?
                    </span>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPendingOverlap(null)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => handleAddRange(true)}>
                        Replace Overlap
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="card" style={{ padding: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--brand-navy)', marginBottom: 8 }}>
                  Effective Range Sequence
                </div>
                <div className="mixed-range-list">
                  {compressedRanges.map((r) => (
                    <div key={`${r.start}-${r.end}-${r.side}`} className={`mixed-range-row ${r.side}`}>
                      <div>
                        <strong style={{ fontSize: 13 }}>Pages {r.label}</strong>
                        <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                          ({r.end - r.start + 1} page{r.end === r.start ? '' : 's'})
                        </span>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className={`mixed-side-toggle ${r.side}`}
                          style={{ width: 112 }}
                          onClick={() => {
                            const nextSide = r.side === 'single' ? 'duplex' : 'single';
                            const pages: number[] = [];
                            for (let p = r.start; p <= r.end; p++) pages.push(p);
                            applySideToPages(pages, nextSide);
                          }}
                        >
                          {r.side === 'duplex' ? 'Double-Sided' : 'Single-Sided'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Reset this range to document default"
                          onClick={() => {
                            setDraftMap((prev) => {
                              const next = { ...prev };
                              for (let p = r.start; p <= r.end; p++) delete next[p];
                              return next;
                            });
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'preview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="alert alert-info" style={{ padding: '8px 12px', fontSize: 12 }}>
                <span>
                  Physical sheet order matches the exact imposed PDF sent to{' '}
                  <strong>{printer?.name || 'the selected printer'}</strong>{' '}
                  ({printerDuplexSupported ? `Automatic Duplex · ${draftBinding === 'short_edge' ? 'Short Edge' : 'Long Edge'}` : 'Manual 2-Pass Duplex'}).
                  Single-sided pages always start a new sheet and never print on the reverse of another page.
                </span>
              </div>

              <div className="mixed-sheet-grid">
                {plan.sheets.map((s) => (
                  <div key={s.sheetNumber} className={`mixed-sheet-card ${s.mode}`}>
                    <div className="mixed-sheet-head">
                      <strong>Sheet {s.sheetNumber}</strong>
                      <span className={`badge ${s.mode === 'duplex' ? 'badge-info' : 'badge-warning'}`} style={{ padding: '1px 7px', fontSize: 10.5 }}>
                        {s.mode === 'duplex' ? (s.backPage !== null ? 'Double-Sided' : 'Duplex (Trailing Odd)') : 'Single-Sided'}
                      </span>
                    </div>
                    <div className="mixed-sheet-sides">
                      <div className="mixed-face">
                        <div className="mixed-face-label">Front</div>
                        {s.frontPage !== null && thumbs[s.frontPage] ? (
                          <img src={thumbs[s.frontPage]} alt={`Page ${s.frontPage}`} />
                        ) : (
                          <div className="mixed-face-box">P{s.frontPage}</div>
                        )}
                        <div className="mixed-face-cap">Page {s.frontPage}</div>
                      </div>
                      <div className={`mixed-face ${s.backPage === null ? 'is-blank' : ''}`}>
                        <div className="mixed-face-label">Back</div>
                        {s.backPage !== null ? (
                          thumbs[s.backPage] ? (
                            <img src={thumbs[s.backPage]} alt={`Page ${s.backPage}`} />
                          ) : (
                            <div className="mixed-face-box">P{s.backPage}</div>
                          )
                        ) : (
                          <div className="mixed-face-blank">Blank Backing</div>
                        )}
                        <div className="mixed-face-cap">
                          {s.backPage !== null ? `Page ${s.backPage}` : 'Blank (Inserted)'}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <div className="muted" style={{ fontSize: 12 }}>
            {plan.isMixed
              ? `Mixed mode active: ${plan.singleSidedPages} single + ${plan.doubleSidedPages} double = ${plan.physicalSheetsPerCopy} sheet(s)/copy (${plan.blankBackingSides} blank back${plan.blankBackingSides === 1 ? '' : 's'}).`
              : plan.hasDuplex
                ? `All ${plan.doubleSidedPages} selected page(s) double-sided (${plan.physicalSheetsPerCopy} sheet(s)/copy).`
                : `All ${plan.singleSidedPages} selected page(s) single-sided (${plan.physicalSheetsPerCopy} sheet(s)/copy).`}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSave}>
              Save Page Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
