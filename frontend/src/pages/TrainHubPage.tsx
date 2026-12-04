import { loadProgramPlanForShortPreview, startProgramSession } from "@/features/workout/services/programWorkoutStart";
import { OfflineWorkoutPreparationStatus } from "@/features/workout/components/OfflineWorkoutPreparationStatus";
import { useUserStore } from "@/store/userStore";
import { useOfflineWorkoutContext } from "@/features/workout/hooks/useOfflineWorkoutContext";
/**
 * Exercise hub — programs + custom workout (bottom nav «Упражнения»).
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { getStoredToken } from "@/api/client";
import { preferredScrollBehavior } from "@/utils/motion";
import { fetchExerciseCatalog } from "@/api/exercises";
import { fetchMyPrograms, fetchProgram, fetchPrograms } from "@/api/programs";
import { fetchMyProfile, updateMyProfile } from "@/api/users";
import {
  fetchPlannedWorkoutPlan,
  fetchWorkoutSchedule,
  fetchWorkoutScheduleSettings,
  saveWorkoutScheduleSettings,
  type WorkoutScheduleOverview,
  type WorkoutScheduleSettings,
} from "@/api/workouts";
import { Header } from "@/components/layout/Header";
import { AppCard } from "@/components/ui/AppCard";
import { StatusNotice } from "@/components/ui/StatusNotice";
import { PlannedWorkoutEditor } from "@/features/workout/components/PlannedWorkoutEditor";
import { PreWorkoutReadinessDialog } from "@/features/workout/components/PreWorkoutReadinessDialog";
import { ShortWorkoutDialog } from "@/features/workout/components/ShortWorkoutDialog";
import { WorkoutScheduleSettingsCard } from "@/features/workout/components/WorkoutScheduleSettingsCard";
import { ExerciseHubCards } from "@/features/workout/components/ExerciseHubCards";
import { ExerciseHubDiscovery } from "@/features/workout/components/ExerciseHubDiscovery";
import { usePreWorkoutReadiness } from "@/features/workout/hooks/usePreWorkoutReadiness";
import { useShortWorkoutPreview } from "@/features/workout/hooks/useShortWorkoutPreview";
import {
  cacheExercises,
  readCachedExercises,
} from "@/db/syncQueue";
import { trackEvent } from "@/lib/analytics";
import { findResumableSession, restoreSessionIntoStore } from "@/lib/sessionRestore";
import { useWorkoutStore } from "@/store/workoutStore";
import { buttonClass } from "@/theme/visualStyles";
import type { Exercise, Program, WorkoutPlan } from "@/types/workout";
import {
  ensureProgramStartDate,
  localDateKey,
  type WeekPhase,
} from "@/utils/loadProgression";
import { isOnline } from "@/utils/network";
import {
  cursorGoalsPatch,
  listProgramDays,
  phaseMetaFromName,
  readProgramCursor,
} from "@/utils/programProgress";
import { programLocation } from "@/utils/programRecommend";
import { enumLabel, programDayLabel } from "@/utils/localization";
import { toUserMessage } from "@/utils/errors";
import { cycleTrainingEnabledForProfile, phaseFromPlan } from "@/utils/cycleTraining";
import {
  canStartProgramFromSchedule,
  plannedWorkoutOccurrence,
  startableWorkoutOccurrence,
} from "@/utils/workoutSchedule";

export function TrainHubPage() {
  const owner = useUserStore((state) => state.user?.id ?? null);
  const offline = useOfflineWorkoutContext(owner, localDateKey());
  const navigate = useNavigate();
  const location = useLocation();
  const activeWorkout = useWorkoutStore((s) => s.activeWorkout);
  const clientWorkoutId = useWorkoutStore((s) => s.clientWorkoutId);
  const setCatalog = useWorkoutStore((s) => s.setCatalog);

  const [program, setProgram] = useState<Program | null>(null);
  const [goals, setGoals] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<WorkoutScheduleOverview | null>(null);
  const [scheduleSettings, setScheduleSettings] = useState<WorkoutScheduleSettings | null>(null);
  const [preparedPlan, setPreparedPlan] = useState<WorkoutPlan | null>(null);
  const [hubCatalog, setHubCatalog] = useState<Exercise[]>([]);
  const [exerciseCount, setExerciseCount] = useState<number>();
  const readiness = usePreWorkoutReadiness(cycleTrainingEnabledForProfile(goals));
  const shortPreview = useShortWorkoutPreview();

  const resumeId = clientWorkoutId ?? activeWorkout?.id ?? null;
  const canResume = Boolean(
    resumeId &&
      activeWorkout &&
      activeWorkout.status !== "completed" &&
      activeWorkout.status !== "skipped",
  );

  const cursor = useMemo(
    () => (program ? readProgramCursor(goals, program) : null),
    [goals, program],
  );
  const dayIndex = cursor?.nextDayIndex ?? 1;
  const weekPhase: WeekPhase = cursor?.weekPhase ?? "medium";
  const startableOccurrence = startableWorkoutOccurrence(schedule);
  const plannedOccurrence = plannedWorkoutOccurrence(schedule);
  const canStartProgramNow = canStartProgramFromSchedule(schedule);
  const preparedDayIndex = plannedOccurrence?.day_index ?? dayIndex;
  const dayTitle =
    (program ? listProgramDays(program) : []).find((d) => d.dayIndex === preparedDayIndex)?.title ||
    `День ${preparedDayIndex}`;
  const levelLabel = (() => {
    const lvl = String(program?.level || program?.target_level || "");
    return lvl ? enumLabel(lvl) : "";
  })();
  const todayProgramCompleted = schedule?.current?.status === "completed";
  const preparedDate = plannedOccurrence?.target_date ?? localDateKey();
  const effectiveWeekPhase = phaseFromPlan(preparedPlan, weekPhase);
  const programPlace = program ? programLocation(program) || String(goals.location || "gym") : "gym";
  const heroPlace = programPlace === "home" || programPlace === "outdoor" ? programPlace : "gym";

  useEffect(() => {
    if (!offline.context) return;
    const context = offline.context;
    setProgram(context.program);
    setGoals({ ...context.profile.goals, sex: context.profile.anthropometry.sex || context.profile.goals.sex || "" });
    setSchedule(context.schedule);
    setLoading(false);
  }, [offline.context]);

  useEffect(() => {
    let cancelled = false;
    if (!program || !getStoredToken() || !isOnline()) {
      setPreparedPlan(offline.context?.plans.find(row => row.scheduled_date === preparedDate && row.day_index === preparedDayIndex && row.week_phase === weekPhase && row.readiness === "normal")?.plan ?? null);
      return () => {
        cancelled = true;
      };
    }
    void fetchPlannedWorkoutPlan({
      programId: program.id,
      scheduledDate: preparedDate,
      dayIndex: preparedDayIndex,
      weekPhase,
    }).then((plan) => {
      if (!cancelled) setPreparedPlan(plan);
    }).catch(() => {
      if (!cancelled) setPreparedPlan(null);
    });
    return () => {
      cancelled = true;
    };
  }, [preparedDate, preparedDayIndex, program, weekPhase, offline.context]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const cachedExercises = await readCachedExercises();
        if (!cancelled && cachedExercises.length) {
          setHubCatalog(cachedExercises);
          setExerciseCount(cachedExercises.length);
        }
        const store = useWorkoutStore.getState();
        if (
          !store.activeWorkout ||
          store.activeWorkout.status === "completed" ||
          store.activeWorkout.status === "skipped"
        ) {
          const session = await findResumableSession();
          if (session) await restoreSessionIntoStore(session);
        }

        if (getStoredToken() && isOnline()) {
          const [programs, myPrograms, profile, scheduleOverview, recurringSchedule, exercises] = await Promise.all([
            fetchPrograms({ templatesOnly: true }),
            fetchMyPrograms().catch(() => ({ items: [] })),
            fetchMyProfile().catch(() => null),
            fetchWorkoutSchedule().catch(() => null),
            fetchWorkoutScheduleSettings().catch(() => null),
            fetchExerciseCatalog().catch(() => null),
          ]);
          const g = (profile?.goals as Record<string, unknown>) || {};
          const anthropometry = (profile?.anthropometry as Record<string, unknown>) || {};
          const goalsWithSex = { ...g, sex: anthropometry.sex || g.sex || "" };
          const activeId = String(g.active_program_id || "");
          const active = activeId
            ? [...programs.items, ...myPrograms.items].find((p) => p.id === activeId)
              ?? await fetchProgram(activeId)
            : null;
          if (!cancelled) {
            setGoals(goalsWithSex);
            setProgram(active);
            setSchedule(scheduleOverview);
            setScheduleSettings(recurringSchedule);
            if (exercises) {
              setHubCatalog(exercises);
              setExerciseCount(exercises.length);
              void cacheExercises(exercises);
            }
          }
        }
      } catch (err) {
        if (!cancelled) setError(toUserMessage(err, "Не удалось загрузить тренировки"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (location.hash !== "#schedule" || !scheduleSettings) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById("schedule")?.focus({ preventScroll: true });
      document.getElementById("schedule")?.scrollIntoView({ behavior: preferredScrollBehavior(), block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.hash, scheduleSettings]);

  async function saveRecurringSchedule(input: { days: number[]; startTime: string }) {
    const saved = await saveWorkoutScheduleSettings(input);
    setScheduleSettings(saved);
    setSchedule(await fetchWorkoutSchedule().catch(() => schedule));
    trackEvent("schedule_saved", { days_count: saved.days.length, source: "train_hub" });
  }

  async function startToday(short = false) {
    if (!program || starting) return;
    if (todayProgramCompleted) {
      setError("Сегодняшняя тренировка программы уже выполнена.");
      return;
    }
    if (!canStartProgramNow) {
      setError("Следующая тренировка ещё не наступила. Пока можно подготовить замены.");
      return;
    }
    if (canResume && resumeId) {
      navigate(`/workouts/active/${resumeId}`);
      return;
    }
    const startOwner = useUserStore.getState().user?.id;
    if (!startOwner) return;
    const cycleReadiness = await readiness.requestReadiness();
    if (cycleReadiness === null) return;
    setStarting(true);
    setError(null);
    const startDayIndex = startableOccurrence?.day_index ?? dayIndex;
    try {
      if (useUserStore.getState().user?.id !== startOwner) return;
      const startInput = {
        ownerUserId: startOwner,
        warmupLocation: String(goals.location || "gym"),
        programId: program.id,
        dayIndex: startDayIndex,
        scheduledDate: startableOccurrence?.target_date ?? (short ? localDateKey() : undefined),
        expectedOriginalDate: startableOccurrence?.original_date,
        weekPhase,
        cycleReadiness,
      };
      const shortWorkout = short ? await shortPreview.choose(await loadProgramPlanForShortPreview(startInput)) : undefined;
      if (shortWorkout === null || useUserStore.getState().user?.id !== startOwner) return;
      if (isOnline() && getStoredToken()) {
        const ex = await fetchExerciseCatalog();
        await cacheExercises(ex);
        setCatalog(ex);
      } else {
        const cached = await readCachedExercises();
        if (cached.length) setCatalog(cached);
      }

      if (useUserStore.getState().user?.id !== startOwner) return;
      if (!startableOccurrence?.original_date) {
        const { start, goalsPatch: startPatch } = ensureProgramStartDate(goals, program.id);
        const cursorPatch = cursorGoalsPatch(
          program.id,
          {
            nextDayIndex: startDayIndex,
            weekPhase,
            phaseSource: cursor?.phaseSource ?? "auto",
            workoutsInPhase: cursor?.workoutsInPhase ?? 0,
            startedAt: start,
          },
          localDateKey(),
        );
        const goalsMerged = { ...goals, ...(startPatch || {}), ...cursorPatch };
        if (isOnline() && getStoredToken()) {
          try {
            const profile = await updateMyProfile({ goals: { ...(startPatch || {}), ...cursorPatch } });
            if (useUserStore.getState().user?.id !== startOwner) return;
            setGoals((profile.goals as Record<string, unknown>) || goalsMerged);
          } catch {
            if (useUserStore.getState().user?.id !== startOwner) return;
            setGoals(goalsMerged);
          }
        } else {
          setGoals(goalsMerged);
        }
      }

      const session = await startProgramSession({ ...startInput, shortWorkout });
      if (useUserStore.getState().user?.id !== session.ownerUserId) return;
      useWorkoutStore.getState().hydrateSession(session);
      const { workout, clientId } = session;
      const plan = workout.plan as WorkoutPlan;
      const effectivePhase = phaseFromPlan(plan, weekPhase);
      trackEvent("program_started", {
        program_id: program.id,
        day_index: startDayIndex,
        source: "train_hub",
        week_phase: effectivePhase,
        load_adjusted: Boolean(plan.load_adjustment),
      });
      navigate(`/workouts/active/${clientId}`);
    } catch (err) {
      setError(toUserMessage(err, "Не удалось начать тренировку"));
    } finally {
      setStarting(false);
    }
  }

  return (
    <section>
      <Header title="Упражнения" subtitle="Программы тренировок и свой день" />
      <OfflineWorkoutPreparationStatus preparedAt={offline.preparedAt} error={offline.error} tooLarge={offline.tooLarge} preparing={offline.preparing} preparationDays={offline.preparationDays} onPrepareRange={offline.prepareRange} />
      <div className="space-y-3">
        {error ? <StatusNotice tone="danger">{error}</StatusNotice> : null}
        {loading ? <p className="text-sm text-tg-hint">Загрузка…</p> : null}

        {canResume ? (
          <AppCard tone="ember" className="p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-tg-hint">В работе</p>
            <p className="mt-1 text-base font-semibold">
              {activeWorkout?.title || "Активная тренировка"}
            </p>
            <button
              type="button"
              onClick={() => navigate(`/workouts/active/${resumeId}`)}
              className={`${buttonClass()} mt-3 w-full`}
            >
              Продолжить
            </button>
          </AppCard>
        ) : program && todayProgramCompleted ? (
          <AppCard tone="success" className={`train-program-hero train-program-hero-${heroPlace} p-4`}>
            <p className="text-xs font-medium uppercase tracking-wide text-tg-hint">Моя программа</p>
            <p className="mt-1 text-base font-semibold">Тренировка выполнена</p>
            <p className="mt-1 text-xs text-tg-hint">
              {schedule?.current?.title || programDayLabel(program.name)} — результат сохранён.
            </p>
            <Link
              to="/progress"
              className={`${buttonClass()} mt-3 w-full`}
            >
              Открыть прогресс
            </Link>
            {plannedOccurrence ? (
              <PlannedWorkoutEditor
                programId={program.id}
                scheduledDate={preparedDate}
                dayIndex={preparedDayIndex}
                weekPhase={weekPhase}
                disabled={starting}
              />
            ) : null}
          </AppCard>
        ) : program ? (
          <AppCard tone="ember" className={`train-program-hero train-program-hero-${heroPlace} p-4`}>
            <p className="text-xs font-medium uppercase tracking-wide text-tg-hint">
              {canStartProgramNow ? "Моя программа" : "Следующая тренировка"}
            </p>
            <p className="mt-1 text-base font-semibold">{programDayLabel(program.name)}</p>
            <p className="mt-1 text-sm text-tg-hint">
              {dayTitle} · {phaseMetaFromName(effectiveWeekPhase).label}
              {levelLabel ? ` · ${levelLabel}` : ""}
            </p>
            {preparedPlan?.load_adjustment_label ? (
              <p className="app-card-inset mt-2 px-3 py-2 text-xs text-tg-hint">
                {preparedPlan.load_adjustment_label}. Базовая фаза программы не сдвигается.
              </p>
            ) : null}
            {canStartProgramNow ? (
              <button
                type="button"
                disabled={starting}
                onClick={() => void startToday()}
                className={`${buttonClass()} mt-3 w-full`}
              >
                {starting ? "Стартуем…" : `Начать · ${dayTitle}`}
              </button>
            ) : (
              <p className="app-card-inset mt-3 px-3 py-2.5 text-center text-xs text-tg-hint">
                До дня тренировки доступны просмотр плана и подготовка замен.
              </p>
            )}
            {canStartProgramNow ? (
              <button type="button" onClick={() => void startToday(true)} disabled={starting}
                className={`${buttonClass("secondary")} mt-2 w-full`}>
                Короткая тренировка
              </button>
            ) : null}
            <PlannedWorkoutEditor
              programId={program.id}
              scheduledDate={preparedDate}
              dayIndex={preparedDayIndex}
              weekPhase={weekPhase}
              disabled={starting}
            />
            {!isOnline() ? (
              <p className="mt-1 text-center text-[11px] text-tg-hint">
                Ранее загруженный день можно подготовить без сети. Изменения отправим при подключении.
              </p>
            ) : null}
            <Link to="/" className="mt-2 block text-center text-xs text-tg-link">
              Выбрать день / неделю на главной
            </Link>
          </AppCard>
        ) : !loading && !error ? (
          <AppCard tone="indigo" className="p-4">
            <p className="text-sm font-semibold">Нет активной программы</p>
            <p className="mt-1 text-xs text-tg-hint">
              Выберите сплит — здесь появится быстрый старт.
            </p>
            <Link
              to="/programs"
              className={`${buttonClass()} mt-3 w-full`}
            >
              Выбрать программу
            </Link>
          </AppCard>
        ) : null}

        {scheduleSettings ? (
          <WorkoutScheduleSettingsCard
            settings={scheduleSettings}
            disabled={!isOnline()}
            onSave={saveRecurringSchedule}
          />
        ) : null}

        <ExerciseHubCards exerciseCount={exerciseCount} />
        <Link to="/workouts?focus=search" aria-label="Найти упражнение" className="app-card app-card-indigo flex min-h-11 items-center gap-2 px-4 py-3 text-sm text-tg-hint">
          <span aria-hidden="true" className="text-lg text-tg-link">⌕</span>
          Найти подходящее упражнение
        </Link>
        <ExerciseHubDiscovery catalog={hubCatalog} history={[]} />

        <Link to="/" className={`${buttonClass("secondary")} w-full`}>
          ← На главную · «Сегодня»
        </Link>
      </div>
      <PreWorkoutReadinessDialog
        open={readiness.open}
        onChoose={readiness.chooseReadiness}
        onClose={readiness.cancelReadiness}
      />
      {shortPreview.plan ? <ShortWorkoutDialog plan={shortPreview.plan}
        location={String(goals.location || "gym")} onAnswer={shortPreview.answer} /> : null}
    </section>
  );
}
