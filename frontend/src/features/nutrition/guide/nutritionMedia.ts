const photographedRecipes = new Set([
  "cottage-berries", "banana-oats", "egg-toast", "chicken-buckwheat", "chicken-wrap", "lentils-feta",
  "tuna-avocado", "shrimp-quinoa", "chia-yogurt", "pear-oats", "blackberry-cottage", "pea-egg-toast",
  "chicken-barley-peas", "black-bean-wrap", "kidney-tuna-salad", "edamame-quinoa", "pear-yogurt", "bean-potato",
  "barley-shrimp", "pea-lentil-soup", "blackberry-oats-cup",
]);

export function recipePhoto(id: string) {
  return photographedRecipes.has(id) ? `/recipe-photos/${id}.webp` : undefined;
}
