export interface PageRangeResult {
  ok: boolean;
  pages: number[];
  error?: string;
}

export function parsePageRangeClient(input: string, totalPages: number): PageRangeResult {
  const raw = (input ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') {
    return {
      ok: true,
      pages: Array.from({ length: Math.max(0, totalPages) }, (_, i) => i + 1),
    };
  }
  if (totalPages <= 0) {
    return { ok: false, pages: [], error: 'PDF page count is unavailable.' };
  }

  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return { ok: false, pages: [], error: 'Enter pages such as 1-3, 5, 8.' };
  }

  const set = new Set<number>();
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      const p = Number.parseInt(tok, 10);
      if (p < 1 || p > totalPages) {
        return { ok: false, pages: [], error: `Page ${p} is out of range (1–${totalPages}).` };
      }
      set.add(p);
      continue;
    }
    const m = tok.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!m) {
      return { ok: false, pages: [], error: `Invalid token "${tok}". Use format like 1-3, 5.` };
    }
    const start = Number.parseInt(m[1], 10);
    const end = Number.parseInt(m[2], 10);
    if (start < 1 || end > totalPages || start > end) {
      return { ok: false, pages: [], error: `Range "${tok}" is invalid for ${totalPages} pages.` };
    }
    for (let p = start; p <= end; p++) set.add(p);
  }

  const pages = Array.from(set).sort((a, b) => a - b);
  return pages.length > 0
    ? { ok: true, pages }
    : { ok: false, pages: [], error: 'No pages selected.' };
}
