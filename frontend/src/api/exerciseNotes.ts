import { z } from "zod";

import { apiClient } from "@/api/client";

const response = z.object({ note: z.string().max(500) });

export async function fetchExerciseNote(exerciseId: string): Promise<string> {
  const { data } = await apiClient.get(`/exercises/${exerciseId}/my-note`);
  return response.parse(data).note;
}

export async function saveExerciseNote(exerciseId: string, note: string): Promise<string> {
  const { data } = await apiClient.put(`/exercises/${exerciseId}/my-note`, { note });
  return response.parse(data).note;
}
