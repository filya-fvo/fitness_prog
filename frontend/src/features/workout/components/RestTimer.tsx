import { useEffect, useId, useRef, useState } from "react";

import { formatRestTime } from "@/utils/format";
import { useModalAccessibility } from "@/hooks/useModalAccessibility";

type RestTimerProps = {
  secondsLeft: number;
  isResting: boolean;
  /** Initial/total duration for ring progress (optional). */
  totalSeconds?: number;
  onSkip: () => void;
  /** Adjust remaining rest time while timer runs (e.g. ±15 / ±30). */
  onAdjust?: (deltaSeconds: number) => void;
  busy?: boolean;
  label?: string;
  nextStep?: string;
  onOpenChange?: (open: boolean) => void;
};

/**
 * Compact floating rest chip (default) + optional full-screen ring modal.
 * Avoids a heavy always-on modal that reflows the workout page every second.
 */
export function RestTimer({
  secondsLeft,
  isResting,
  totalSeconds,
  onSkip,
  onAdjust,
  busy = false,
  label,
  nextStep,
  onOpenChange,
}: RestTimerProps) {
  const [expanded, setExpanded] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const dialogRef = useModalAccessibility(expanded, () => setExpanded(false), chip.current ?? undefined);
  const titleId = useId();
  const totalRef = useRef<number>(Math.max(1, totalSeconds || secondsLeft || 1));

  useEffect(() => {
    if (!expanded || !isResting) return;
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [expanded, isResting, onOpenChange]);

  useEffect(() => {
    if (!expanded) return;
    const opener = chip.current;
    return () => {
      if (opener?.isConnected && !opener.classList.contains("hidden")) return;
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.querySelector<HTMLElement>("[data-rest-timer-return]:not(:disabled)")?.focus();
        }
      });
    };
  }, [expanded]);

  useEffect(() => {
    if (!isResting) {
      setExpanded(false);
      return;
    }
    // Capture span once when rest starts / grows (e.g. +30s).
    if (secondsLeft >= totalRef.current) {
      totalRef.current = Math.max(1, secondsLeft);
    }
    if (totalSeconds && totalSeconds > totalRef.current) {
      totalRef.current = totalSeconds;
    }
  }, [isResting, secondsLeft, totalSeconds]);

  if (!isResting) return null;

  const total = Math.max(1, totalRef.current);
  const progress = Math.max(0, Math.min(1, secondsLeft / total));
  const size = 68;
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c * progress;

  const bigSize = 400;
  const bigStroke = 18;
  const bigR = (bigSize - bigStroke) / 2;
  const bigC = 2 * Math.PI * bigR;
  const bigDash = bigC * progress;

  const reduceMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  return (
    <>
      {/* Compact chip — bottom-left, does not block the page */}
        <button
          ref={chip}
          type="button"
          onClick={() => setExpanded(true)}
          className={`app-rest-chip fixed bottom-24 left-3 z-40 h-[68px] w-[68px] items-center justify-center rounded-full shadow-lg backdrop-blur ${expanded ? "hidden" : "flex"}`}
          aria-label={`Отдых ${formatRestTime(secondsLeft)}. Открыть таймер`}
        >
          <svg width={size} height={size} className={reduceMotion ? "" : "-rotate-90"}>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={stroke}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--app-brand-mid)"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={reduceMotion ? undefined : `${dash} ${c}`}
              opacity={reduceMotion ? 0.35 : 1}
            />
          </svg>
          <span role="timer" aria-label={expanded ? undefined : "Осталось отдыха"} className="absolute text-xs font-semibold tabular-nums text-tg-text">
            {formatRestTime(secondsLeft)}
          </span>
        </button>

      {/* Full modal — only when user opens the chip */}
      {expanded ? (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="app-rest-timer fixed inset-0 z-50 flex flex-col"
        >
          <div className="flex items-center justify-between px-4 py-3">
            <p id={titleId} className="text-sm font-medium text-tg-hint">Таймер отдыха</p>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="app-button app-ghost-action text-xl leading-none"
              aria-label="Свернуть"
            >
              ⌄
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-4">
            {label ? <p className="text-sm text-tg-hint">{label}</p> : null}
            <div className="relative flex items-center justify-center">
              <svg width={bigSize} height={bigSize} viewBox={`0 0 ${bigSize} ${bigSize}`} style={{ width: "min(88vw, 58vh, 420px)", height: "auto" }} className={reduceMotion ? "" : "-rotate-90"}>
                <circle
                  cx={bigSize / 2}
                  cy={bigSize / 2}
                  r={bigR}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth={bigStroke}
                />
                <circle
                  cx={bigSize / 2}
                  cy={bigSize / 2}
                  r={bigR}
                  fill="none"
                  stroke="var(--app-brand-mid)"
                  strokeWidth={bigStroke}
                  strokeLinecap="round"
                  strokeDasharray={reduceMotion ? undefined : `${bigDash} ${bigC}`}
                  opacity={reduceMotion ? 0.4 : 1}
                />
              </svg>
              <p role="timer" aria-label="Осталось отдыха" className="absolute text-6xl font-semibold tabular-nums tracking-tight sm:text-7xl">
                {formatRestTime(secondsLeft)}
              </p>
            </div>
            {nextStep ? <p className="text-center text-sm text-tg-hint">Далее: {nextStep}</p> : null}
          </div>

          <div className="safe-pb grid grid-cols-3 gap-3 px-4 pb-6 pt-2">
            <button
              type="button"
              onClick={() => onAdjust?.(-15)}
              disabled={!onAdjust || busy}
              className="app-button app-secondary-action rounded-full"
            >
              − 15 сек
            </button>
            <button
              type="button"
              onClick={onSkip}
              disabled={busy}
              className="app-button app-gradient-action rounded-full"
            >
              Стоп
            </button>
            <button
              type="button"
              onClick={() => onAdjust?.(15)}
              disabled={!onAdjust || busy}
              className="app-button app-secondary-action rounded-full"
            >
              + 15 сек
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
