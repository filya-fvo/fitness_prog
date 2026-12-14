import { useRef, useState } from "react";
import type { Exercise } from "@/types/workout";
import { enumLabel } from "@/utils/localization";
import { matchesExerciseQuery } from "@/utils/exerciseSearch";
import { recentWorkoutExercises } from "@/utils/recentWorkoutExercises";
import { useUserStore } from "@/store/userStore";
import { ExerciseEquipmentFilter } from "./ExerciseEquipmentFilter";
import { ExerciseThumbnail } from "./ExerciseThumbnail";

type Props = {
  catalog: Exercise[];
  occupiedIds: Set<string>;
  source?: Exercise;
  recommended: Exercise[];
  onChoose: (exercise: Exercise) => void;
};

export function WorkoutReplacementPicker({ catalog, occupiedIds, source, recommended, onChoose }: Props) {
  const owner = useUserStore(state => state.user?.id);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [muscle, setMuscle] = useState(source?.muscle_group ?? "");
  const [equipment, setEquipment] = useState("");
  const pageSize = 30;
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const available = catalog.filter(exercise => exercise.id !== source?.id && !occupiedIds.has(exercise.id));
  const muscleGroups = [...new Set(catalog.map(exercise => exercise.muscle_group).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ru"));
  const matchesFilters = (exercise: Exercise) =>
    (!muscle || exercise.muscle_group === muscle) &&
    (!equipment || exercise.equipment === equipment) &&
    matchesExerciseQuery(exercise, query);
  const matches = available.filter(matchesFilters);
  const recent = recentWorkoutExercises(owner, matches);
  const recentIds = new Set(recent.map(exercise => exercise.id));
  const suggestions = recommended.filter(exercise => !recentIds.has(exercise.id) && matchesFilters(exercise)).slice(0, 16);
  const otherMatches = matches.filter(exercise => !recentIds.has(exercise.id));

  function choice(exercise: Exercise) {
    return <button key={exercise.id} type="button"
      onPointerDown={event => {
        if (document.activeElement === search.current) event.preventDefault();
      }}
      onClick={() => onChoose(exercise)}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-tg-secondary px-3 py-2 text-left">
      <span className="flex min-w-0 items-center gap-2">
        <ExerciseThumbnail exercise={exercise} size="sm" />
        <span className="min-w-0">
          <span className="block text-sm font-medium">{exercise.name_ru}</span>
          <span className="block text-[11px] text-tg-hint">
            {enumLabel(exercise.muscle_group)}{exercise.equipment ? ` · ${enumLabel(exercise.equipment)}` : ""}
          </span>
        </span>
      </span>
      <span className="shrink-0 text-xs text-tg-link">Выбрать</span>
    </button>;
  }

  return <div className="space-y-3">
    <label className="block text-xs text-tg-hint">
      Поиск по каталогу
      <input ref={search} type="search" value={query} onChange={event => {
        setQuery(event.target.value);
        setVisibleCount(pageSize);
      }}
        placeholder="Название, мышца, инвентарь" className="app-field mt-1 min-h-11 w-full text-base" />
    </label>
    <ExerciseEquipmentFilter catalog={catalog} value={equipment} onChange={value => {
      setEquipment(value);
      setVisibleCount(pageSize);
    }} />
    <div className="flex flex-wrap gap-1.5" aria-label="Группа мышц">
      {["", ...muscleGroups].map(group => <button key={group} type="button" onClick={() => {
        setMuscle(group);
        setVisibleCount(pageSize);
      }}
        aria-pressed={muscle === group}
        className={`min-h-11 rounded-full px-2.5 py-1 text-xs ${muscle === group ? "app-gradient-action text-white" : "bg-tg-secondary text-tg-hint"}`}>
        {group ? enumLabel(group) : "Все"}
      </button>)}
    </div>
    {recent.length ? <section aria-label="Недавние">
      <p className="mb-2 text-xs font-medium text-tg-hint">Недавние</p>
      <div className="space-y-2">{recent.map(choice)}</div>
    </section> : null}
    {source && (suggestions.length ? <div>
      <p className="mb-2 text-xs font-medium text-tg-hint">Рекомендуемые замены</p>
      <div className="space-y-2">{suggestions.map(choice)}</div>
    </div> : <p className="text-xs text-tg-hint">Нет близких рекомендаций. Выберите упражнение из каталога.</p>)}
    <div className="space-y-2">{matches.length ? otherMatches.slice(0, visibleCount).map(choice) : <p className="text-xs text-tg-hint">Ничего не найдено.</p>}</div>
    {otherMatches.length > visibleCount ? (
      <button type="button" className="app-button w-full" onClick={() => setVisibleCount(count => count + pageSize)}>
        Показать ещё
      </button>
    ) : null}
  </div>;
}
