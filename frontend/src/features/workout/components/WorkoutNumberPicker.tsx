import { useState } from "react";
import { WheelPicker } from "@/components/WheelPicker";

type Props = {
  label: string;
  buttonLabel: string;
  value: string;
  options: number[];
  max?: number;
  disabled?: boolean;
  placeholder?: string;
  allowRange?: boolean;
  onChange: (value: string) => void;
};

/** Keep intermediate keyboard values and wheel positions local until confirmed. */
export function WorkoutNumberPicker({ label, buttonLabel, value, options, max = options[options.length - 1], disabled, placeholder, allowRange, onChange }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const min = options[0];
  const valid = (text: string) => /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max;
  const commit = (text: string) => {
    const next = text.trim();
    if (valid(next) || (!next && placeholder) || (allowRange && next)) onChange(next);
    setDraft(null);
  };
  return <div className="min-w-0">
    <label className="block text-xs text-tg-hint">{label}
      <input type="text" inputMode={allowRange ? "text" : "numeric"} disabled={disabled}
        value={draft ?? value} placeholder={placeholder} maxLength={30}
        onChange={event => setDraft(event.target.value)}
        onBlur={event => commit(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
        className="app-field mt-1 min-h-11 w-full px-2 text-base" />
    </label>
    <button type="button" aria-label={buttonLabel} aria-expanded={choice !== null} disabled={disabled}
      className="min-h-11 w-full text-xs text-tg-link disabled:opacity-40"
      onClick={() => setChoice(choice === null ? (value && valid(value) ? Number(value) : min) : null)}>
      {choice === null ? "Выбрать" : "Свернуть"}
    </button>
    {choice !== null && !disabled ? <div>
      <WheelPicker label={label} value={choice} options={options} onChange={setChoice} />
      <button type="button" className="app-button app-secondary-action mt-2 w-full" onClick={() => {
        onChange(String(choice));
        setChoice(null);
      }}>Готово</button>
    </div> : null}
  </div>;
}
