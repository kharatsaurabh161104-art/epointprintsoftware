import { useCallback, useEffect, useState } from 'react';
import type { PrintJobRecord } from '../types';

export function usePrintQueue() {
  const [jobs, setJobs] = useState<PrintJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadQueue = useCallback(async () => {
    try {
      const list = await window.epoint.getQueue();
      setJobs(list);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshQueue = useCallback(async () => {
    setRefreshing(true);
    try {
      const list = await window.epoint.refreshQueue();
      setJobs(list);
      return list;
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
    const unsub = window.epoint.onQueueUpdated((updated) => {
      setJobs(updated);
      setLoading(false);
    });
    return unsub;
  }, [loadQueue]);

  const activeCount = jobs.filter(
    (j) => j.status === 'waiting' || j.status === 'processing' || j.status === 'submitted'
  ).length;

  return { jobs, activeCount, loading, refreshing, loadQueue, refreshQueue };
}
