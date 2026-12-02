import type { Exercise } from "@/types/workout";
import { normalizeExerciseName } from "./programMuscles";

type SearchableExercise = Pick<Exercise, "name_ru" | "muscle_group" | "equipment" | "description" | "technique">;

export function matchesExerciseQuery(exercise: SearchableExercise, query: string): boolean {
  const normalize = (value: string) => normalizeExerciseName(value).replaceAll("ё", "е");
  const term = normalize(query);
  if (!term) return true;
  const { name_ru, muscle_group, equipment, description, technique } = exercise;
  return normalize([name_ru, muscle_group, equipment, description, technique].join(" ")).includes(term);
}
