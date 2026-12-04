import { z } from "zod";

import { apiClient } from "@/api/client";

const link = z.object({ token: z.string().uuid().nullable() });
const preview = z.object({
  name: z.string(),
  duration_weeks: z.number(),
  days: z.array(z.object({
    name: z.string(),
    exercises: z.array(z.object({ name: z.string(), sets: z.number(), reps: z.string(), rest_sec: z.number() })),
  })),
});

export async function createProgramShareLink(id: string): Promise<string> {
  const { data } = await apiClient.put(`/programs/${id}/share-link`);
  const { token } = link.parse(data);
  if (!token) throw new Error("Ссылка не создана");
  return token;
}

export async function revokeProgramShareLink(id: string): Promise<void> {
  await apiClient.delete(`/programs/${id}/share-link`);
}

export async function previewSharedProgram(token: string) {
  const { data } = await apiClient.get(`/programs/shared/${token}/preview`);
  return preview.parse(data);
}

export async function saveSharedProgram(token: string): Promise<string> {
  const { data } = await apiClient.post(`/programs/shared/${token}/copy`);
  return z.object({ id: z.string().uuid() }).parse(data).id;
}
