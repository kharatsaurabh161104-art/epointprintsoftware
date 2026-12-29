import { useCallback, useEffect, useState } from 'react';
import type { PrinterInfo } from '../types';

export function usePrinters() {
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [defaultPrinter, setDefaultPrinter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.epoint.listPrinters();
      setPrinters(res.printers ?? []);
      setDefaultPrinter(res.defaultPrinter ?? '');
      setLastRefreshed(new Date());
      return res.printers ?? [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to detect Windows printers.';
      setError(msg);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const getPrinterByName = useCallback(
    (name: string): PrinterInfo | undefined =>
      printers.find((p) => p.name.toLowerCase() === (name || '').toLowerCase()),
    [printers]
  );

  const pickBestDefault = useCallback(
    (preferred?: string): string => {
      if (preferred && printers.some((p) => p.name === preferred)) {
        return preferred;
      }
      if (defaultPrinter) {
        const def = printers.find((p) => p.name === defaultPrinter);
        if (def && !def.isOffline && !def.isVirtual) return def.name;
      }
      const readyPhysical = printers.find((p) => !p.isOffline && !p.isVirtual && !p.isInError);
      if (readyPhysical) return readyPhysical.name;
      if (defaultPrinter && printers.some((p) => p.name === defaultPrinter)) return defaultPrinter;
      return printers[0]?.name ?? '';
    },
    [printers, defaultPrinter]
  );

  return {
    printers,
    defaultPrinter,
    loading,
    error,
    lastRefreshed,
    refresh,
    getPrinterByName,
    pickBestDefault,
  };
}
