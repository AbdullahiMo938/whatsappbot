import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import type { GeneralSettings } from '../lib/types';

/** Load an API path once (and again when `path` changes or reload() is called). */
export function useApiData<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) { setData(d); setError(null); }
    } catch (err) {
      if (n === seq.current) setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => { reload(); }, [reload]);
  return { data, setData, error, loading, reload };
}

let settingsCache: Promise<GeneralSettings> | null = null;
/** General settings rarely change; fetch them once per page load. */
export function useGeneralSettings() {
  const [settings, setSettings] = useState<GeneralSettings | null>(null);
  useEffect(() => {
    settingsCache ??= api<GeneralSettings>('/settings/general').catch((e) => { settingsCache = null; throw e; });
    settingsCache.then(setSettings).catch(() => {});
  }, []);
  return settings;
}
