import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { z } from "zod";

import { previewSharedProgram, saveSharedProgram } from "@/api/programShare";
import { Header } from "@/components/layout/Header";
import { useUserStore } from "@/store/userStore";
import { toUserMessage } from "@/utils/errors";

export function SharedProgramPage() {
  const { token } = useParams();
  const owner = useUserStore((state) => state.user?.id);
  const parsed = z.string().uuid().safeParse(token);
  if (!parsed.success || !owner) {
    return <><Header title="Копия программы" /><p>Ссылка на программу недоступна.</p></>;
  }
  return <SharedProgramPreview key={`${owner}:${parsed.data}`} owner={owner} token={parsed.data} />;
}

function SharedProgramPreview({ owner, token }: { owner: string; token: string }) {
  const navigate = useNavigate();
  const [program, setProgram] = useState<Awaited<ReturnType<typeof previewSharedProgram>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void previewSharedProgram(token).then((value) => {
      if (active && useUserStore.getState().user?.id === owner) setProgram(value);
    }).catch(() => {
      if (active) setProgram(null);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadAttempt, owner, token]);

  async function copy() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const id = await saveSharedProgram(token);
      if (useUserStore.getState().user?.id === owner) navigate(`/programs?view=mine&id=${id}`, { replace: true });
    } catch (reason) {
      setError(toUserMessage(reason, "Не удалось сохранить копию. Повторите попытку."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3">
      <Header title="Копия программы" />
      {loading ? <p role="status">Загружаем программу…</p> : null}
      {!loading && !program ? <div role="alert">
        <p>Не удалось открыть программу. Проверьте ссылку и подключение.</p>
        <button type="button" className="min-h-11 text-tg-link" onClick={() => {
          setLoading(true);
          setLoadAttempt((attempt) => attempt + 1);
        }}>Повторить</button>
      </div> : null}
      {program ? (
        <>
          <h2 className="text-lg font-semibold">{program.name}</h2>
          {program.days.map((day, index) => (
            <div key={index} className="app-card space-y-1 p-3">
              <h3 className="font-medium">{day.name}</h3>
              <ul className="space-y-1 text-sm">
                {day.exercises.map((exercise, exerciseIndex) => (
                  <li key={exerciseIndex}>{exercise.name} · {exercise.sets} × {exercise.reps} · отдых {exercise.rest_sec} с</li>
                ))}
              </ul>
            </div>
          ))}
          {error ? <p role="alert">{error}</p> : null}
          <button type="button" className="app-button app-gradient-action min-h-11 px-4" disabled={saving}
            onClick={() => void copy()}>{saving ? "Сохраняем…" : "Сохранить в мои программы"}</button>
        </>
      ) : null}
      <Link to="/programs" className="flex min-h-11 items-center text-tg-link">К программам</Link>
    </section>
  );
}
