import type { DailyMetric } from "@/api/dailyMetrics";
import type { ProgressDashboard } from "@/api/progressDashboard";

type DashboardWeek = ProgressDashboard["weeks"][number];

export type RecoveryLoadRow = {
  weekStart: string;
  volumeKg: number;
  sleepMinutes: number | null;
  sleepDays: number;
  eligibleDays: number;
};

export function pairWeeklyLoadAndSleep(
  weeks: DashboardWeek[],
  days: DailyMetric[],
  period: Pick<ProgressDashboard, "period_start" | "period_end">,
): RecoveryLoadRow[] {
  return weeks.map((week) => {
    const start = week.week_start < period.period_start ? period.period_start : week.week_start;
    const end = week.week_end > period.period_end ? period.period_end : week.week_end;
    const observed = days.filter((day) =>
      day.date >= start && day.date <= end,
    ).flatMap((day) =>
      day.sleep_minutes != null && Number.isFinite(day.sleep_minutes) ? [day.sleep_minutes] : [],
    );
    return {
      weekStart: week.week_start,
      volumeKg: week.volume_kg,
      sleepMinutes: observed.length
        ? Math.round(observed.reduce((sum, minutes) => sum + minutes, 0) / observed.length)
        : null,
      sleepDays: observed.length,
      eligibleDays: Math.max(0, (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1),
    };
  });
}
