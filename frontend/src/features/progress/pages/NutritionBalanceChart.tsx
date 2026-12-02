import { ChartDataTable } from "@/components/ui/ChartDataTable";
import type { NutritionBalanceDay, NutritionPeriodTotals } from "@/utils/progress";
import { StatusNotice } from "@/components/ui/StatusNotice";

type Props = {
  mode: "day" | "week";
  series: NutritionBalanceDay[];
  dailyTarget: number | null;
  periods: {
    day: NutritionPeriodTotals;
    week: NutritionPeriodTotals;
    month: NutritionPeriodTotals;
  } | null;
};

function fmtDelta(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const rounded = Math.round(n);
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function fmtKcal(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return String(Math.round(n));
}

function PeriodCard({ item }: { item: NutritionPeriodTotals }) {
  return (
    <div className="app-metric p-3">
      <p className="text-xs font-medium text-tg-text">{item.label}</p>
      <p className="text-xs text-tg-hint">{item.rangeLabel}</p>
      <p className="mt-1.5 text-lg font-semibold tabular-nums leading-none">
        {item.daysWithLogs ? <>{fmtKcal(item.eaten)}<span className="ml-0.5 text-xs font-normal text-tg-hint">ккал</span></> : "Нет записей"}
      </p>
      {item.daysCount > 1 ? <p className="mt-1 text-xs text-tg-hint">Записи за {item.daysWithLogs} из {item.daysCount} дн.</p> : null}
      {item.target != null ? <p className="mt-1 text-xs text-tg-hint">Цель {fmtKcal(item.target)} ккал</p> : null}
      {item.delta != null ? <p className="mt-0.5 text-xs font-semibold tabular-nums">
        {item.delta > 0
          ? `Выше цели на ${fmtKcal(item.delta)} ккал`
          : item.delta < 0
            ? `Ниже цели на ${fmtKcal(Math.abs(item.delta))} ккал`
            : "Совпадает с целью"}
      </p> : null}
    </div>
  );
}

export function NutritionBalanceChart({ mode, series, dailyTarget, periods }: Props) {
  const maxAbs = Math.max(
    1,
    ...series.filter((day) => day.hasLogs).map((day) => Math.abs(day.delta ?? 0)),
  );
  const dateIndices = [0, Math.floor((series.length - 1) / 2), series.length - 1].filter((index, position, all) => index >= 0 && all.indexOf(index) === position);

  return (
    <section className="nutrition-balance pt-2">
      <h2 className="text-sm font-semibold">Питание: калории</h2>
      <p className="mt-1 text-xs text-tg-hint">
        Три окна: сегодня, текущая неделя (с понедельника) и текущий месяц (с 1-го числа).
        Текущая цель: {dailyTarget != null ? `${Math.round(dailyTarget)} ккал в день` : "—"}.
      </p>

      {periods ? (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <PeriodCard item={periods.day} />
          <PeriodCard item={periods.week} />
          <PeriodCard item={periods.month} />
        </div>
      ) : null}

      {!series.some((day) => day.hasLogs) ? (
        <StatusNotice className="mt-4">Пока нет данных питания за период.</StatusNotice>
      ) : (
        <div className="mt-3">
          <p className="mb-3 text-xs text-tg-hint">
            {mode === "day"
              ? "Отклонение от дневной цели."
              : "Суммарное отклонение от цели по дням с записями."}
          </p>
          <p className="mb-2 text-xs text-tg-hint">Шкала баланса: −{Math.round(maxAbs)}…+{Math.round(maxAbs)} ккал</p>
          <div role="img" aria-label="Баланс калорий за период" className="relative flex h-40 items-stretch gap-1">
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--border-subtle)]" />
            {series.map((day) => {
              const delta = day.delta ?? 0;
              const height = Math.max(4, Math.round((Math.abs(delta) / maxAbs) * 48));
              const title = !day.hasLogs
                ? `${day.date}: нет записей`
                : day.target != null
                  ? `${day.date}: съедено ${Math.round(day.calories)} ккал, цель ${Math.round(day.target)} ккал, разница ${fmtDelta(day.delta)} ккал`
                  : `${day.date}: съедено ${Math.round(day.calories)} ккал`;
              return (
                <div
                  key={day.date}
                  className="relative flex flex-1 flex-col items-center"
                  title={title}
                >
                  <div className="flex h-full w-full flex-col">
                    <div className="flex flex-1 items-end justify-center">
                      {day.hasLogs && delta > 0 ? (
                        <div
                          className="relative w-full max-w-[18px] rounded-t bg-orange-400/85"
                          style={{ height: `${height}%` }}
                         />
                      ) : (
                        <div className="w-full max-w-[18px]" />
                      )}
                    </div>
                    <div className="flex flex-1 items-start justify-center">
                      {day.hasLogs && delta < 0 ? (
                        <div
                          className="relative w-full max-w-[18px] rounded-b bg-cyan-500/75"
                          style={{ height: `${height}%` }}
                         />
                      ) : !day.hasLogs ? (
                        <div className="diary-missing-marker mt-1 h-1 w-full max-w-[18px] rounded" />
                      ) : (
                        <div className="w-full max-w-[18px]" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between gap-2 text-xs text-tg-hint">{dateIndices.map((index) => <span key={index}>{series[index].date.slice(5).split("-").reverse().join(".")}</span>)}</div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-tg-hint">
            <span>
              <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-orange-400/85" />
              выше цели
            </span>
            <span>
              <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-cyan-500/75" />
              ниже цели
            </span>
            <span><span className="diary-missing-marker mr-1 inline-block h-1 w-2 rounded" />нет записи</span>
            <span>линия — цель (0)</span>
          </div>
        </div>
      )}
      <ChartDataTable caption="Калории за период" columns={["Дата", "Съедено, ккал", "Цель, ккал", "Баланс, ккал"]}
        rows={series.map((day) => ({ key: day.date, cells: [day.date, day.hasLogs ? day.calories : "Нет записей", day.target ?? "—", day.hasLogs ? day.delta ?? "—" : "—"] }))} />
    </section>
  );
}
