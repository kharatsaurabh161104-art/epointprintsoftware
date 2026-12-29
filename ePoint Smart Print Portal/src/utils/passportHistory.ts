import type { PassportHistoryRecord, PassportTheme } from '../types';

export const PASSPORT_THEME_KEY = 'epoint_passport_theme';
export const PASSPORT_HISTORY_KEY = 'epoint_passport_history';

// Legacy Onpoint keys migrated safely once without storing original photographs
const LEGACY_THEME_KEY = 'op_theme';
const LEGACY_HISTORY_KEY = 'op_history';

const MAX_HISTORY_RECORDS = 150;

export function loadPassportTheme(): PassportTheme {
  try {
    const saved = localStorage.getItem(PASSPORT_THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;

    const legacy = localStorage.getItem(LEGACY_THEME_KEY);
    if (legacy === 'light' || legacy === 'dark') {
      localStorage.setItem(PASSPORT_THEME_KEY, legacy);
      localStorage.removeItem(LEGACY_THEME_KEY);
      return legacy;
    }
  } catch {
    // ignore storage errors
  }
  return 'light';
}

export function savePassportTheme(theme: PassportTheme): void {
  try {
    localStorage.setItem(PASSPORT_THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

interface LegacyHistoryEntry {
  id?: number | string;
  size?: string;
  date?: string;
}

function migrateLegacyHistoryIfNeeded(): PassportHistoryRecord[] | null {
  try {
    const rawLegacy = localStorage.getItem(LEGACY_HISTORY_KEY);
    if (!rawLegacy) return null;
    const parsed = JSON.parse(rawLegacy);
    if (!Array.isArray(parsed)) return null;

    const migrated: PassportHistoryRecord[] = parsed
      .slice(0, MAX_HISTORY_RECORDS)
      .map((entry: LegacyHistoryEntry, idx) => {
        const rawSize = typeof entry.size === 'string' ? entry.size : 'Passport Photo';
        const copyMatch = rawSize.match(/(\d+)\s*cop/i);
        const totalOut = copyMatch ? Number.parseInt(copyMatch[1], 10) : 1;
        const parsedDate = entry.date ? new Date(entry.date) : new Date();
        return {
          id: `migrated-${entry.id ?? idx}`,
          dateTime: Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString(),
          photoSize: rawSize.replace(/\s*—\s*\d+\s*copies/i, '').trim() || rawSize,
          paperSize: rawSize.toLowerCase().includes('pan card') ? 'Single JPG' : 'A4',
          uploadedPhotos: 1,
          totalOutputPhotos: Number.isFinite(totalOut) && totalOut > 0 ? totalOut : 1,
          pages: 1,
          outputType: rawSize.toLowerCase().includes('jpeg') || rawSize.toLowerCase().includes('pan')
            ? 'JPEG'
            : 'PDF',
          status: 'Completed (Migrated)',
        };
      });

    localStorage.setItem(PASSPORT_HISTORY_KEY, JSON.stringify(migrated));
    localStorage.removeItem(LEGACY_HISTORY_KEY);
    return migrated;
  } catch {
    return null;
  }
}

export function loadPassportHistory(): PassportHistoryRecord[] {
  try {
    const raw = localStorage.getItem(PASSPORT_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as PassportHistoryRecord[];
      }
    }
    const migrated = migrateLegacyHistoryIfNeeded();
    return migrated ?? [];
  } catch {
    return [];
  }
}

export function savePassportHistory(entries: PassportHistoryRecord[]): void {
  try {
    localStorage.setItem(PASSPORT_HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_RECORDS)));
  } catch {
    // trim oldest entries if quota is tight
    const trimmed = entries.slice(0, 25);
    try {
      localStorage.setItem(PASSPORT_HISTORY_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function addPassportHistoryEntry(
  entry: Omit<PassportHistoryRecord, 'id' | 'dateTime'>
): PassportHistoryRecord[] {
  const existing = loadPassportHistory();
  const record: PassportHistoryRecord = {
    ...entry,
    id: `pp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    dateTime: new Date().toISOString(),
  };
  const updated = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
  savePassportHistory(updated);
  return updated;
}

export function deletePassportHistoryEntry(id: string): PassportHistoryRecord[] {
  const updated = loadPassportHistory().filter((r) => r.id !== id);
  savePassportHistory(updated);
  return updated;
}

export function clearPassportHistory(): PassportHistoryRecord[] {
  savePassportHistory([]);
  return [];
}
