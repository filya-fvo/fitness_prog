import { menuNutrition, recipeById } from "./nutritionGuide";
import { recipes, type MenuMeal } from "./nutritionGuideContent";
import { NutritionRecipeCard, NutritionValues } from "./NutritionRecipeCard";

export function NutritionMenuDay({ items, day, onChange }: {
  items: MenuMeal[];
  day?: string;
  onChange: (items: MenuMeal[]) => void;
}) {
  function updateItem(index: number, patch: Partial<MenuMeal>) {
    onChange(items.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...patch } : entry));
  }
  return (
    <div className="space-y-3">
      <NutritionValues values={menuNutrition(items)} />
      {items.map((item, index) => {
        const recipe = recipeById.get(item.recipe);
        if (!recipe) return null;
        const options = recipes.filter((candidate) => candidate.category === recipe.category);
        return (
          <div className="space-y-1" key={item.name}>
            <label className="grid gap-1 text-sm font-medium">
              {item.name}
              <select className="min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base" value={item.recipe}
                onChange={(event) => updateItem(index, { recipe: event.target.value })}>
                {options.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
              </select>
            </label>
            <NutritionRecipeCard key={recipe.id} recipe={recipe} portions={item.portions} day={day}
              mealType={menuMealTypes[item.name as keyof typeof menuMealTypes]} onPortionsChange={(portions) => updateItem(index, { portions })} />
          </div>
        );
      })}
    </div>
  );
}

const menuMealTypes = {
  Завтрак: "breakfast", Обед: "lunch", Ужин: "dinner", Перекус: "snack",
} as const satisfies Record<string, string>;
