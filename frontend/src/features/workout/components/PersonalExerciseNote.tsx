import { useEffect, useState, useSyncExternalStore } from "react";

import { fetchExerciseNote, saveExerciseNote } from "@/api/exerciseNotes";
import { useUserStore } from "@/store/userStore";
import { toUserMessage } from "@/utils/errors";
import { isOnline } from "@/utils/network";

function subscribeToConnection(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function PersonalExerciseNote({ exerciseId }: { exerciseId: string }) {
  const owner = useUserStore((state) => state.user?.id);
  return owner ? <PersonalExerciseNoteField key={`${owner}:${exerciseId}`} owner={owner} exerciseId={exerciseId} /> : null;
}

function PersonalExerciseNoteField({ exerciseId, owner }: { exerciseId: string; owner: string }) {
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useSyncExternalStore(subscribeToConnection, isOnline, isOnline);
  const hasNote = note !== null;

  useEffect(() => {
    if (!online || !isOnline() || hasNote) return;
    let active = true;
    setLoading(true);
    void fetchExerciseNote(exerciseId).then((value) => {
      if (active && useUserStore.getState().user?.id === owner) setNote(value);
    }).catch(() => {
      if (active) setNote(null);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [exerciseId, hasNote, loadAttempt, online, owner]);

  async function save() {
    if (draft === null || saving || !isOnline()) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveExerciseNote(exerciseId, draft.trim());
      if (useUserStore.getState().user?.id !== owner) return;
      setNote(saved);
      setDraft(null);
    } catch (reason) {
      setError(toUserMessage(reason, "Не удалось сохранить заметку. Проверьте подключение и повторите."));
    } finally {
      setSaving(false);
    }
  }

  if (online && loading && !hasNote) return null;
  return (
    <div className="my-2 rounded-xl bg-tg-secondary px-3 text-sm">
      {draft !== null ? (
        <form className="space-y-2 py-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className="block font-medium">Личная заметка
            <textarea maxLength={500} rows={2} className="mt-1 block w-full rounded-lg bg-tg-bg p-2 text-base"
              value={draft} disabled={saving} onChange={(event) => setDraft(event.target.value)} />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          {!online ? <p className="text-tg-hint">Для сохранения заметки нужно подключение.</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="app-button min-h-11 px-3" disabled={saving || !online}>{saving ? "Сохраняем…" : "Сохранить заметку"}</button>
            <button type="button" className="min-h-11 px-3 text-tg-link" disabled={saving}
              onClick={() => { setDraft(null); setError(null); }}>Отмена</button>
          </div>
        </form>
      ) : note !== null ? (
        <>
          {note ? <p className="whitespace-pre-wrap break-words pt-2">{note}</p> : null}
          <button type="button" className="min-h-11 text-tg-link" onClick={() => setDraft(note)}>
            {note ? "Изменить личную заметку" : "Добавить личную заметку"}
          </button>
        </>
      ) : online ? (
        <button type="button" className="min-h-11 text-tg-link" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Загрузить личную заметку
        </button>
      ) : (
        <p className="py-2 text-tg-hint">Личная заметка будет доступна после подключения.</p>
      )}
    </div>
  );
}
