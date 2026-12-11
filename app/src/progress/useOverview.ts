import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import type { Overview } from "../engine/progression";
import { learnSeries } from "../engine/titles";

/** The derived progression picture. Reloads when `refreshKey` changes and on demand. Only the newest request's answer is
 *  applied: an older one still in flight (for example started just before a save import) is dropped, so data from before
 *  a change can never arrive after it (V2-R5.6 review). */
export function useOverview(refreshKey: number) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const o = await api.progressOverview();
      if (mine !== seq.current) return;
      learnSeries(o); setOverview(o); setError(null);
    } catch (e) { if (mine === seq.current) setError(errText(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload, refreshKey]);
  return { overview, error, reload };
}
