import React from 'react';
import type { DuplexBinding, ImageQueueItem, PrintSides } from '../types';

interface SheetSequencePreviewProps {
  images: ImageQueueItem[];
  printSides: PrintSides;
  duplexBinding: DuplexBinding;
}

export const SheetSequencePreview: React.FC<SheetSequencePreviewProps> = ({
  images,
  printSides,
  duplexBinding,
}) => {
  if (images.length === 0) {
    return (
      <div className="muted" style={{ fontSize: 12.5, padding: '12px 0', textAlign: 'center' }}>
        Add images to preview the exact sheet-by-sheet print sequence.
      </div>
    );
  }

  const sheets: Array<{ sheetNo: number; front: ImageQueueItem; back?: ImageQueueItem }> = [];
  if (printSides === 'duplex') {
    for (let i = 0; i < images.length; i += 2) {
      sheets.push({
        sheetNo: Math.floor(i / 2) + 1,
        front: images[i],
        back: images[i + 1],
      });
    }
  } else {
    images.forEach((img, idx) => {
      sheets.push({ sheetNo: idx + 1, front: img });
    });
  }

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
        <span>
          <strong>{images.length}</strong> image{images.length === 1 ? '' : 's'} →{' '}
          <strong>{sheets.length}</strong> physical sheet{sheets.length === 1 ? '' : 's'}
        </span>
        <span className="badge badge-info">
          {printSides === 'duplex'
            ? `Duplex · ${duplexBinding === 'short_edge' ? 'Short Edge' : 'Long Edge'}`
            : 'Single Side'}
        </span>
      </div>

      <div className="sheet-list">
        {sheets.map((s) => (
          <div key={s.sheetNo} className="sheet-row">
            <div className="sheet-row-title">
              <span>Sheet {s.sheetNo}</span>
              <span className="muted" style={{ fontWeight: 500 }}>
                {printSides === 'duplex' ? 'Front & Back' : '1 Image / Sheet'}
              </span>
            </div>
            <div className={`sheet-sides ${printSides === 'single' ? 'single' : ''}`}>
              <div className="sheet-face">
                <img
                  src={s.front.thumbnailDataUrl}
                  alt={s.front.fileName}
                  className={s.front.hasAlpha ? 'checker-bg' : undefined}
                />
                <div className="sheet-face-info">
                  <div className="sheet-face-label">
                    {printSides === 'duplex' ? 'Front' : 'Page'} #{printSides === 'duplex' ? (s.sheetNo - 1) * 2 + 1 : s.sheetNo}
                  </div>
                  <div className="sheet-face-name" title={s.front.fileName}>
                    {s.front.fileName}
                  </div>
                </div>
              </div>

              {printSides === 'duplex' &&
                (s.back ? (
                  <div className="sheet-face">
                    <img
                      src={s.back.thumbnailDataUrl}
                      alt={s.back.fileName}
                      className={s.back.hasAlpha ? 'checker-bg' : undefined}
                    />
                    <div className="sheet-face-info">
                      <div className="sheet-face-label">Back #{(s.sheetNo - 1) * 2 + 2}</div>
                      <div className="sheet-face-name" title={s.back.fileName}>
                        {s.back.fileName}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="sheet-face blank">Blank back side</div>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
