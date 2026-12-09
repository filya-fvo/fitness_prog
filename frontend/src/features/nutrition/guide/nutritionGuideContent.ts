import catalog from "./nutritionCatalog.json";

export type Nutrients = {
  calories: number;
  proteins: number;
  fats: number;
  carbs: number;
  fiber: number | null;
};

export const fiberSource = "https://health.gov/sites/default/files/2019-09/2015-2020_Dietary_Guidelines.pdf#page=133";
export const foods = catalog.foods;

export type FoodId = keyof typeof foods;
export type Ingredient = { food: FoodId; grams: number };
export type Recipe = {
  id: string;
  name: string;
  category: "Завтрак" | "Основное блюдо" | "Перекус";
  minutes: number;
  ingredients: Ingredient[];
  steps: string[];
};

export const recipes = catalog.recipes as Recipe[];

export type MenuMeal = { name: string; recipe: string; portions: number };
export const meals: { target: number; items: MenuMeal[] }[] = [
  { target: 1800, items: [
    { name: "Завтрак", recipe: "banana-oats", portions: 0.85 },
    { name: "Обед", recipe: "chicken-buckwheat", portions: 0.85 },
    { name: "Ужин", recipe: "tuna-potato", portions: 1 },
    { name: "Перекус", recipe: "chia-yogurt", portions: 1 },
  ] },
  { target: 2100, items: [
    { name: "Завтрак", recipe: "egg-toast", portions: 1.25 },
    { name: "Обед", recipe: "bulgur-chicken", portions: 1 },
    { name: "Ужин", recipe: "lentils-feta", portions: 1 },
    { name: "Перекус", recipe: "cottage-apple", portions: 1 },
  ] },
  { target: 2400, items: [
    { name: "Завтрак", recipe: "banana-oats", portions: 1.2 },
    { name: "Обед", recipe: "tuna-avocado", portions: 1.1 },
    { name: "Ужин", recipe: "shrimp-potato", portions: 1.2 },
    { name: "Перекус", recipe: "cottage-apple", portions: 1 },
  ] },
];
