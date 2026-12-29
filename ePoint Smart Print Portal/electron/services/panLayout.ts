import type { CardPaperSize, PanCardPairInput, PanCardSizeMode, PrintSides } from '../types';

export interface PanPaperSpec {
  id: CardPaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
  defaultMarginMm: number;
  defaultGapMm: number;
}

export interface PanLayoutSlot {
  cardId: string;
  cardOrder: number;
  cardLabel: string;
  side: 'front' | 'back';
  dataUrl: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface PanLayoutPage {
  pageNumber: number;
  label: string;
  sheetIndex: number;
  sheetFace: 'combined' | 'front' | 'back';
  slots: PanLayoutSlot[];
}

export interface PanLayoutPlan {
  paperSize: CardPaperSize;
  paperSpec: PanPaperSpec;
  paperWidthMm: number;
  paperHeightMm: number;
  printSides: PrintSides;
  cardSizeMode: PanCardSizeMode;
  cardWidthMm: number;
  cardHeightMm: number;
  marginMm: number;
  gapMm: number;
  rowGapMm: number;
  cardCount: number;
  pageCount: number;
  cardsPerSheet: number;
  pages: PanLayoutPage[];
}

// ISO/IEC 7810 ID-1 / CR80 physical card size (matches NSDL e-PAN exact 1.586 aspect ratio)
export const PAN_CR80_WIDTH_MM = 85.6;
export const PAN_CR80_HEIGHT_MM = 53.98;

// Default measured card dimensions from real NSDL e-PAN sample (fallback when using 'original' mode without per-card metadata)
export const PAN_NSDL_DEFAULT_WIDTH_MM = 82.5;
export const PAN_NSDL_DEFAULT_HEIGHT_MM = 51.85;

export const PAN_PAPER_SPECS: Record<CardPaperSize, PanPaperSpec> = {
  A4: {
    id: 'A4',
    label: 'A4 (210 × 297 mm)',
    widthMm: 210,
    heightMm: 297,
    defaultMarginMm: 8,
    defaultGapMm: 5,
  },
  '4R': {
    id: '4R',
    label: '4R (4 × 6 in · 101.6 × 152.4 mm)',
    widthMm: 101.6,
    heightMm: 152.4,
    defaultMarginMm: 5,
    defaultGapMm: 8,
  },
};

export function resolvePanCardDimsMm(
  cardSizeMode: PanCardSizeMode,
  cards: PanCardPairInput[]
): { widthMm: number; heightMm: number } {
  if (cardSizeMode === 'cr80') {
    return { widthMm: PAN_CR80_WIDTH_MM, heightMm: PAN_CR80_HEIGHT_MM };
  }
  const ref = cards.find((c) => c.frontWidthMm && c.frontHeightMm && c.frontWidthMm > 40 && c.frontHeightMm > 25);
  if (ref && ref.frontWidthMm && ref.frontHeightMm) {
    // Clamp softly to plausible ID card physical size so unusual scans never overflow paper
    const w = Math.max(55, Math.min(92, ref.frontWidthMm));
    const h = Math.max(35, Math.min(62, ref.frontHeightMm));
    return { widthMm: +w.toFixed(2), heightMm: +h.toFixed(2) };
  }
  return { widthMm: PAN_NSDL_DEFAULT_WIDTH_MM, heightMm: PAN_NSDL_DEFAULT_HEIGHT_MM };
}

export function buildPanLayout(
  paperSize: CardPaperSize,
  printSides: PrintSides,
  cardSizeMode: PanCardSizeMode,
  cards: PanCardPairInput[],
  marginMmOverride?: number,
  gapMmOverride?: number
): PanLayoutPlan {
  const paperSpec = PAN_PAPER_SPECS[paperSize];
  const paperW = paperSpec.widthMm;
  const paperH = paperSpec.heightMm;
  const usableCards = cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
  const { widthMm: cardW, heightMm: cardH } = resolvePanCardDimsMm(cardSizeMode, usableCards);

  const marginMm =
    marginMmOverride !== undefined && Number.isFinite(marginMmOverride)
      ? Math.max(2, Math.min(25, marginMmOverride))
      : paperSpec.defaultMarginMm;
  const gapMm =
    gapMmOverride !== undefined && Number.isFinite(gapMmOverride)
      ? Math.max(0, Math.min(25, gapMmOverride))
      : paperSpec.defaultGapMm;

  const printableW = Math.max(cardW, paperW - marginMm * 2);
  const printableH = Math.max(cardH, paperH - marginMm * 2);
  const pages: PanLayoutPage[] = [];

  if (printSides === 'single') {
    const canFitPairRow = cardW * 2 + gapMm <= printableW + 1e-4;
    if (canFitPairRow) {
      // Side-by-side Front + Back per row (A4: up to 4-5 rows depending on margin/gap)
      const rowGapMm = Math.max(gapMm, 3);
      const rows = Math.max(1, Math.floor((printableH + rowGapMm + 1e-4) / (cardH + rowGapMm)));
      const totalRowW = cardW * 2 + gapMm;
      const startX = Math.max(marginMm, (paperW - totalRowW) / 2);

      for (let i = 0; i < usableCards.length; i += rows) {
        const chunk = usableCards.slice(i, i + rows);
        const sheetIdx = Math.floor(i / rows) + 1;
        const slots: PanLayoutSlot[] = [];
        chunk.forEach((card, r) => {
          const yMm = marginMm + r * (cardH + rowGapMm);
          const order = i + r + 1;
          if (card.frontDataUrl) {
            slots.push({
              cardId: card.id,
              cardOrder: order,
              cardLabel: card.label,
              side: 'front',
              dataUrl: card.frontDataUrl,
              xMm: startX,
              yMm,
              widthMm: cardW,
              heightMm: cardH,
            });
          }
          if (card.backDataUrl) {
            slots.push({
              cardId: card.id,
              cardOrder: order,
              cardLabel: card.label,
              side: 'back',
              dataUrl: card.backDataUrl,
              xMm: startX + cardW + gapMm,
              yMm,
              widthMm: cardW,
              heightMm: cardH,
            });
          }
        });
        pages.push({
          pageNumber: pages.length + 1,
          label: `Sheet ${sheetIdx} (Front & Back Side-by-Side)`,
          sheetIndex: sheetIdx,
          sheetFace: 'combined',
          slots,
        });
      }

      return {
        paperSize,
        paperSpec,
        paperWidthMm: paperW,
        paperHeightMm: paperH,
        printSides,
        cardSizeMode,
        cardWidthMm: cardW,
        cardHeightMm: cardH,
        marginMm,
        gapMm,
        rowGapMm,
        cardCount: usableCards.length,
        pageCount: pages.length,
        cardsPerSheet: rows,
        pages,
      };
    }

    // Stacked Front on top + Back below (4R photo paper: 1 complete PAN card per sheet)
    const rowGapMm = Math.max(gapMm, 4);
    const startX = Math.max(0, (paperW - cardW) / 2);
    const totalH = cardH * 2 + rowGapMm;
    const startY = totalH <= paperH ? (paperH - totalH) / 2 : marginMm;

    usableCards.forEach((card, idx) => {
      const slots: PanLayoutSlot[] = [];
      if (card.frontDataUrl) {
        slots.push({
          cardId: card.id,
          cardOrder: idx + 1,
          cardLabel: card.label,
          side: 'front',
          dataUrl: card.frontDataUrl,
          xMm: startX,
          yMm: startY,
          widthMm: cardW,
          heightMm: cardH,
        });
      }
      if (card.backDataUrl) {
        slots.push({
          cardId: card.id,
          cardOrder: idx + 1,
          cardLabel: card.label,
          side: 'back',
          dataUrl: card.backDataUrl,
          xMm: startX,
          yMm: startY + cardH + rowGapMm,
          widthMm: cardW,
          heightMm: cardH,
        });
      }
      pages.push({
        pageNumber: pages.length + 1,
        label: `${card.label} (${paperSize} Front & Back)`,
        sheetIndex: idx + 1,
        sheetFace: 'combined',
        slots,
      });
    });

    return {
      paperSize,
      paperSpec,
      paperWidthMm: paperW,
      paperHeightMm: paperH,
      printSides,
      cardSizeMode,
      cardWidthMm: cardW,
      cardHeightMm: cardH,
      marginMm,
      gapMm: 0,
      rowGapMm,
      cardCount: usableCards.length,
      pageCount: pages.length,
      cardsPerSheet: 1,
      pages,
    };
  }

  // Duplex (Long-Edge): exact horizontal mirror backX = paperW - (frontX + cardW)
  const cols = Math.max(1, Math.floor((printableW + gapMm + 1e-4) / (cardW + gapMm)));
  const rowGapMm = Math.max(gapMm, 4);
  const rows = Math.max(1, Math.floor((printableH + rowGapMm + 1e-4) / (cardH + rowGapMm)));
  const gridW = cols * cardW + (cols - 1) * gapMm;
  const gridH = rows * cardH + (rows - 1) * rowGapMm;
  const startX = Math.max(0, (paperW - gridW) / 2);
  const startY = cols === 1 && gridH <= paperH ? (paperH - gridH) / 2 : marginMm;
  const cardsPerSheet = cols * rows;

  for (let i = 0; i < usableCards.length; i += cardsPerSheet) {
    const chunk = usableCards.slice(i, i + cardsPerSheet);
    const sheetIdx = Math.floor(i / cardsPerSheet) + 1;
    const frontSlots: PanLayoutSlot[] = [];
    const backSlots: PanLayoutSlot[] = [];

    chunk.forEach((card, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const frontX = startX + col * (cardW + gapMm);
      const backX = paperW - (frontX + cardW);
      const yMm = startY + row * (cardH + rowGapMm);
      const order = i + idx + 1;

      if (card.frontDataUrl) {
        frontSlots.push({
          cardId: card.id,
          cardOrder: order,
          cardLabel: card.label,
          side: 'front',
          dataUrl: card.frontDataUrl,
          xMm: frontX,
          yMm,
          widthMm: cardW,
          heightMm: cardH,
        });
      }
      if (card.backDataUrl) {
        backSlots.push({
          cardId: card.id,
          cardOrder: order,
          cardLabel: card.label,
          side: 'back',
          dataUrl: card.backDataUrl,
          xMm: backX,
          yMm,
          widthMm: cardW,
          heightMm: cardH,
        });
      }
    });

    pages.push({
      pageNumber: pages.length + 1,
      label: `Sheet ${sheetIdx} · Front Side`,
      sheetIndex: sheetIdx,
      sheetFace: 'front',
      slots: frontSlots,
    });
    pages.push({
      pageNumber: pages.length + 1,
      label: `Sheet ${sheetIdx} · Back Side (Long-Edge Mirrored)`,
      sheetIndex: sheetIdx,
      sheetFace: 'back',
      slots: backSlots,
    });
  }

  return {
    paperSize,
    paperSpec,
    paperWidthMm: paperW,
    paperHeightMm: paperH,
    printSides,
    cardSizeMode,
    cardWidthMm: cardW,
    cardHeightMm: cardH,
    marginMm,
    gapMm,
    rowGapMm,
    cardCount: usableCards.length,
    pageCount: pages.length,
    cardsPerSheet,
    pages,
  };
}
