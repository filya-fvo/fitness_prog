import { useState } from "react";

import { AppCard } from "@/components/ui/AppCard";
import { AppField } from "@/components/ui/AppField";

import { normalizeFoodName, nutritionNumber } from "./nutritionGuide";
import { fiberSource, foods } from "./nutritionGuideContent";

export function NutritionProductRanking({ nutrient }: { nutrient: "proteins" | "fiber" }) {
  const [basis, setBasis] = useState<"100g" | "portion" | "100kcal">("100g");
  const [query, setQuery] = useState("");
  const metric = nutrient === "proteins" ? "Белок" : "Клетчатка";
  const normalized = normalizeFoodName(query);
  const rows = Object.entries(foods).flatMap(([id, food]) => {
    const value = food[nutrient];
    if (value === null || value <= 0 || !normalizeFoodName(food.name).includes(normalized)) return [];
    const multiplier = basis === "100g" ? 1 : basis === "portion" ? food.portion / 100 : 100 / food.calories;
    return [{ id, ...food, amount: value * multiplier }];
  }).sort((a, b) => b.amount - a.amount);
  return (
    <div className="space-y-3">
      <AppCard tone="indigo" className="grid gap-3 p-4 sm:grid-cols-2">
        <AppField type="search" label="Поиск продуктов" value={query} maxLength={100}
          onChange={(event) => setQuery(event.target.value)} />
        <label className="app-field-wrap">
          <span className="app-field-label">Сравнить продукты</span>
          <select value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}
            className="app-field min-w-0">
            <option value="100g">На 100 г</option>
            <option value="portion">На примерную порцию</option>
            <option value="100kcal">На 100 ккал</option>
          </select>
        </label>
      </AppCard>
      <AppCard className="p-3 sm:p-4">
        {rows.length ? (
          <table className="nutrition-product-table w-full text-sm">
            <thead><tr className="text-tg-hint"><th scope="col" className="pb-2 text-left">Продукт</th>
              <th scope="col" className="whitespace-nowrap pb-2 text-right">{metric}, г</th></tr></thead>
            <tbody>
              {rows.map(({ id, name, portion, amount }) => (
                <tr key={id}>
                  <th scope="row" className="py-2 pr-2 text-left font-medium">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <img src={`/product-thumbnails/${id}.webp`} alt="" loading="lazy" decoding="async" width={96} height={96}
                        className="nutrition-product-photo" />
                      <span>
                        {name}
                        {basis === "portion" ? <span className="ml-1 text-xs text-tg-hint">· {portion} г</span> : null}
                      </span>
                    </div>
                  </th>
                  <td className="whitespace-nowrap py-2 text-right font-semibold tabular-nums">{nutritionNumber(amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p role="status" className="py-2 text-sm">Продукты не найдены.</p>}
        {nutrient === "fiber" ? <a href={fiberSource} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center text-sm text-tg-link">Источник данных о клетчатке</a> : null}
      </AppCard>
    </div>
  );
}
