import { Link } from "react-router-dom";

import { AppCard } from "@/components/ui/AppCard";

import { nutritionNumber } from "./nutritionGuide";
import { meals } from "./nutritionGuideContent";

export function NutritionMenuTargets({ target, onChange, weekly = false }: {
  target: number;
  onChange: (target: number) => void;
  weekly?: boolean;
}) {
  return (
    <AppCard tone="indigo" className="space-y-3 p-4">
      {weekly ? <p className="app-field-label">Калорийность на день</p> : null}
      <div role="group" aria-label={weekly ? "Калорийность плана" : "Примеры меню"}
        className="flex flex-wrap gap-2">
        {meals.map((meal) => (
          <button key={meal.target} type="button" aria-pressed={target === meal.target}
            className={`app-button px-3 text-sm ${target === meal.target ? "app-gradient-action" : "app-secondary-action"}`}
            onClick={() => onChange(meal.target)}>
            ≈ {nutritionNumber(meal.target)} ккал
          </button>
        ))}
      </div>
      {target === 1200 ? <p className="text-sm text-tg-hint">1200 ккал — низкокалорийный пример.
        Личную цель можно посмотреть <Link to="/profile" className="text-tg-link underline">в профиле</Link>.</p> : null}
    </AppCard>
  );
}
