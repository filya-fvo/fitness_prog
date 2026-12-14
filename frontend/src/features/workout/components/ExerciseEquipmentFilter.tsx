import { useId } from "react";
import type { Exercise } from "@/types/workout";
import { enumLabel } from "@/utils/localization";

type Props = {
  catalog: readonly Exercise[];
  value: string;
  onChange: (equipment: string) => void;
  className?: string;
};

export function ExerciseEquipmentFilter({ catalog, value, onChange, className }: Props) {
  const id = useId();
  const options = [...new Set(catalog.flatMap(item => item.equipment ? [item.equipment] : []))]
    .sort((a, b) => enumLabel(a).localeCompare(enumLabel(b), "ru"));

  return (
    <div className={`text-xs text-tg-hint ${className ?? ""}`}>
      <label htmlFor={id}>Оборудование</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)} className="app-field mt-1 min-h-11 w-full text-base">
        <option value="">Любое</option>
        {options.map(item => <option key={item} value={item}>{enumLabel(item)}</option>)}
      </select>
    </div>
  );
}
