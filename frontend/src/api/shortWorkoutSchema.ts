import { z } from "zod";

import type { ShortWorkoutSelection } from "@/utils/shortWorkout";

export const shortWorkoutSelectionSchema: z.ZodType<ShortWorkoutSelection> = z.object({
  budget_minutes: z.union([z.literal(20), z.literal(30)]),
  exercises: z.array(z.object({
    exercise_id: z.string().uuid(),
    target_sets: z.number().int().min(1).max(20),
  }).strict()).min(1).max(20),
}).strict();
