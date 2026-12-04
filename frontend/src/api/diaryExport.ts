import { apiClient } from "@/api/client";

export type DiaryExportKind = "workouts" | "measurements";

export async function fetchDiaryCsv(kind: DiaryExportKind, start: string, end: string): Promise<Blob> {
  const { data } = await apiClient.get<Blob>(`/users/me/diary-export/${kind}`, {
    params: { start, end }, responseType: "blob", timeout: 45_000,
  });
  if (!(data instanceof Blob) || !data.type.startsWith("text/csv") || !data.size) {
    throw new Error("Сервер не вернул файл CSV");
  }
  return data;
}
