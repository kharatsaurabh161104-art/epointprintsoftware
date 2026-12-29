import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { loadPdfDocument, renderPdfPageToDataUrl } from '../utils/pdfPreview';

interface PdfPreviewModalProps {
  filePath: string | null;
  fileName: string;
  initialPage?: number;
  onClose: () => void;
}

export const PdfPreviewModal: React.FC<PdfPreviewModalProps> = ({
  filePath,
  fileName,
  initialPage = 1,
  onClose,
}) => {
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [zoom, setZoom] = useState(1);
  const [pageImg, setPageImg] = useState<string>('');
  const [thumbs, setThumbs] = useState<Array<{ page: number; url: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCurrentPage(initialPage);
    setThumbs([]);

    void (async () => {
      try {
        const doc = await loadPdfDocument(filePath);
        if (cancelled) return;
        setPageCount(doc.numPages);
        const startPage = Math.max(1, Math.min(doc.numPages, initialPage));
        setCurrentPage(startPage);

        // Render thumbnails progressively (cap first 40 thumbnails for huge PDFs to keep RAM crisp)
        const maxThumbs = Math.min(doc.numPages, 40);
        for (let p = 1; p <= maxThumbs; p++) {
          if (cancelled) return;
          const url = await renderPdfPageToDataUrl(filePath, p, 120);
          if (cancelled) return;
          setThumbs((prev) => [...prev, { page: p, url }]);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to preview PDF inside the app.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filePath, initialPage]);

  useEffect(() => {
    if (!filePath || pageCount <= 0) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const targetWidth = Math.round(760 * zoom);
        const url = await renderPdfPageToDataUrl(filePath, currentPage, targetWidth);
        if (!cancelled) setPageImg(url);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render page.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filePath, currentPage, zoom, pageCount]);

  if (!filePath) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h3 className="modal-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              PDF Preview · {fileName}
            </h3>
            <div className="muted" style={{ fontSize: 12 }}>
              In-app PDF.js viewer (never launches external programs)
            </div>
          </div>

          <div className="row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={15} />
            </button>
            <span style={{ fontSize: 12.5, fontWeight: 600, minWidth: 82, textAlign: 'center' }}>
              Page {currentPage} / {pageCount || '—'}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage >= pageCount}
              onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
            >
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            >
              <ZoomOut size={15} />
            </button>
            <span style={{ fontSize: 12, fontWeight: 600, minWidth: 42, textAlign: 'center' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={zoom >= 2}
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
            >
              <ZoomIn size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="viewer-layout">
          <div className="viewer-thumbs">
            {thumbs.map((t) => (
              <button
                key={t.page}
                type="button"
                className={`viewer-thumb-btn ${t.page === currentPage ? 'active' : ''}`}
                onClick={() => setCurrentPage(t.page)}
              >
                <img src={t.url} alt={`Page ${t.page}`} />
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  {t.page}
                </span>
              </button>
            ))}
            {pageCount > 40 && (
              <div className="muted" style={{ fontSize: 11, textAlign: 'center', padding: 6 }}>
                Use Next/Prev for pages 41–{pageCount}
              </div>
            )}
          </div>

          <div className="viewer-canvas-wrap">
            {error ? (
              <div className="alert alert-danger" style={{ maxWidth: 480 }}>
                {error}
              </div>
            ) : loading && !pageImg ? (
              <div className="row" style={{ color: 'var(--text-secondary)', marginTop: 80 }}>
                <Loader2 size={20} className="spin" /> Rendering PDF page...
              </div>
            ) : (
              pageImg && (
                <img
                  src={pageImg}
                  alt={`Page ${currentPage}`}
                  style={{ width: Math.round(740 * zoom), opacity: loading ? 0.7 : 1 }}
                />
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
