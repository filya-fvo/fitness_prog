import { useState } from "react";

import { fetchDiaryCsv, type DiaryExportKind } from "@/api/diaryExport";
import { saveDiaryFile } from "@/lib/diaryFileDownload";
import { useUserStore } from "@/store/userStore";
import { localDateKey } from "@/utils/progress";

const DAY_MS = 86_400_000;

export function DiaryExportCard({ owner }: { owner: string }) {
  const [end, setEnd] = useState(() => localDateKey(new Date()));
  const [start, setStart] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 29);
    return localDateKey(date);
  });
  const [busy, setBusy] = useState<DiaryExportKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const days = (Date.parse(end) - Date.parse(start)) / DAY_MS;
  const invalid = !Number.isFinite(days) || days < 0 || days >= 366;

  async function download(kind: DiaryExportKind) {
    if (busy || invalid) return;
    setBusy(kind);
    setError(null);
    try {
      const file = await fetchDiaryCsv(kind, start, end);
      if (useUserStore.getState().user?.id !== owner) return;
      await saveDiaryFile(`filfit-${kind}-${start}-${end}.csv`, file);
    } catch {
      setError("Не удалось скачать файл. Проверьте подключение и повторите.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="profile-account-card space-y-3">
      <h2 className="text-sm font-semibold">Скачать данные дневника</h2>
      <p className="text-xs text-tg-hint">В CSV войдут сохранённые на сервере записи. Тренировки отбираются по дате в календаре.</p>
      <div className="grid gap-2 min-[380px]:grid-cols-2">
        <label className="min-w-0 text-sm">С
          <input type="date" className="mt-1 min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base" value={start}
            disabled={Boolean(busy)} onChange={(event) => { setStart(event.target.value); setError(null); }} />
        </label>
        <label className="min-w-0 text-sm">По
          <input type="date" className="mt-1 min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base" value={end}
            disabled={Boolean(busy)} onChange={(event) => { setEnd(event.target.value); setError(null); }} />
        </label>
      </div>
      {invalid ? <p className="text-xs text-tg-hint">Выберите период не длиннее 366 дней.</p> : null}
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="app-button min-h-11 px-3 text-sm" disabled={invalid || Boolean(busy)}
          onClick={() => void download("workouts")}>{busy === "workouts" ? "Скачиваем…" : "Тренировки CSV"}</button>
        <button type="button" className="app-button min-h-11 px-3 text-sm" disabled={invalid || Boolean(busy)}
          onClick={() => void download("measurements")}>{busy === "measurements" ? "Скачиваем…" : "Замеры CSV"}</button>
      </div>
    </section>
  );
}
