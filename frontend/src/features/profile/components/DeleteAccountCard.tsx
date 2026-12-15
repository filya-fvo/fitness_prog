import { useId, useRef, useState } from "react";

import { logout } from "@/api/auth";
import { deleteMyAccount } from "@/api/users";
import { useModalAccessibility } from "@/hooks/useModalAccessibility";
import { getTelegramWebApp, isTelegramEnvironment } from "@/lib/telegram";
import { toast } from "@/store/toastStore";
import { useUserStore } from "@/store/userStore";
import { useWorkoutStore } from "@/store/workoutStore";
import { toUserMessage } from "@/utils/errors";
import { isOnline } from "@/utils/network";

const confirmationWord = "УДАЛИТЬ";

export function DeleteAccountCard({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const confirmed = confirmation.trim().toLocaleUpperCase("ru") === confirmationWord;

  function close() {
    if (submitting.current) return;
    setOpen(false);
    setConfirmation("");
    setError("");
  }

  const dialog = useModalAccessibility(open, close);

  async function submit() {
    if (!confirmed || submitting.current || useUserStore.getState().user?.id !== owner) return;
    if (!isOnline()) {
      setError("Подключитесь к интернету, чтобы удалить аккаунт.");
      return;
    }

    submitting.current = true;
    setPending(true);
    setError("");
    let removedOwners: string[];
    try {
      removedOwners = await deleteMyAccount(owner, confirmationWord);
    } catch (reason) {
      setError(toUserMessage(reason, "Не удалось удалить аккаунт. Попробуйте ещё раз."));
      submitting.current = false;
      setPending(false);
      return;
    }

    const user = useUserStore.getState();
    const currentAccount = user.user?.id === owner;
    if (currentAccount) {
      logout();
      user.reset();
      useWorkoutStore.getState().resetSession();
    }
    try {
      const { removeLocalAccountData } = await import("@/db/accountRemoval");
      await removeLocalAccountData([...new Set([owner, ...removedOwners])], currentAccount);
      toast("Аккаунт удалён", "success", 5000);
    } catch {
      toast("Аккаунт удалён. Не удалось очистить часть данных на этом устройстве.", "info", 8000);
    }
    if (currentAccount && isTelegramEnvironment()) getTelegramWebApp()?.close?.();
  }

  return (
    <section className="app-card app-card-danger p-4">
      <button type="button" className="app-button app-danger-action w-full" onClick={() => setOpen(true)}>
        Удалить аккаунт
      </button>
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            tabIndex={-1}
            className="app-card max-h-[92dvh] w-full max-w-md overflow-y-auto p-4"
          >
            <h2 id={titleId} className="text-lg font-semibold">Удалить аккаунт FilFit?</h2>
            <p id={descriptionId} className="mt-2 text-sm text-tg-hint">
              Профиль, тренировки, питание, замеры и личные заметки будут удалены без возможности восстановления.
              Перед удалением можно выгрузить тренировки и замеры в настройках аккаунта.
            </p>
            <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <label className="block text-sm">
                Введите «{confirmationWord}» для подтверждения
                <input
                  type="text"
                  className="app-field mt-1 w-full"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={24}
                  value={confirmation}
                  disabled={pending}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </label>
              {error ? <p role="alert" className="app-status app-status-danger">{error}</p> : null}
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" data-autofocus className="app-button app-secondary-action" onClick={close} disabled={pending}>
                  Отмена
                </button>
                <button type="submit" className="app-button app-danger-action disabled:opacity-50" disabled={!confirmed || pending}>
                  {pending ? "Удаляем…" : "Удалить навсегда"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
