import { useState } from "react";

import { createProgramShareLink, revokeProgramShareLink } from "@/api/programShare";
import { useUserStore } from "@/store/userStore";
import { toUserMessage } from "@/utils/errors";

export function ProgramShareLink({ programId, owner }: { programId: string; owner: string }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function changeLink(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (enabled) {
        const token = await createProgramShareLink(programId);
        if (useUserStore.getState().user?.id !== owner) return;
        setUrl(`https://app.filfitclub.ru/programs/shared/${token}`);
      } else {
        await revokeProgramShareLink(programId);
        setUrl("");
        setMessage("Ссылка отключена");
      }
    } catch (reason) {
      setError(toUserMessage(reason, "Не удалось изменить ссылку. Повторите попытку."));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Ссылка скопирована");
    } catch {
      setMessage("Выделите ссылку в поле и скопируйте вручную.");
    }
  }

  return (
    <div className="space-y-2 rounded-xl bg-[#0b1930]/90 p-3 text-white">
      {url ? (
        <>
          <label className="block text-sm">Ссылка на копию программы
            <input type="text" readOnly value={url} onFocus={(event) => event.target.select()}
              className="mt-1 min-h-11 w-full rounded-lg bg-[#102846] p-2 text-base" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="min-h-11 px-2 text-sm" disabled={busy} onClick={() => void copy()}>Скопировать ссылку</button>
            <button type="button" className="min-h-11 px-2 text-sm" disabled={busy}
              onClick={() => void changeLink(false)}>Отключить ссылку</button>
          </div>
        </>
      ) : (
        <button type="button" disabled={busy} className="min-h-11 text-sm font-medium"
          onClick={() => void changeLink(true)}>{busy ? "Создаём ссылку…" : "Поделиться программой"}</button>
      )}
      {message ? <p role="status" className="text-sm">{message}</p> : null}
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
    </div>
  );
}
