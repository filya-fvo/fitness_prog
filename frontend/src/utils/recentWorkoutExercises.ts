import type { Exercise } from "@/types/workout";

const limit = 6;

function key(owner: string) {
  return `fitness_recent_workout_exercises:${owner}`;
}

function read(owner: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(owner)) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, limit) : [];
  } catch {
    return [];
  }
}

export function rememberWorkoutExercise(owner: string | undefined, id: string) {
  if (!owner) return;
  try {
    localStorage.setItem(key(owner), JSON.stringify([id, ...read(owner).filter(item => item !== id)].slice(0, limit)));
  } catch {
    // History is optional when storage is disabled or full.
  }
}

export function recentWorkoutExercises(owner: string | undefined, available: Exercise[]): Exercise[] {
  if (!owner) return [];
  const byId = new Map(available.map(exercise => [exercise.id, exercise]));
  return [...new Set(read(owner))].flatMap(id => {
    const exercise = byId.get(id);
    return exercise ? [exercise] : [];
  });
}
