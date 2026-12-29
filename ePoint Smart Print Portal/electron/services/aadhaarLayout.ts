import type { AadhaarCardPairInput, CardPaperSize, PrintSides } from '../types';

export interface CardPaperSpec {
  id: CardPaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
}

export interface CardLayoutSlot {
  cardId: string;
  cardOrder: number; // 1-based card index
  cardLabel: string;
  side: 'front' | 'back';
  dataUrl: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface CardLayoutPage {
  pageNumber: number;
  label: string;
  sheetIndex: number;
  sheetFace: 'combined' | 'front' | 'back';
  slots: CardLayoutSlot[];
}

export interface CardLayoutPlan {
  paperSize: CardPaperSize;
  paperSpec: CardPaperSpec;
  paperWidthMm: number;
  paperHeightMm: number;
  printSides: PrintSides;
  cardWidthMm: number;
  cardHeightMm: number;
  gapMm: number;
  rowGapMm: number;
  marginTopMm: number;
  marginLeftMm: number;
  cardCount: number;
  pageCount: number;
  cardsPerSheet: number;
  pages: CardLayoutPage[];
}

// Physical smart card dimensions matching assets/aadhar.html (85 × 55 mm)
export const AADHAAR_CARD_WIDTH_MM = 85;
export const AADHAAR_CARD_HEIGHT_MM = 55;

// Exact e-Aadhaar PDF crop coordinates (in mm on 210 × 297 mm A4 page) preserved from assets/aadhar.html
export const AADHAAR_PDF_REF = {
  pageWidthMm: 210,
  pageHeightMm: 297,
  cropTopMm: 215,
  cropBottomMm: 21.8,
  frontLeftMm: 19.5,
  frontRightMm: 106.4,
  backLeftMm: 106.6,
  backRightMm: 19.5,
};

export const CARD_PAPER_SPECS: Record<CardPaperSize, CardPaperSpec> = {
  A4: {
    id: 'A4',
    label: 'A4 (210 × 297 mm)',
    widthMm: 210,
    heightMm: 297,
  },
  '4R': {
    id: '4R',
    label: '4R (4 × 6 in · 101.6 × 152.4 mm)',
    widthMm: 101.6,
    heightMm: 152.4,
  },
};

export function buildAadhaarLayout(
  paperSize: CardPaperSize,
  printSides: PrintSides,
  cards: AadhaarCardPairInput[]
): CardLayoutPlan {
  const paperSpec = CARD_PAPER_SPECS[paperSize];
  const paperW = paperSpec.widthMm;
  const paperH = paperSpec.heightMm;
  const cardW = AADHAAR_CARD_WIDTH_MM;
  const cardH = AADHAAR_CARD_HEIGHT_MM;

  const usableCards = cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
  const pages: CardLayoutPage[] = [];

  if (paperSize === 'A4' && printSides === 'single') {
    // Side-by-side Front + 2.5 mm gap + Back centered horizontally (exact match to assets/aadhar.html)
    const gapMm = 2.5;
    const rowGapMm = 6;
    const marginTopMm = 6;
    const totalRowW = cardW * 2 + gapMm; // 172.5 mm
    const marginLeftMm = (paperW - totalRowW) / 2; // 18.75 mm
    const cardsPerSheet = 4; // 4×55 + 3×6 + 2×6 = 250 mm <= 297 mm

    for (let i = 0; i < usableCards.length; i += cardsPerSheet) {
      const chunk = usableCards.slice(i, i + cardsPerSheet);
      const sheetIdx = Math.floor(i / cardsPerSheet) + 1;
      const slots: CardLayoutSlot[] = [];

      chunk.forEach((card, r) => {
        const yMm = marginTopMm + r * (cardH + rowGapMm);
        const order = i + r + 1;
        if (card.frontDataUrl) {
          slots.push({
            cardId: card.id,
            cardOrder: order,
            cardLabel: card.label,
            side: 'front',
            dataUrl: card.frontDataUrl,
            xMm: marginLeftMm,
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
            xMm: marginLeftMm + cardW + gapMm,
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
      cardWidthMm: cardW,
      cardHeightMm: cardH,
      gapMm,
      rowGapMm,
      marginTopMm,
      marginLeftMm,
      cardCount: usableCards.length,
      pageCount: pages.length,
      cardsPerSheet,
      pages,
    };
  }

  if (paperSize === 'A4' && printSides === 'duplex') {
    // 2 cols × 4 rows = 8 cards per duplex sheet!
    // Front page: normal column order; Back page: horizontally mirrored (backX = paperW - frontX - cardW)
    // so long-edge duplex printing registers every card's Front & Back directly behind each other.
    const cols = 2;
    const rows = 4;
    const gapMm = 6;
    const rowGapMm = 6;
    const gridW = cols * cardW + (cols - 1) * gapMm; // 176 mm
    const marginLeftMm = (paperW - gridW) / 2; // 17 mm
    const marginTopMm = 10;
    const cardsPerSheet = cols * rows;

    for (let i = 0; i < usableCards.length; i += cardsPerSheet) {
      const chunk = usableCards.slice(i, i + cardsPerSheet);
      const sheetIdx = Math.floor(i / cardsPerSheet) + 1;
      const frontSlots: CardLayoutSlot[] = [];
      const backSlots: CardLayoutSlot[] = [];

      chunk.forEach((card, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const frontX = marginLeftMm + col * (cardW + gapMm);
        const backX = paperW - (frontX + cardW);
        const yMm = marginTopMm + row * (cardH + rowGapMm);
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
      cardWidthMm: cardW,
      cardHeightMm: cardH,
      gapMm,
      rowGapMm,
      marginTopMm,
      marginLeftMm,
      cardCount: usableCards.length,
      pageCount: pages.length,
      cardsPerSheet,
      pages,
    };
  }

  if (paperSize === '4R' && printSides === 'single') {
    // Stacked Front on top + Back below (1 complete card per 4R photo sheet, safe margins)
    const marginLeftMm = (paperW - cardW) / 2; // 8.3 mm
    const rowGapMm = 10;
    const totalH = cardH * 2 + rowGapMm; // 120 mm
    const marginTopMm = (paperH - totalH) / 2; // 16.2 mm

    usableCards.forEach((card, idx) => {
      const slots: CardLayoutSlot[] = [];
      if (card.frontDataUrl) {
        slots.push({
          cardId: card.id,
          cardOrder: idx + 1,
          cardLabel: card.label,
          side: 'front',
          dataUrl: card.frontDataUrl,
          xMm: marginLeftMm,
          yMm: marginTopMm,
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
          xMm: marginLeftMm,
          yMm: marginTopMm + cardH + rowGapMm,
          widthMm: cardW,
          heightMm: cardH,
        });
      }
      pages.push({
        pageNumber: pages.length + 1,
        label: `${card.label} (4R Front & Back)`,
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
      cardWidthMm: cardW,
      cardHeightMm: cardH,
      gapMm: 0,
      rowGapMm,
      marginTopMm,
      marginLeftMm,
      cardCount: usableCards.length,
      pageCount: pages.length,
      cardsPerSheet: 1,
      pages,
    };
  }

  // 4R Duplex: 1 col × 2 rows = 2 cards per duplex sheet (symmetric X -> automatic alignment)
  const marginLeftMm = (paperW - cardW) / 2; // 8.3 mm
  const rowGapMm = 10;
  const totalH = cardH * 2 + rowGapMm; // 120 mm
  const marginTopMm = (paperH - totalH) / 2; // 16.2 mm
  const cardsPerSheet = 2;

  for (let i = 0; i < usableCards.length; i += cardsPerSheet) {
    const chunk = usableCards.slice(i, i + cardsPerSheet);
    const sheetIdx = Math.floor(i / cardsPerSheet) + 1;
    const frontSlots: CardLayoutSlot[] = [];
    const backSlots: CardLayoutSlot[] = [];

    chunk.forEach((card, r) => {
      const yMm = marginTopMm + r * (cardH + rowGapMm);
      const order = i + r + 1;
      if (card.frontDataUrl) {
        frontSlots.push({
          cardId: card.id,
          cardOrder: order,
          cardLabel: card.label,
          side: 'front',
          dataUrl: card.frontDataUrl,
          xMm: marginLeftMm,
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
          xMm: marginLeftMm,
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
      label: `Sheet ${sheetIdx} · Back Side (Long-Edge Duplex)`,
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
    cardWidthMm: cardW,
    cardHeightMm: cardH,
    gapMm: 0,
    rowGapMm,
    marginTopMm,
    marginLeftMm,
    cardCount: usableCards.length,
    pageCount: pages.length,
    cardsPerSheet,
    pages,
  };
}
