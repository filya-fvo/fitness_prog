import { useEffect, useState } from "react";

import { fetchDailyMetricsRange, type DailyMetric, type DailyMetricRange } from "@/api/dailyMetrics";
import type { ProgressDashboard } from "@/api/progressDashboard";
import { subscribeReadCacheUpdates } from "@/lib/readCacheUpdates";
import { useUserStore } from "@/store/userStore";
import { toUserMessage } from "@/utils/errors";

type SleepRead = {
  key: string;
  days: DailyMetric[] | null;
  error: string | null;
};

export function useRecoverySleep(dashboard: ProgressDashboard | null, recentMetrics?: DailyMetricRange) {
  const owner = useUserStore((state) => state.user?.id);
  const start = dashboard?.period_start;
  const end = dashboard?.period_end;
  const period = dashboard?.period_days;
  const covered = recentMetrics && start && end && recentMetrics.start <= start && recentMetrics.end >= end;
  const key = owner && start && end && period && !covered && dashboard?.weeks.length
    ? `${owner}:${start}:${end}:${period}`
    : null;
  const [read, setRead] = useState<SleepRead | null>(null);

  useEffect(() => {
    if (!key || !start || !end || !period) return;
    const requestKey = key;
    let active = true;
    let request = 0;
    async function load() {
      const current = ++request;
      try {
        const range = await fetchDailyMetricsRange({ days: period, end, readPolicy: "cache" });
        if (range.start !== start || range.end !== end) {
          throw new Error("Сон за выбранный период недоступен");
        }
        if (active && current === request) setRead({ key: requestKey, days: range.days, error: null });
      } catch (reason) {
        if (active && current === request) {
          setRead({ key: requestKey, days: null, error: toUserMessage(reason, "Не удалось загрузить сон за выбранный период") });
        }
      }
    }
    const unsubscribe = subscribeReadCacheUpdates(owner, ["/metrics/range"], () => { void load(); });
    void load();
    return () => { active = false; unsubscribe(); };
  }, [key, owner, start, end, period]);

  if (covered) return { days: recentMetrics.days, error: null, loading: false };
  const current = key && read?.key === key ? read : null;
  return { days: current?.days, error: current?.error, loading: Boolean(key && !current) };
}
