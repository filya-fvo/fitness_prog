import { useEffect, useId, useMemo, useState } from "react";

import { CollapsibleFilterPanel } from "@/components/ui/CollapsibleFilterPanel";
import { ExerciseThumbnail } from "@/features/workout/components/ExerciseThumbnail";
import type { Exercise } from "@/types/workout";
import { rankEquivalentExercises } from "@/utils/exerciseAlternatives";
import { enumLabel } from "@/utils/localization";
import { matchesExerciseQuery } from "@/utils/exerciseSearch";
import { recentWorkoutExercises } from "@/utils/recentWorkoutExercises";
import { useUserStore } from "@/store/userStore";

type Mode = "recommended" | "catalog";
type SortOrder = "name" | "muscle" | "difficulty";

type Props = {
  source: Exercise | null;
  catalog: Exercise[];
  occupiedIds: Set<string>;
  onBack?: () => void;
  collapsibleFilters?: boolean;
  searchLabel?: string;
  replacementHint?: string;
  onChoose: (exercise: Exercise) => void;
  onOpenDetail: (exercise: Exercise) => void;
};

const PAGE_SIZE = 30;

export function PlannedExercisePicker({
  source,
  catalog,
  occupiedIds,
  onBack,
  onChoose,
  onOpenDetail,
  collapsibleFilters = false,
  searchLabel,
  replacementHint,
}: Props) {
  const owner = useUserStore(state => state.user?.id);
  const searchId = useId();
  const [mode, setMode] = useState<Mode>(source ? "recommended" : "catalog");
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState("");
  const [equipment, setEquipment] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("name");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const normalizedQuery = query.trim().toLowerCase();
  const muscleGroups = useMemo(
    () => Array.from(new Set(catalog.map((item) => item.muscle_group).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "ru")),
    [catalog],
  );
  const equipmentOptions = useMemo(
    () => Array.from(new Set(catalog.map((item) => item.equipment || "").filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "ru")),
    [catalog],
  );

  const recommended = useMemo(
    () => source ? rankEquivalentExercises(source, catalog, { excludedIds: occupiedIds })
      .filter((item) => matchesExerciseQuery(item, normalizedQuery)) : [],
    [catalog, normalizedQuery, occupiedIds, source],
  );
  const fullCatalog = useMemo(() => {
    const rows = catalog.filter((item) => {
      if (item.id === source?.id || occupiedIds.has(item.id)) return false;
      if (muscle && item.muscle_group !== muscle) return false;
      if (equipment && item.equipment !== equipment) return false;
      if (difficulty && item.difficulty !== Number(difficulty)) return false;
      return matchesExerciseQuery(item, normalizedQuery);
    });
    return [...rows].sort((a, b) => {
      if (sortOrder === "difficulty") {
        return a.difficulty - b.difficulty || a.name_ru.localeCompare(b.name_ru, "ru");
      }
      if (sortOrder === "muscle") {
        return a.muscle_group.localeCompare(b.muscle_group, "ru") ||
          a.name_ru.localeCompare(b.name_ru, "ru");
      }
      return a.name_ru.localeCompare(b.name_ru, "ru");
    });
  }, [catalog, difficulty, equipment, muscle, normalizedQuery, occupiedIds, sortOrder, source?.id]);

  useEffect(() => setVisibleCount(PAGE_SIZE), [difficulty, equipment, mode, muscle, normalizedQuery, sortOrder]);

  const recent = source ? recentWorkoutExercises(owner, mode === "catalog" ? fullCatalog : catalog.filter(item =>
    item.id !== source.id && !occupiedIds.has(item.id) && matchesExerciseQuery(item, normalizedQuery))) : [];
  const recentIds = new Set(recent.map(exercise => exercise.id));
  const candidates = (mode === "recommended" ? recommended : fullCatalog).filter(item => !recentIds.has(item.id));
  const visibleCandidates = candidates.slice(0, visibleCount);
  const candidateCount = candidates.length + recent.length;

  const filters = <>
      <label htmlFor={searchId} className="sr-only">{searchLabel ?? (source ? "Поиск замены упражнения" : "Поиск упражнения")}</label>
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={mode === "recommended" ? "Поиск среди рекомендаций" : "Поиск по всему каталогу"}
        className="app-field mt-3 px-3 py-3 text-base"
      />

      {mode === "catalog" ? (
        <>
          {source ? <p className="app-status app-status-warning mt-2 text-[11px]">
            {replacementHint ?? "Свободный выбор может изменить целевую мышечную группу. Подходы и повторы исходного упражнения сохранятся."}
          </p> : null}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[11px] text-tg-hint">
              Группа мышц
              <select value={muscle} onChange={(event) => setMuscle(event.target.value)} className="app-field mt-1 px-2 py-2 text-base">
                <option value="">Все группы</option>
                {muscleGroups.map((item) => <option key={item} value={item}>{enumLabel(item)}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-tg-hint">
              Оборудование
              <select value={equipment} onChange={(event) => setEquipment(event.target.value)} className="app-field mt-1 px-2 py-2 text-base">
                <option value="">Любое</option>
                {equipmentOptions.map((item) => <option key={item} value={item}>{enumLabel(item)}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-tg-hint">
              Сложность
              <select value={difficulty} onChange={(event) => setDifficulty(event.target.value)} className="app-field mt-1 px-2 py-2 text-base">
                <option value="">Любая</option>
                {[1, 2, 3, 4, 5].map((item) => <option key={item} value={item}>{item} из 5</option>)}
              </select>
            </label>
            <label className="text-[11px] text-tg-hint">
              Сортировка
              <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as SortOrder)} className="app-field mt-1 px-2 py-2 text-base">
                <option value="name">По названию</option>
                <option value="muscle">По группе</option>
                <option value="difficulty">По сложности</option>
              </select>
            </label>
          </div>
        </>
      ) : null}

      {query || muscle || equipment || difficulty || sortOrder !== "name" ? <button type="button" onClick={() => { setQuery(""); setMuscle(""); setEquipment(""); setDifficulty(""); setSortOrder("name"); }} className="min-h-11 text-sm text-tg-link">Сбросить фильтры</button> : null}
  </>;

  return (
    <div>
      {onBack ? <button type="button" onClick={onBack} className="mb-2 min-h-[44px] text-sm text-tg-link">
        ← К плану
      </button> : null}

      {source ? <div className="app-card app-card-ember flex items-center gap-3 p-3">
        <ExerciseThumbnail exercise={source} />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-tg-hint">Заменяем</p>
          <p className="break-words text-sm font-semibold">{source.name_ru}</p>
          <p className="mt-0.5 text-[11px] text-tg-hint">
            {enumLabel(source.muscle_group)}{source.equipment ? ` · ${enumLabel(source.equipment)}` : ""}
          </p>
          <button type="button" onClick={() => onOpenDetail(source)} className="mt-1 min-h-[44px] text-xs text-tg-link">
            Посмотреть технику
          </button>
        </div>
      </div> : null}

      {source ? <div className="app-card-inset mt-3 grid grid-cols-2 p-1" role="group" aria-label="Режим выбора замены">
        <button
          type="button"
          aria-pressed={mode === "recommended"}
          onClick={() => setMode("recommended")}
          className={`app-button px-2 text-xs ${mode === "recommended" ? "app-gradient-action" : "app-ghost-action"}`}
        >
          Рекомендуемые
        </button>
        <button
          type="button"
          aria-pressed={mode === "catalog"}
          onClick={() => setMode("catalog")}
          className={`app-button px-2 text-xs ${mode === "catalog" ? "app-gradient-action" : "app-ghost-action"}`}
        >
          Весь каталог
        </button>
      </div> : null}

      {collapsibleFilters ? <CollapsibleFilterPanel autoCollapseOnScroll={false} activeCount={[query, muscle, equipment, difficulty].filter(Boolean).length} summary={`Найдено: ${candidateCount}`}>
        {filters}
      </CollapsibleFilterPanel> : filters}

      <p className="mt-3 text-[11px] text-tg-hint">Найдено: {candidateCount}</p>
      <div className="mt-2 space-y-2">
        {([recent, visibleCandidates] as const).map((items, index) => items.length ? (
          <section key={index} aria-label={index === 0 ? "Недавние" : undefined} className="space-y-2">
          {index === 0 ? <h4 className="text-xs font-medium text-tg-hint">Недавние</h4> : null}
          {items.map(item => (
          <div key={item.id} className="app-card app-card-ocean flex min-h-[68px] items-center gap-2 p-2">
            <button type="button" onClick={() => onOpenDetail(item)} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left" aria-label={`Посмотреть ${item.name_ru}`}>
              <ExerciseThumbnail exercise={item} size="sm" />
              <span className="min-w-0">
                <span className="block break-words text-sm font-medium">{item.name_ru}</span>
                <span className="block text-[11px] text-tg-hint">
                  {enumLabel(item.muscle_group)}{item.equipment ? ` · ${enumLabel(item.equipment)}` : ""} · {item.difficulty}/5
                </span>
              </span>
            </button>
            <button type="button" aria-label={source ? `Выбрать ${item.name_ru}` : `Добавить ${item.name_ru}`}
              onPointerDown={event => {
                if (document.activeElement?.id === searchId) event.preventDefault();
              }}
              onClick={() => onChoose(item)} className="app-button app-gradient-action shrink-0 px-3 text-xs">
              {source ? "Выбрать" : "Добавить"}
            </button>
          </div>
          ))}
          </section>
        ) : null)}
        {!candidateCount ? (
          <p className="app-card-inset p-3 text-xs text-tg-hint">
            Ничего не найдено. Измените поиск или фильтры.
          </p>
        ) : null}
      </div>
      {visibleCandidates.length < candidates.length ? (
        <button type="button" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)} className="app-button app-secondary-action mt-3 w-full">
          Показать ещё · осталось {candidates.length - visibleCandidates.length}
        </button>
      ) : null}
    </div>
  );
}
