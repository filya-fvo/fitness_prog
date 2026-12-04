import { useId, useMemo, useState } from "react";

import { useModalAccessibility } from "@/hooks/useModalAccessibility";
import type { WorkoutPlan } from "@/types/workout";
import { previewShortWorkout, type ShortWorkoutBudget, type ShortWorkoutSelection } from "@/utils/shortWorkout";

type Props = {
  plan: WorkoutPlan;
  location: string;
  onAnswer: (selection: ShortWorkoutSelection | null | undefined) => void;
};

const budgets: ShortWorkoutBudget[] = [20, 30];

export function ShortWorkoutDialog({ plan, location, onAnswer }: Props) {
  const titleId = useId();
  const [budget, setBudget] = useState<ShortWorkoutBudget>(20);
  const dialogRef = useModalAccessibility(true, () => onAnswer(null));
  const preview = useMemo(() => previewShortWorkout(plan, budget, location), [plan, budget, location]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-3 sm:items-center"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onAnswer(null);
      }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="app-card max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-4 overflow-y-auto p-4 text-tg-text">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold">Короткая тренировка</h2>
          <button type="button" aria-label="Закрыть" onClick={() => onAnswer(null)}
            className="app-button app-ghost-action min-w-11 shrink-0 text-lg">×</button>
        </div>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Доступное время">
          {budgets.map(minutes => (
            <button type="button" key={minutes} onClick={() => setBudget(minutes)} aria-pressed={minutes === budget}
              data-autofocus={minutes === budget ? true : undefined}
              className={`app-button ${minutes === budget ? "app-gradient-action" : "app-secondary-action"}`}>
              {minutes} мин
            </button>
          ))}
        </div>
        {preview.kind === "shortened" ? (
          <>
            <p className="text-sm" role="status">Около {preview.estimatedMinutes} мин с разминкой и отдыхом</p>
            <ol className="divide-y divide-tg-hint/20 rounded-xl bg-tg-bg px-3 text-sm">
              {preview.plan.exercises.map((row, i) => (
                <li key={row.exercise_id} className="flex min-w-0 items-center justify-between gap-3 py-2">
                  <span className="break-words [overflow-wrap:anywhere]">{row.name_ru || `Упражнение ${i + 1}`}</span>
                  <span className="shrink-0 text-tg-hint">{row.target_sets} подх.</span>
                </li>
              ))}
            </ol>
            <p className="text-xs leading-5 text-tg-hint">
              После завершения этот день засчитается по плану. Следующие тренировки останутся по расписанию.
            </p>
            <button type="button" onClick={() => onAnswer(preview.selection)} className="app-button app-gradient-action w-full">
              Начать короткую
            </button>
          </>
        ) : preview.kind === "full_fits" ? (
          <>
            <p className="text-sm" role="status">Полный план занимает около {preview.estimatedMinutes} мин с разминкой и отдыхом</p>
            <button type="button" onClick={() => onAnswer(undefined)} className="app-button app-gradient-action w-full">
              Начать полный план
            </button>
          </>
        ) : <p className="text-sm" role="status">Первое упражнение или связка вместе с разминкой дольше выбранного времени.</p>}
      </div>
    </div>
  );
}
