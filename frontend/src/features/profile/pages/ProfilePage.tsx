/**
 * Profile: body metrics, active program, supplements, notification schedule.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { getStoredToken } from "@/api/client";
import {
  fetchNotificationSettings,
  saveNotificationSettings,
} from "@/api/notifications";
import { fetchMyPrograms, fetchPrograms } from "@/api/programs";
import {
  addCustomSupplement,
  addSupplementFromCatalog,
  fetchSupplementStack,
  fetchTodaySupplementIntakes,
  entrySchema as supplementEntrySchema,
  markSupplementIntake,
  markSupplementIntakeGroup,
  removeSupplement,
  saveSupplementStack,
  type SupplementCatalogItem,
  type SupplementEntry,
  type SupplementIntakeDay,
} from "@/api/supplements";
import { fetchMyProfile, updateMyProfile } from "@/api/users";
import { Header } from "@/components/layout/Header";
import { DecimalInput } from "@/components/DecimalInput";
import { CollapsibleFilterPanel } from "@/components/ui/CollapsibleFilterPanel";
import { enqueueProfileUpdate, flushSyncQueue, hasQueuedProfileUpdate } from "@/db/syncQueue";
import { CycleTrainingSettings } from "@/features/profile/components/CycleTrainingSettings";
import { LinkEmailCard } from "@/features/profile/components/LinkEmailCard";
import { DiaryExportCard } from "@/features/profile/components/DiaryExportCard";
import { ExerciseDetailModal } from "@/features/workout/components/ExerciseDetailModal";
import { fetchExerciseCatalog } from "@/api/exercises";
import type { Exercise } from "@/types/workout";
import { useUserStore } from "@/store/userStore";
import {
  ACTIVITY_OPTIONS,
  MANUAL_CALORIE_TARGET_MAX,
  MANUAL_CALORIE_TARGET_MIN,
  ageFromBirthDate,
  birthYearFromDate,
  previewEnergyTargets,
} from "@/utils/energyTargets";
import { isOnline } from "@/utils/network";
import type { Program } from "@/types/workout";
import {
  programDays,
  programSex,
  recommendPrograms,
} from "@/utils/programRecommend";
import { OTP_DRAFT_LINK_KEY, readOtpDraft } from "@/utils/otpDraft";
import { toUserMessage } from "@/utils/errors";
import { programDayLabel } from "@/utils/localization";
import { programDurationLabel } from "@/utils/programDuration";
import { PlusBadge } from "@/features/subscription/components/PlusBadge";
import { hasPlus, plusValidUntilText } from "@/features/subscription/subscriptionAccess";
import { compareProgramToProfile, programMismatchSummary } from "@/utils/programCompatibility";
import { confirmAction } from "@/lib/telegram";
import { resolveAutoAdvanceSetting } from "@/utils/workoutSession";
import { useRecoverableDraft } from "@/hooks/useRecoverableDraft";
import { DraftRecoveryNotice } from "@/components/ui/DraftRecoveryNotice";
import { useProfileValidation } from "@/features/profile/hooks/useProfileValidation";
import { ProfileFieldError } from "@/features/profile/components/ProfileFieldError";

const SEX_OPTIONS = [
  { id: "male", label: "Мужской" },
  { id: "female", label: "Женский" },
  { id: "unspecified", label: "Не указан" },
] as const;

const GOAL_OPTIONS = [
  { id: "lose_fat", label: "Похудение" },
  { id: "gain_muscle", label: "Набор" },
  { id: "maintain", label: "Поддержание" },
] as const;

const JOINT_LIMIT_OPTIONS = [
  { id: "no_knee", label: "Щадящая нагрузка на колени" },
  { id: "no_spine", label: "Щадящая нагрузка на позвоночник" },
  { id: "shoulder_sensitive", label: "Щадящая нагрузка на плечевые суставы" },
] as const;

type TabId = "body" | "program" | "supplements" | "account";

const PROFILE_TABS: readonly TabId[] = ["body", "program", "supplements", "account"];

function profileTabFromQuery(value: string | null): TabId {
  return PROFILE_TABS.includes(value as TabId) ? value as TabId : "body";
}

const SUPPLEMENT_SLOT_PRESETS: { id: string; label: string }[] = [
  { id: "pre_workout", label: "До тренировки (−45 мин)" },
  { id: "during_workout", label: "Во время тренировки" },
  { id: "post_workout", label: "После тренировки (+30 мин)" },
  { id: "09:00", label: "09:00" },
  { id: "10:00", label: "10:00" },
  { id: "12:00", label: "12:00" },
  { id: "18:00", label: "18:00" },
  { id: "21:00", label: "21:00" },
  { id: "21:30", label: "21:30" },
];

type SuppDaysMode = "every" | "workout" | "rest";
type SuppScheduleRow = { slot: string; days: SuppDaysMode };

function normalizeSuppDays(raw: unknown): SuppDaysMode {
  const v = String(raw || "every").trim().toLowerCase();
  if (v === "workout" || v === "workout_day" || v === "training" || v === "train") return "workout";
  if (
    v === "rest" ||
    v === "rest_day" ||
    v === "off" ||
    v === "non_workout" ||
    v === "no_workout" ||
    v === "recovery"
  ) {
    return "rest";
  }
  return "every";
}

function scheduleFromEntry(item: {
  times?: string[];
  schedule?: Array<{ slot?: string; days?: string }>;
}): SuppScheduleRow[] {
  const raw = item.schedule;
  if (Array.isArray(raw) && raw.length) {
    return raw
      .map((r) => {
        const slot = String(r.slot || "").trim();
        const days = normalizeSuppDays(r.days);
        return slot ? ({ slot, days } as SuppScheduleRow) : null;
      })
      .filter((x): x is SuppScheduleRow => Boolean(x));
  }
  return (item.times || [])
    .map((s) => String(s).trim())
    .filter(Boolean)
    .map((slot) => ({ slot, days: "every" as const }));
}

function formatScheduleLabel(rows: SuppScheduleRow[]): string {
  if (!rows.length) return "";
  return rows
    .map((r) => {
      const preset = SUPPLEMENT_SLOT_PRESETS.find((p) => p.id === r.slot);
      const slot = preset?.label || r.slot;
      if (r.days === "workout") return `${slot} (тренировка)`;
      if (r.days === "rest") return `${slot} (без тренировки)`;
      return slot;
    })
    .join(" · ");
}


function numOrEmpty(v: unknown): string {
  if (v == null || v === "") return "";
  return String(v);
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

const PROGRAM_TYPE_LABELS: Record<string, string> = {
  full_body: "Всё тело",
  full_body_alt: "Всё тело A/B",
  upper_lower: "Верх/низ",
  push_pull_legs: "Жим/тяга/ноги",
  home_express: "Дома",
  strength: "Сила",
  hypertrophy: "Гипертрофия",
  mobility: "Мобильность",
  conditioning: "Кардио",
  custom: "Своя",
};

const PROGRAM_LEVEL_LABELS: Record<string, string> = {
  beginner: "Новичок",
  intermediate: "Опытный",
  advanced: "Продвинутый",
};

function scheduleOfProgram(program: Program): Array<Record<string, unknown>> {
  const raw =
    (program.structure?.schedule as unknown[]) ||
    (program.structure?.days as unknown[]) ||
    [];
  return Array.isArray(raw)
    ? raw.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    : [];
}

function dayExerciseRowsProfile(day: Record<string, unknown>): Array<{
  key: string;
  name: string;
  exerciseId?: string;
  sets?: string;
  reps?: string;
  restSec?: number;
}> {
  const exercises = Array.isArray(day.exercises) ? day.exercises : [];
  if (exercises.length) {
    return exercises.map((raw, idx) => {
      const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const name = String(
        item.exercise_name || item.name_ru || item.name || item.title || `Упражнение ${idx + 1}`,
      );
      const sets =
        item.sets != null
          ? String(item.sets)
          : item.target_sets != null
            ? String(item.target_sets)
            : undefined;
      const reps =
        item.reps != null
          ? String(item.reps)
          : item.target_reps != null
            ? String(item.target_reps)
            : undefined;
      const restRaw = item.rest_sec ?? item.rest_time_sec;
      const restSec =
        restRaw != null && Number.isFinite(Number(restRaw)) ? Number(restRaw) : undefined;
      const exerciseId =
        item.exercise_id != null
          ? String(item.exercise_id)
          : item.id != null
            ? String(item.id)
            : undefined;
      return {
        key: String(exerciseId || `${name}-${idx}`),
        name,
        sets,
        reps,
        restSec,
      };
    });
  }
  const ids = Array.isArray(day.exercise_ids) ? day.exercise_ids : [];
  return ids.map((id, idx) => ({
    key: String(id ?? idx),
    name: `Упражнение ${idx + 1}`,
  }));
}


function normalizeExerciseName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveExerciseFromCatalog(
  row: { name: string; exerciseId?: string },
  byId: Map<string, Exercise>,
  byName: Map<string, Exercise>,
): Exercise | null {
  if (row.exerciseId && byId.has(row.exerciseId)) {
    return byId.get(row.exerciseId) ?? null;
  }
  const exact = byName.get(normalizeExerciseName(row.name));
  if (exact) return exact;
  const needle = normalizeExerciseName(row.name);
  for (const [name, ex] of byName) {
    if (name.includes(needle) || needle.includes(name)) return ex;
  }
  return null;
}

function placeholderExerciseFromRow(row: {
  name: string;
  exerciseId?: string;
}): Exercise {
  return {
    id: row.exerciseId || "00000000-0000-4000-8000-000000000001",
    name_ru: row.name,
    muscle_group: "",
    equipment: null,
    description: "Карточка из программы. Полное описание появится после синхронизации каталога.",
    technique: "Выполняйте движение подконтрольно, сохраняя нейтраль корпуса.",
    common_mistakes: null,
    difficulty: 1,
    video_url: null,
    animation_url: null,
    thumbnail_url: null,
    media_duration_sec: null,
    media_source: "none",
    tags: [],
  };
}

function programMetaLine(program: Program): string {
  const st = (program.structure || {}) as Record<string, unknown>;
  const days = programDays(program);
  const lvlRaw = (program.level || program.target_level || "").toLowerCase();
  const lvl = PROGRAM_LEVEL_LABELS[lvlRaw] || program.level || program.target_level || "";
  const type = PROGRAM_TYPE_LABELS[program.workout_type] ?? program.workout_type;
  const loc = String(st.location || "");
  const locLabel = loc === "home" ? "Дом" : loc === "gym" ? "Зал" : loc === "outdoor" ? "Улица" : loc;
  return [type, lvl, locLabel, days ? `${days} дн.` : "", programDurationLabel(program) || ""]
    .filter(Boolean)
    .join(" · ");
}


export function ProfilePage() {
  const supplementCatalogLabelId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const setUser = useUserStore((s) => s.setUser);
  const storeUser = useUserStore((s) => s.user);

  // Prefer body tab if user is mid email-OTP (return from Mail app / WebView reload).
  const [tab, setTab] = useState<TabId>(() =>
    readOtpDraft(OTP_DRAFT_LINK_KEY) ? "account" : profileTabFromQuery(searchParams.get("section")),
  );
  const [dirtyTabs, setDirtyTabs] = useState<Set<TabId>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState<string | null>(null);

  const [sex, setSex] = useState("unspecified");
  const [manualCalorieTarget, setManualCalorieTarget] = useState("");
  const [weight, setWeight] = useState("");
  const [targetWeight, setTargetWeight] = useState("");
  const [height, setHeight] = useState("");
  const [age, setAge] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [activity, setActivity] = useState("moderate");
  const [primaryGoal, setPrimaryGoal] = useState("maintain");
  const [adjPct, setAdjPct] = useState("0");
  const [daysPerWeek, setDaysPerWeek] = useState("3");

  const [programs, setPrograms] = useState<Program[]>([]);
  const [activeProgramId, setActiveProgramId] = useState("");
  const [programSearch, setProgramSearch] = useState("");
  const [programTypeFilter, setProgramTypeFilter] = useState("");
  const [programLevelFilter, setProgramLevelFilter] = useState("");
  const [programSexFilter, setProgramSexFilter] = useState("");
  const [expandedProgramId, setExpandedProgramId] = useState<string | null>(null);
  const [programDayOpen, setProgramDayOpen] = useState<Record<string, boolean>>({});
  const [profileGoalsKeep, setProfileGoalsKeep] = useState<Record<string, unknown>>({});
  const [autoAssignedProgram, setAutoAssignedProgram] = useState(false);
  const [exerciseCatalog, setExerciseCatalog] = useState<Exercise[]>([]);
  const [detailExercise, setDetailExercise] = useState<Exercise | null>(null);

  const [stack, setStack] = useState<SupplementEntry[]>([]);
  const [catalog, setCatalog] = useState<SupplementCatalogItem[]>([]);
  const [pickerKey, setPickerKey] = useState("");
  const [customName, setCustomName] = useState("");
  const [customDose, setCustomDose] = useState("");
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [intakes, setIntakes] = useState<SupplementIntakeDay | null>(null);
  const [supEnabled, setSupEnabled] = useState(true);
  /** Body tab: quick essentials vs full measures / advanced energy. */
  const [bodyAdvanced, setBodyAdvanced] = useState(false);
  const [autoAdvanceExercises, setAutoAdvanceExercises] = useState(true);
  const [autoAdvanceSaving, setAutoAdvanceSaving] = useState(false);
  const bodyDraft = useRecoverableDraft({
    owner: storeUser?.id, context: "profile:body", ready: !loading,
    value: { sex, manualCalorieTarget, targetWeight, height, age, birthDate, activity, primaryGoal, adjPct,
      limitations: profileGoalsKeep.limitations, cycleEnabled: profileGoalsKeep.cycle_training_enabled === true },
    restore: (draft) => {
      setSex(draft.sex); setManualCalorieTarget(draft.manualCalorieTarget); setTargetWeight(draft.targetWeight);
      setHeight(draft.height); setAge(draft.age); setBirthDate(draft.birthDate); setActivity(draft.activity);
      setPrimaryGoal(draft.primaryGoal); setAdjPct(draft.adjPct);
      setProfileGoalsKeep((current) => ({ ...current, limitations: draft.limitations, cycle_training_enabled: draft.cycleEnabled }));
      markDirty("body");
    },
  });
  const programDraft = useRecoverableDraft({
    owner: storeUser?.id, context: "profile:program", ready: !loading,
    value: { activeProgramId, daysPerWeek },
    restore: (draft) => { setActiveProgramId(draft.activeProgramId); setDaysPerWeek(draft.daysPerWeek); markDirty("program"); },
  });
  const supplementDraft = useRecoverableDraft({
    owner: storeUser?.id, context: "profile:supplements", ready: !loading,
    value: { stack, pickerKey, customName, customDose },
    validate: (draft) => draft.stack.every((entry) => supplementEntrySchema.safeParse(entry).success),
    restore: (draft) => {
      setStack(draft.stack.map((entry) => supplementEntrySchema.parse(entry)));
      setPickerKey(draft.pickerKey); setCustomName(draft.customName); setCustomDose(draft.customDose); markDirty("supplements");
    },
  });
  const validation = useProfileValidation({ height, age, birthDate, targetWeight, manualCalorieTarget, sex });
  const currentDraft = tab === "body" ? bodyDraft : tab === "program" ? programDraft : tab === "supplements" ? supplementDraft : null;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!getStoredToken()) {
        setLoading(false);
        setError("Нужна авторизация");
        return;
      }
      try {
        const [p, prog, myPrograms, sup, nset, exCatalog, todayIntakes] = await Promise.all([
          fetchMyProfile(),
          fetchPrograms({ templatesOnly: true }).catch(() => ({ items: [] as Program[] })),
          fetchMyPrograms().catch(() => ({ items: [] as Program[] })),
          fetchSupplementStack().catch(() => ({ items: [], catalog: [] })),
          fetchNotificationSettings().catch(() => null),
          fetchExerciseCatalog().catch(() => [] as Exercise[]),
          fetchTodaySupplementIntakes().catch(() => null),
        ]);
        if (cancelled) return;
setAuthEmail(p.auth_email ?? null);
        
        const a = asRecord(p.anthropometry);
        const g = asRecord(p.goals);
        setProfileGoalsKeep(g);
        setAutoAdvanceExercises(resolveAutoAdvanceSetting(g.auto_advance_exercises, true));
        const rawSex = String(a.sex || g.sex || "").toLowerCase();
        const sexFromProfile = rawSex === "female" || rawSex === "male" ? rawSex : "unspecified";
        setSex(sexFromProfile);
        setManualCalorieTarget(numOrEmpty(g.manual_calorie_target));
        if (sexFromProfile === "male" || sexFromProfile === "female") {
          setProgramSexFilter(sexFromProfile);
        }
        setWeight(numOrEmpty(a.weight_kg));
        setTargetWeight(numOrEmpty(g.target_weight_kg));
        setHeight(numOrEmpty(a.height_cm));
        {
          const bd = String(a.birth_date || "").slice(0, 10);
          setBirthDate(bd);
          const fromBirth = ageFromBirthDate(bd);
          // Prefer live age from birth date; fall back to stored age
          setAge(fromBirth != null ? String(fromBirth) : numOrEmpty(a.age));
          // If user had birth_date but UI was in "quick" mode, surface advanced once
          if (bd) setBodyAdvanced(true);
        }
        setActivity(String(g.activity_level || a.activity_level || "moderate"));
        setPrimaryGoal(String(g.primary_goal || "maintain"));
        setAdjPct(
          numOrEmpty(
            g.calorie_adjustment_pct ??
              (g.primary_goal === "lose_fat" ? -15 : g.primary_goal === "gain_muscle" ? 10 : 0),
          ),
        );
        setDaysPerWeek(numOrEmpty(g.days_per_week || 3));
        const existingActive = String(g.active_program_id || "");
        setActiveProgramId(existingActive);
        const programItems = [...(prog.items || []), ...(myPrograms.items || [])];
        setPrograms(programItems);
        if (exCatalog.length) {
          setExerciseCatalog(exCatalog);
        }

        // Auto-assign recommended program if user has none yet
        if (!existingActive && prog.items.length && sexFromProfile !== "unspecified") {
          const rec = recommendPrograms(
            prog.items,
            {
              primaryGoal: String(g.primary_goal || "maintain"),
              level: String(g.level || "beginner"),
              daysPerWeek: Number(g.days_per_week) || 3,
              equipment: Array.isArray(g.equipment) ? (g.equipment as string[]) : [],
              sex: sexFromProfile,
              location: String(g.location || ""),
              limitations: Array.isArray(g.limitations)
                ? (g.limitations as string[])
                : (g.limitations as string | null) || null,
            },
            1,
          );
          if (rec[0]) {
            setActiveProgramId(rec[0].id);
            setAutoAssignedProgram(true);
            setExpandedProgramId(rec[0].id);
            // Persist quietly so home/recommendations use it immediately
            if (isOnline() && getStoredToken()) {
              try {
                const saved = await updateMyProfile({
                  goals: {
                    active_program_id: rec[0].id,
                    recommended_program_id: rec[0].id,
                    recommended_program_at: new Date().toISOString(),
                  },
                });
                if (!cancelled) {
                  setProfileGoalsKeep(saved.goals);
                  setDaysPerWeek(numOrEmpty(saved.goals.days_per_week || 3));
                }
              } catch {
                // keep local selection; user can save manually
              }
            }
          }
        }

        setStack(sup.items || []);
        setCatalog(sup.catalog || []);
        setPickerKey("");
        setIntakes(todayIntakes);
        if (nset?.settings) {
          const su = asRecord(nset.settings.supplements);
          setSupEnabled(su.enabled !== false);
        }
      } catch (err) {
        if (!cancelled) setError(toUserMessage(err, "Не удалось загрузить профиль"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const preview = useMemo(
    () =>
      previewEnergyTargets({
        sex,
        manualCalorieTarget: Number(manualCalorieTarget) || null,
        weightKg: Number(weight) || null,
        heightCm: Number(height) || null,
        age: Number(age) || null,
        birthDate: birthDate || null,
        activityLevel: activity,
        daysPerWeek: Number(daysPerWeek) || null,
        primaryGoal,
        calorieAdjustmentPct: Number(adjPct),
      }),
    [activity, adjPct, age, birthDate, daysPerWeek, height, manualCalorieTarget, primaryGoal, sex, weight],
  );

  const intakeGroups = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof intakes>["items"]>();
    for (const item of intakes?.items ?? []) {
      const group = groups.get(item.scheduled_at) ?? [];
      group.push(item);
      groups.set(item.scheduled_at, group);
    }
    return [...groups.entries()];
  }, [intakes]);

  const catalogByKey = useMemo(() => {
    const map = new Map<string, SupplementCatalogItem>();
    for (const c of catalog) map.set(c.key, c);
    return map;
  }, [catalog]);

  const activeProgram = programs.find((p) => p.id === activeProgramId) || null;
  const savedProgramId = String(profileGoalsKeep.active_program_id || "");
  const trainingDays = Number(daysPerWeek) || 3;
  const trainingDaysPatch = trainingDays === (Number(profileGoalsKeep.days_per_week) || 3)
    ? {} : { days_per_week: trainingDays };
  const unusedCatalog = catalog.filter((c) => !stack.some((s) => s.key === c.key && !s.custom));
  const selectedSupplement = catalogByKey.get(pickerKey);

  const recommendedPrograms = useMemo(
    () =>
      recommendPrograms(
        programs.filter((program) => !program.owner_id),
        {
          primaryGoal,
          level: String(profileGoalsKeep.level || "beginner"),
          daysPerWeek: Number(daysPerWeek) || undefined,
          equipment: Array.isArray(profileGoalsKeep.equipment)
            ? (profileGoalsKeep.equipment as string[])
            : [],
          sex: sex === "unspecified" ? null : sex,
          location: String(profileGoalsKeep.location || ""),
          limitations: Array.isArray(profileGoalsKeep.limitations)
            ? (profileGoalsKeep.limitations as string[])
            : (profileGoalsKeep.limitations as string | null) || null,
        },
        3,
      ),
    [programs, primaryGoal, daysPerWeek, sex, profileGoalsKeep],
  );

  const recommendedProgram = recommendedPrograms[0] || null;
  const recommendedIds = useMemo(
    () => new Set(recommendedPrograms.map((p) => p.id)),
    [recommendedPrograms],
  );

  const programTypes = useMemo(() => {
    const set = new Set(programs.map((p) => p.workout_type).filter(Boolean));
    return Array.from(set);
  }, [programs]);

  const filteredPrograms = useMemo(() => {
    const q = programSearch.trim().toLowerCase();
    return programs.filter((p) => {
      if (q) {
        const hay = [p.name, p.description || "", p.workout_type || "", p.level || ""]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (programTypeFilter && p.workout_type !== programTypeFilter) return false;
      if (programLevelFilter) {
        const lvl = (p.level || p.target_level || "").toLowerCase();
        if (lvl !== programLevelFilter.toLowerCase()) return false;
      }
      if (programSexFilter === "male" || programSexFilter === "female") {
        const pSex = programSex(p).map((x) => x.toLowerCase());
        const isUnisex =
          pSex.length === 0 ||
          pSex.includes("any") ||
          pSex.includes("unisex") ||
          pSex.includes("all") ||
          (pSex.includes("male") && pSex.includes("female"));
        if (!isUnisex && !pSex.includes(programSexFilter)) return false;
      }
      return true;
    });
  }, [programs, programTypeFilter, programLevelFilter, programSexFilter, programSearch]);

  const exerciseById = useMemo(() => {
    const map = new Map<string, Exercise>();
    for (const ex of exerciseCatalog) map.set(ex.id, ex);
    return map;
  }, [exerciseCatalog]);

  const exerciseByName = useMemo(() => {
    const map = new Map<string, Exercise>();
    for (const ex of exerciseCatalog) map.set(normalizeExerciseName(ex.name_ru), ex);
    return map;
  }, [exerciseCatalog]);

  function openProgramExercise(row: { name: string; exerciseId?: string }) {
    const resolved = resolveExerciseFromCatalog(row, exerciseById, exerciseByName);
    setDetailExercise(resolved ?? placeholderExerciseFromRow(row));
  }

  function applyRecommendedProgram() {
    if (!recommendedProgram) return;
    setActiveProgramId(recommendedProgram.id);
    setExpandedProgramId(recommendedProgram.id);
    setAutoAssignedProgram(true);
    setDirtyTabs((current) => new Set(current).add("program"));
    setOk(`Рекомендуем: ${programDayLabel(recommendedProgram.name)}`);
  }

  
  async function saveBody() {
    if (saving) return;
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      const targetWeightNum = targetWeight ? Number(targetWeight) : null;
      const manualTargetNum = Number(manualCalorieTarget);
      const issue = validation.validate();
      if (issue) throw new Error(issue);
      const ageFromBirth = ageFromBirthDate(birthDate);
      const ageNum = ageFromBirth ?? (Number(age) || null);
      const anthropometry = {
        sex,
        height_cm: Number(height) || null,
        age: ageNum,
        birth_date: birthDate || null,
        birth_year: birthYearFromDate(birthDate),
        activity_level: activity,
      };
      const goals = {
        primary_goal: primaryGoal,
        activity_level: activity,
        calorie_adjustment_pct: Number(adjPct),
        manual_calorie_target: sex === "unspecified" ? manualTargetNum : null,
        target_weight_kg: targetWeightNum,
        ...trainingDaysPatch,
        ...(activeProgramId !== savedProgramId ? { active_program_id: activeProgramId || null } : {}),
        sex,
        limitations: profileGoalsKeep.limitations,
        cycle_training_enabled:
          sex === "male" ? false : profileGoalsKeep.cycle_training_enabled === true,
      };
      const owner = storeUser?.id;
      const canSend = isOnline() && Boolean(getStoredToken());
      if (canSend && owner && await hasQueuedProfileUpdate(owner)) {
        await flushSyncQueue(owner);
        if (await hasQueuedProfileUpdate(owner)) {
          throw new Error("Не удалось отправить ожидающие изменения профиля. Повторите сохранение.");
        }
      }
      if (useUserStore.getState().user?.id !== owner) throw new Error("Аккаунт изменился");
      if (canSend) {
        await updateMyProfile({ anthropometry, goals });
      } else {
        await enqueueProfileUpdate({ anthropometry, goals });
      }
      setProfileGoalsKeep((current) => ({ ...current, ...goals }));
      bodyDraft.clear();
      programDraft.clear();
      setOk("Профиль сохранён.");
      setDirtyTabs((current) => {
        const next = new Set(current);
        next.delete("body");
        return next;
      });
    } catch (err) {
      setError(toUserMessage(err, "Не удалось сохранить профиль"));
    } finally {
      setSaving(false);
    }
  }

  async function saveProgramOnly() {
    if (saving) return;
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      const goals = { active_program_id: activeProgramId || null, ...trainingDaysPatch };
      const saved = await updateMyProfile({ goals });
      setProfileGoalsKeep((current) => ({
        ...current,
        active_program_id: saved.goals.active_program_id,
        days_per_week: saved.goals.days_per_week,
      }));
      setDaysPerWeek((current) => current === daysPerWeek
        ? numOrEmpty(saved.goals.days_per_week || 3) : current);
      setAutoAssignedProgram(false);
      setOk(
        activeProgram
          ? `Активная программа: ${programDayLabel(activeProgram.name)}`
          : "Активная программа сброшена",
      );
      setDirtyTabs((current) => {
        const next = new Set(current);
        next.delete("program");
        return next;
      });
      programDraft.clear();
    } catch (err) {
      setError(toUserMessage(err, "Не удалось сохранить программу"));
    } finally {
      setSaving(false);
    }
  }

  async function persistStack(next: SupplementEntry[]) {
    if (saving) return;
    setSaving(true);
    try {
      setStack(next);
      const res = await saveSupplementStack(next);
      supplementDraft.clear(
        { stack: res.items, pickerKey: "", customName: "", customDose: "" },
        { stack: res.items, pickerKey, customName, customDose },
      );
      setStack(res.items);
      setCatalog(res.catalog);
      setIntakes(await fetchTodaySupplementIntakes());
    } finally {
      setSaving(false);
    }
  }

  async function toggleAutoAdvance() {
    if (autoAdvanceSaving || saving) return;
    const previous = autoAdvanceExercises;
    const next = !previous;
    setAutoAdvanceExercises(next);
    setProfileGoalsKeep((current) => ({
      ...current,
      auto_advance_exercises: next,
    }));
    try {
      localStorage.setItem("fitness_auto_advance_exercises", next ? "1" : "0");
    } catch {
      // The server or offline queue remains authoritative when storage is unavailable.
    }

    setAutoAdvanceSaving(true);
    setError(null);
    setOk(null);
    try {
      let queued = false;
      if (isOnline() && getStoredToken()) {
        try {
          await updateMyProfile({ goals: { auto_advance_exercises: next } });
        } catch {
          await enqueueProfileUpdate({ goals: { auto_advance_exercises: next } });
          queued = true;
        }
      } else {
        await enqueueProfileUpdate({ goals: { auto_advance_exercises: next } });
        queued = true;
      }
      setOk(
        queued
          ? "Настройка автоперехода сохранена на устройстве и синхронизируется."
          : "Настройка автоперехода сохранена.",
      );
    } catch (err) {
      setAutoAdvanceExercises(previous);
      setProfileGoalsKeep((current) => ({
        ...current,
        auto_advance_exercises: previous,
      }));
      try {
        localStorage.setItem("fitness_auto_advance_exercises", previous ? "1" : "0");
      } catch {
        // Nothing else to roll back when storage is unavailable.
      }
      setError(toUserMessage(err, "Не удалось сохранить настройку автоперехода"));
    } finally {
      setAutoAdvanceSaving(false);
    }
  }

  async function setSupplementRemindersEnabled(enabled: boolean) {
    setSupEnabled(enabled);
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      const current = await fetchNotificationSettings().catch(() => null);
      const base = (current?.settings as Record<string, unknown>) || {};
      const prevSup = (base.supplements as Record<string, unknown>) || {};
      const settings = {
        ...base,
        supplements: {
          ...prevSup,
          enabled,
        },
      };
      const saved = await saveNotificationSettings(settings);
      setProfileGoalsKeep((currentGoals) => ({
        ...currentGoals,
        notification_settings: saved.settings,
      }));
      setOk(
        enabled
          ? "Напоминания о добавках включены"
          : "Напоминания о добавках выключены",
      );
    } catch (err) {
      setSupEnabled(!enabled);
      setError(toUserMessage(err, "Не удалось обновить напоминания"));
    } finally {
      setSaving(false);
    }
  }

  const tabs: { id: TabId; label: string }[] = [
    { id: "body", label: "Тело и цели" },
    { id: "program", label: "Программа" },
    { id: "supplements", label: "Питание и добавки" },
    { id: "account", label: "Аккаунт" },
  ];

  function selectTab(nextTab: TabId) {
    setTab(nextTab);
    setSearchParams(nextTab === "body" ? {} : { section: nextTab }, { replace: true });
    setOk(null);
    setError(null);
  }

  async function chooseProgram(program: Program) {
    const mismatches = compareProgramToProfile(program, {
      primaryGoal,
      level: String(profileGoalsKeep.level || ""),
      daysPerWeek: Number(daysPerWeek) || undefined,
      equipment: Array.isArray(profileGoalsKeep.equipment) ? profileGoalsKeep.equipment as string[] : [],
      sex: sex === "unspecified" ? null : sex,
      location: String(profileGoalsKeep.location || ""),
      limitations: profileGoalsKeep.limitations as string[] | string | null,
    });
    if (mismatches.length) {
      const important = mismatches.some((item) => item.critical);
      const accepted = await confirmAction(
        `${important ? "Важно: программа не учитывает ограничение здоровья." : "Программа отличается от вашей анкеты."}\n\n${programMismatchSummary(mismatches)}.\n\nВсё равно выбрать?`,
      );
      if (!accepted) return;
    }
    setActiveProgramId(program.id);
    setAutoAssignedProgram(false);
    markDirty("program");
  }

  function markDirty(target: TabId = tab) {
    setDirtyTabs((current) => new Set(current).add(target));
  }

  const rawJointLimits = profileGoalsKeep.limitations;
  const selectedJointLimits = Array.isArray(rawJointLimits)
    ? rawJointLimits.map((item) => String(item).toLowerCase())
    : JOINT_LIMIT_OPTIONS.filter(({ id, label }) => {
        const text = String(rawJointLimits || "").toLowerCase();
        return text.includes(id) || text.includes(label.toLowerCase());
      }).map(({ id }) => id);

  function toggleJointLimit(id: string) {
    const next = selectedJointLimits.includes(id)
      ? selectedJointLimits.filter((item) => item !== id)
      : [...selectedJointLimits, id];
    setProfileGoalsKeep((current) => ({ ...current, limitations: next }));
    markDirty("body");
  }

  return (
    <section className="profile-page mx-auto max-w-4xl" onChangeCapture={() => setDirtyTabs((current) => new Set(current).add(tab))}>
      <Header title="Профиль" subtitle="Тело и цели, программа, питание, уведомления и аккаунт" />
      <fieldset disabled={loading || saving} className="min-w-0">
      {currentDraft ? <DraftRecoveryNotice dirty={currentDraft.dirty} available={currentDraft.available} disabled={saving} onDiscard={() => {
        currentDraft.discard();
        setDirtyTabs((current) => { const next = new Set(current); next.delete(tab); return next; });
      }} /> : null}
      {loading ? <p className="text-sm text-tg-hint">Загрузка…</p> : null}
      {error ? <div role="alert" className="app-card app-card-danger mb-3 p-3 text-sm">{error}</div> : null}
      {ok ? <div role="status" className="app-card app-card-success mb-3 p-3 text-sm">{ok}</div> : null}
      {(currentDraft ? currentDraft.dirty : dirtyTabs.has(tab)) ? (
        <div role="status" className="app-card app-card-warning mb-3 px-3 py-2 text-xs">
          Есть несохранённые изменения в этом разделе.
        </div>
      ) : null}

      <div className="profile-tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              selectTab(t.id);
            }}
            className={`profile-tab${tab === t.id ? " profile-tab-active" : ""}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "body" ? (
        <div className="space-y-4">
          <button
            type="button"
            aria-expanded={bodyAdvanced}
            onClick={() => setBodyAdvanced((value) => !value)}
            className="profile-secondary-action"
          >
            {bodyAdvanced ? "Скрыть дополнительные параметры" : "Дополнительные параметры тела и калорий"}
          </button>

          {bodyAdvanced ? (
            <div className="rounded-2xl bg-tg-secondary p-3 text-xs text-tg-hint">
              Здесь доступны дата рождения, замеры и подробный расчёт калорий. Почта и подписка перенесены в раздел{" "}
              <button type="button" className="font-medium text-tg-link" onClick={() => selectTab("account")}>«Аккаунт»</button>.
            </div>
          ) : (
            <div className="rounded-2xl bg-tg-secondary p-3 text-xs text-tg-hint">
              Пол, вес, рост, цель и дни в неделю — достаточно для калорий и программ.
              {authEmail ? (
                <span className="mt-1 block text-tg-text">Почта: {authEmail}</span>
              ) : (
                <button
                  type="button"
                  className="mt-1 block text-tg-link"
                  onClick={() => setBodyAdvanced(true)}
                >
                  Привязать электронную почту →
                </button>
              )}
            </div>
          )}

          <div className="app-card app-card-ocean p-4">
            <p className="mb-2 text-sm font-medium">Пол</p>
            <p className="mb-2 text-xs leading-5 text-tg-hint">
              Используется для отдельной линейки программ и примерного расчёта калорий.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {SEX_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setSex(o.id);
                    markDirty("body");
                  }}
                  className={[
                    "flex-1 rounded-xl px-3 py-2 text-sm",
                    sex === o.id ? "app-gradient-action text-white" : "bg-tg-bg",
                  ].join(" ")}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {sex === "unspecified" ? (
              <label className="mt-3 block text-xs text-tg-hint">
                Цель калорий на день
                <input
                  type="number"
                  inputMode="numeric"
                  min={MANUAL_CALORIE_TARGET_MIN}
                  max={MANUAL_CALORIE_TARGET_MAX}
                  step={50}
                  value={manualCalorieTarget}
                  {...validation.fieldProps("manualCalorieTarget")}
                  onChange={(event) => {
                    setManualCalorieTarget(event.target.value);
                    markDirty("body");
                  }}
                  placeholder="Например, 2100"
                  className="app-field mt-1 w-full"
                />
                <ProfileFieldError {...validation.feedbackProps("manualCalorieTarget")} />
                <span className="mt-1 block text-[11px] leading-snug">
                  Формула по полу не применяется.
                </span>
              </label>
            ) : null}
          </div>

          {sex === "female" || sex === "unspecified" ? (
            <CycleTrainingSettings
              enabled={profileGoalsKeep.cycle_training_enabled === true}
              onChange={(enabled) => {
                setProfileGoalsKeep((current) => ({
                  ...current,
                  cycle_training_enabled: enabled,
                }));
                markDirty("body");
              }}
            />
          ) : null}

          <div className="app-card app-card-indigo space-y-2 p-4">
            <p className="text-sm font-medium">Базовые данные</p>
            <div className="rounded-xl bg-tg-bg p-3 text-xs text-tg-hint">
              <div className="flex items-center justify-between gap-3">
                <span>Текущий вес</span>
                <span className="font-medium text-tg-text">
                  {weight ? `${String(weight).replace(".", ",")} кг` : "не указан"}
                </span>
              </div>
              <Link to="/measurements" className="mt-2 inline-block min-h-[44px] py-3 font-medium text-tg-text underline decoration-tg-link decoration-2 underline-offset-4">
                Изменить в замерах →
              </Link>
            </div>
            <label className="block text-xs text-tg-hint">
              Рост, см
              <DecimalInput
                min={80}
                max={250}
                value={height}
                {...validation.fieldProps("height")}
                onValueChange={setHeight}
                className="app-field mt-1 w-full"
              />
              <ProfileFieldError {...validation.feedbackProps("height")} />
            </label>
            <label className="block text-xs text-tg-hint">
              Дата рождения
              <input
                type="date"
                value={birthDate}
                {...validation.fieldProps("birthDate")}
                max={new Date().toISOString().slice(0, 10)}
                min="1920-01-01"
                onChange={(e) => {
                  const v = e.target.value;
                  setBirthDate(v);
                  const next = ageFromBirthDate(v);
                  if (next != null) setAge(String(next));
                }}
                className="app-field mt-1 w-full"
              />
              <ProfileFieldError {...validation.feedbackProps("birthDate")} />
            </label>
            {birthYearFromDate(birthDate) != null ? (
              <p className="text-[11px] text-tg-hint">
                Год рождения:{" "}
                <span className="font-medium text-tg-text">{birthYearFromDate(birthDate)}</span>
                {ageFromBirthDate(birthDate) != null
                  ? ` · полных лет: ${ageFromBirthDate(birthDate)}`
                  : ""}
              </p>
            ) : null}
            {!birthDate ? (
              <label className="block text-xs text-tg-hint">
                Возраст
                <input
                  type="number"
                  inputMode="numeric"
                  min={10}
                  max={100}
                  value={age}
                  {...validation.fieldProps("age")}
                  onChange={(e) => setAge(e.target.value)}
                  className="app-field mt-1 w-full"
                />
                <ProfileFieldError {...validation.feedbackProps("age")} />
              </label>
            ) : (
              <button
                type="button"
                className="text-[11px] text-tg-link"
                onClick={() => setBirthDate("")}
              >
                Указать возраст вручную (без даты)
              </button>
            )}
          </div>

          {bodyAdvanced ? (
            <div className="app-card app-card-ocean space-y-2 p-4">
              <p className="text-sm font-medium">Замеры тела</p>
              <p className="text-xs text-tg-hint">
                Обхваты теперь сохраняются отдельными датированными записями и не перезаписывают историю.
              </p>
              <Link
                to="/measurements"
                className="block min-h-[44px] rounded-xl bg-tg-bg px-4 py-3 text-center text-sm font-medium text-tg-link"
              >
                Открыть замеры и динамику
              </Link>
            </div>
          ) : null}

          <div className="app-card app-card-ember space-y-2 p-4">
            <p className="text-sm font-medium">Цель и калории</p>
            <div className="flex flex-wrap gap-2">
              {GOAL_OPTIONS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setPrimaryGoal(g.id);
                    markDirty("body");
                    if (g.id === "lose_fat") setAdjPct("-15");
                    else if (g.id === "gain_muscle") setAdjPct("10");
                    else setAdjPct("0");
                  }}
                  className={[
                    "rounded-full px-3 py-1 text-xs",
                    primaryGoal === g.id ? "app-gradient-action text-white" : "bg-tg-bg",
                  ].join(" ")}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <label className="block text-xs text-tg-hint">
              Активность
              <select
                value={activity}
                onChange={(e) => setActivity(e.target.value)}
                className="app-field mt-1 w-full"
              >
                {ACTIVITY_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-tg-hint">
              Дней тренировок в неделю
              <input
                type="number"
                min={1}
                max={7}
                value={daysPerWeek}
                onChange={(e) => setDaysPerWeek(e.target.value)}
                className="app-field mt-1 w-full"
              />
            </label>
            <label className="block text-xs text-tg-hint">
              Желаемый вес, кг (необязательно)
              <DecimalInput
                min={20}
                max={500}
                value={targetWeight}
                {...validation.fieldProps("targetWeight")}
                onValueChange={(value) => {
                  setTargetWeight(value);
                  markDirty("body");
                }}
                className="app-field mt-1 w-full"
              />
              <ProfileFieldError {...validation.feedbackProps("targetWeight")} />
              <span className="mt-1 block text-[11px] leading-snug">
                Дневник использует этот вес как ориентир для сравнения с замерами.
              </span>
            </label>
            <div className="pt-1">
              <p className="text-xs text-tg-hint">Ограничения для подбора программ</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {JOINT_LIMIT_OPTIONS.map((option) => {
                  const selected = selectedJointLimits.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleJointLimit(option.id)}
                      className={[
                        "rounded-full px-3 py-2 text-left text-xs",
                        selected ? "app-gradient-action text-white" : "bg-tg-bg",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              {selectedJointLimits.includes("shoulder_sensitive") ? (
                <p className="mt-2 text-xs leading-5 text-tg-hint">
                  Выполняйте только безболезненные движения. Это не лечебная программа;
                  при травме согласуйте нагрузку со специалистом.
                </p>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-tg-bg p-3">
              <div>
                <p className="text-sm font-medium">Автопереход между упражнениями</p>
                <p className="mt-0.5 text-xs text-tg-hint">
                  После последнего планового подхода появится отсчёт 3 секунды с отменой.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Автопереход между упражнениями"
                aria-checked={autoAdvanceExercises}
                disabled={autoAdvanceSaving || saving}
                onClick={() => void toggleAutoAdvance()}
                className={[
                  "shrink-0 rounded-full px-3 py-2 text-xs font-semibold disabled:opacity-60",
                  autoAdvanceExercises ? "app-gradient-action text-white" : "bg-tg-secondary text-tg-hint",
                ].join(" ")}
              >
                {autoAdvanceSaving ? "…" : autoAdvanceExercises ? "Вкл" : "Выкл"}
              </button>
            </div>
            {bodyAdvanced ? (
              <label className="block text-xs text-tg-hint">
                % к суточному расходу (минус = дефицит, плюс = профицит)
                <DecimalInput
                  value={adjPct}
                  onValueChange={setAdjPct}
                  className="app-field mt-1 w-full"
                />
              </label>
            ) : null}
          </div>

          <div className="app-card app-card-ocean p-4 text-sm">
            <p className="font-medium">Расчёт калорий</p>
            {preview.complete ? (
              <ul className="mt-2 space-y-2 text-tg-hint">
                {preview.formula !== "manual" ? <>
                  <li>
                    <span className="font-medium text-tg-text">Энергия в покое: {preview.bmr} ккал</span>
                    <span className="mt-0.5 block text-xs">
                      Сколько энергии нужно телу в покое — просто чтобы жить (дыхание, сердце, температура).
                    </span>
                  </li>
                  <li>
                    <span className="font-medium text-tg-text">Общий суточный расход: {preview.tdee} ккал</span>
                    <span className="mt-0.5 block text-xs">
                      Базовый обмен + ваша активность (тренировки, ходьба, работа). Это «поддержка веса».
                    </span>
                  </li>
                </> : null}
                <li>
                  <span className="font-medium text-tg-text">
                    Цель на день: {preview.caloriesTarget} ккал
                  </span>
                  <span className="mt-0.5 block text-xs">
                    {preview.formula === "manual"
                      ? "Ручное значение: формула по полу не применялась."
                      : preview.calorieFloorApplied
                        ? "С выбранной поправкой результат оказался ниже нижней границы расчёта."
                        : "Ориентир на основе оценочного расхода и выбранной поправки."}
                  </span>
                </li>
              </ul>
            ) : (
              <p className="mt-2 text-tg-hint">
                {preview.reason === "adult_formula_only"
                  ? "Автоматический расчёт калорий доступен с 18 лет."
                  : sex === "unspecified"
                  ? "Укажите ручную цель калорий."
                  : "Укажите вес, рост и возраст/дату рождения."}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void saveBody()}
            className="app-button app-gradient-action w-full disabled:opacity-60"
          >
            {saving ? "Сохраняем…" : "Сохранить тело и калории"}
          </button>
        </div>
      ) : null}

      {tab === "program" ? (
        <div className="space-y-3">
          <div className="app-card app-card-plum p-4 text-sm">
            <p className="font-medium">Активная программа</p>
            <p className="mt-1 text-xs text-tg-hint">
              {sex === "unspecified"
                ? "Выберите мужскую или женскую программу вручную."
                : "Фильтры помогают быстрее найти подходящую. Если программа не выбрана, система назначает рекомендуемую автоматически по вашему профилю."}
            </p>
            {activeProgram ? (
              <p className="mt-2 text-tg-link">
                Сейчас: {programDayLabel(activeProgram.name)}
                {autoAssignedProgram ? " (авто)" : ""}
              </p>
            ) : (
              <p className="mt-2 text-tg-hint">Программа не выбрана</p>
            )}
            {recommendedProgram ? (
              <div className="mt-3 rounded-xl bg-tg-bg p-3">
                <p className="text-xs text-tg-hint">Рекомендуем сейчас</p>
                <p className="mt-1 text-sm font-medium">{programDayLabel(recommendedProgram.name)}</p>
                <p className="mt-0.5 text-xs text-tg-hint">{programMetaLine(recommendedProgram)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyRecommendedProgram()}
                    className="app-button app-gradient-action text-xs"
                  >
                    Назначить рекомендуемую
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedProgramId((id) =>
                        id === recommendedProgram.id ? null : recommendedProgram.id,
                      )
                    }
                    className="rounded-lg bg-tg-secondary px-3 py-1.5 text-xs text-tg-link"
                  >
                    {expandedProgramId === recommendedProgram.id ? "Скрыть детали" : "Детали"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <CollapsibleFilterPanel
            activeCount={Number(Boolean(programSearch)) + Number(Boolean(programSexFilter)) + Number(Boolean(programTypeFilter)) + Number(Boolean(programLevelFilter))}
            summary={[programSearch ? `«${programSearch}»` : "", programSexFilter === "male" ? "Мужские" : programSexFilter === "female" ? "Женские" : "", programTypeFilter ? (PROGRAM_TYPE_LABELS[programTypeFilter] ?? programTypeFilter) : "", programLevelFilter ? (PROGRAM_LEVEL_LABELS[programLevelFilter] ?? programLevelFilter) : ""].filter(Boolean).join(" · ") || "Все программы"}
          >
          <label className="block text-xs text-tg-hint">
            Поиск
            <input
              type="search"
              value={programSearch}
              onChange={(e) => setProgramSearch(e.target.value)}
              placeholder="Поиск программы"
              className="app-field mt-1 w-full"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "", label: "Все" },
                { id: "male", label: "Мужские" },
                { id: "female", label: "Женские" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id || "all-sex"}
                type="button"
                onClick={() => setProgramSexFilter(opt.id)}
                className={[
                  "rounded-full px-3 py-1 text-xs",
                  programSexFilter === opt.id
                    ? "app-gradient-action text-white"
                    : "bg-tg-secondary",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setProgramTypeFilter("")}
              className={[
                "rounded-full px-3 py-1 text-xs",
                !programTypeFilter ? "app-gradient-action text-white" : "bg-tg-secondary",
              ].join(" ")}
            >
              Все типы
            </button>
            {programTypes.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setProgramTypeFilter(t)}
                className={[
                  "rounded-full px-3 py-1 text-xs",
                  programTypeFilter === t
                    ? "app-gradient-action text-white"
                    : "bg-tg-secondary",
                ].join(" ")}
              >
                {PROGRAM_TYPE_LABELS[t] ?? t}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "", label: "Все уровни" },
                { id: "beginner", label: "Новичок" },
                { id: "intermediate", label: "Опытный" },
                { id: "advanced", label: "Продвинутый" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id || "all-lvl"}
                type="button"
                onClick={() => setProgramLevelFilter(opt.id)}
                className={[
                  "rounded-full px-3 py-1 text-xs",
                  programLevelFilter === opt.id
                    ? "app-gradient-action text-white"
                    : "bg-tg-secondary",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>
          </CollapsibleFilterPanel>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                setActiveProgramId("");
                setAutoAssignedProgram(false);
                markDirty("program");
              }}
              className={[
                "w-full rounded-xl px-4 py-3 text-left text-sm",
                !activeProgramId ? "app-gradient-action text-white" : "bg-tg-secondary",
              ].join(" ")}
            >
              Без фиксированной программы
            </button>
            {!activeProgramId && savedProgramId !== "" ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveProgramOnly()}
                className="app-button app-gradient-action w-full disabled:opacity-60"
              >
                {saving ? "Сохраняем…" : "Сохранить: без программы"}
              </button>
            ) : null}

            {filteredPrograms.length === 0 ? (
              <div className="rounded-2xl bg-tg-secondary p-4 text-sm text-tg-hint">
                Нет программ по фильтрам. Сбросьте пол / тип / уровень.
              </div>
            ) : null}

            {filteredPrograms.map((p) => {
              const selected = activeProgramId === p.id;
              const open = expandedProgramId === p.id;
              const schedule = scheduleOfProgram(p);
              const isRec = recommendedIds.has(p.id);
              const mismatches = compareProgramToProfile(p, {
                primaryGoal,
                level: String(profileGoalsKeep.level || ""),
                daysPerWeek: Number(daysPerWeek) || undefined,
                equipment: Array.isArray(profileGoalsKeep.equipment) ? profileGoalsKeep.equipment as string[] : [],
                sex: sex === "unspecified" ? null : sex,
                location: String(profileGoalsKeep.location || ""),
                limitations: profileGoalsKeep.limitations as string[] | string | null,
              });
              return (
                <article
                  key={p.id}
                  className={[
                    "app-card p-4",
                    selected ? "app-brand-ring app-card-plum" : "app-card-inset",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => void chooseProgram(p)}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{programDayLabel(p.name)}</span>
                        {isRec ? (
                          <span
                            className={[
                              "rounded-full px-2 py-0.5 text-[10px] font-medium",
                              selected
                                ? "bg-tg-bg text-tg-text"
                                : "bg-tg-button/15 text-tg-link",
                            ].join(" ")}
                          >
                            рекомендуем
                          </span>
                        ) : null}
                      </div>
                      <span
                        className={[
                          "mt-0.5 block text-xs",
                          selected ? "opacity-90" : "text-tg-hint",
                        ].join(" ")}
                      >
                        {programMetaLine(p)}
                      </span>
                      {p.description ? (
                        <span
                          className={[
                            "mt-1 block text-xs",
                            selected ? "opacity-90" : "text-tg-hint",
                          ].join(" ")}
                        >
                          {p.description}
                        </span>
                      ) : null}
                      {mismatches.length ? (
                        <span className={selected ? "mt-1 block text-xs opacity-90" : "mt-1 block text-xs text-amber-700"}>
                          Отличается от анкеты: {programMismatchSummary(mismatches)}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className={[
                        "shrink-0 text-xs",
                        selected ? "text-tg-text underline" : "text-tg-link",
                      ].join(" ")}
                      onClick={() => setExpandedProgramId(open ? null : p.id)}
                    >
                      {open ? "Скрыть" : "Детали"}
                    </button>
                  </div>

                  {open ? (
                    <div
                      className={[
                        "mt-3 space-y-2 rounded-xl p-3",
                        selected ? "bg-black/10" : "bg-tg-bg",
                      ].join(" ")}
                    >
                      {schedule.length === 0 ? (
                        <p className={["text-xs", selected ? "opacity-90" : "text-tg-hint"].join(" ")}>
                          В программе пока нет дней.
                        </p>
                      ) : (
                        schedule.map((day, idx) => {
                          const dayIndex = Number(day.day_index ?? day.day ?? idx + 1) || idx + 1;
                          const name = programDayLabel(String(day.name || day.title || ""), dayIndex);
                          const rows = dayExerciseRowsProfile(day);
                          const dayKey = `${p.id}:${dayIndex}`;
                          const listOpen = Boolean(programDayOpen[dayKey]);
                          return (
                            <div
                              key={dayKey}
                              className={[
                                "rounded-lg px-3 py-2",
                                selected ? "bg-black/10" : "bg-tg-secondary",
                              ].join(" ")}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-sm font-medium">{name}</p>
                                  <p
                                    className={[
                                      "text-[11px]",
                                      selected ? "opacity-80" : "text-tg-hint",
                                    ].join(" ")}
                                  >
                                    {rows.length ? `${rows.length} упр.` : "упражнения по шаблону"}
                                  </p>
                                </div>
                                {rows.length > 0 ? (
                                  <button
                                    type="button"
                                    className={[
                                      "text-xs",
                                      selected ? "underline" : "text-tg-link",
                                    ].join(" ")}
                                    onClick={() =>
                                      setProgramDayOpen((prev) => ({
                                        ...prev,
                                        [dayKey]: !prev[dayKey],
                                      }))
                                    }
                                  >
                                    {listOpen ? "Скрыть список" : "Упражнения"}
                                  </button>
                                ) : null}
                              </div>
                              {listOpen && rows.length > 0 ? (
                                <ol className="mt-2 space-y-1 border-t border-black/10 pt-2">
                                  {rows.map((row, exIdx) => (
                                    <li key={row.key}>
                                      <button
                                        type="button"
                                        onClick={() => openProgramExercise(row)}
                                        className={[
                                          "flex w-full items-start justify-between gap-2 rounded-lg px-1 py-1.5 text-left text-xs",
                                          selected ? "hover:bg-white/10" : "hover:bg-black/5",
                                        ].join(" ")}
                                      >
                                        <span>
                                          <span className="font-medium">
                                            {exIdx + 1}. {row.name}
                                          </span>
                                          <span
                                            className={[
                                              "ml-1",
                                              selected ? "opacity-80" : "text-tg-hint",
                                            ].join(" ")}
                                          >
                                            {[
                                              row.sets ? `${row.sets}x` : null,
                                              row.reps || null,
                                              row.restSec != null ? `отдых ${row.restSec}с` : null,
                                            ]
                                              .filter(Boolean)
                                              .join(" · ")}
                                          </span>
                                        </span>
                                        <span
                                          className={[
                                            "shrink-0",
                                            selected ? "underline" : "text-tg-link",
                                          ].join(" ")}
                                        >
                                          Открыть
                                        </span>
                                      </button>
                                    </li>
                                  ))}
                                </ol>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                      <button
                        type="button"
                        onClick={() => void chooseProgram(p)}
                        className={[
                          "mt-1 w-full rounded-lg px-3 py-2 text-xs font-semibold",
                          selected
                            ? "bg-tg-bg text-tg-text"
                            : "app-gradient-action text-white",
                        ].join(" ")}
                      >
                        {selected ? "Выбрана" : "Выбрать программу"}
                      </button>
                    </div>
                  ) : null}
                  {selected && activeProgramId !== savedProgramId ? (
                    <div className="mt-3 space-y-2 rounded-xl bg-black/10 p-2">
                      <p className="text-xs">Вы выбрали: {programDayLabel(p.name)}</p>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void saveProgramOnly()}
                        className="w-full rounded-xl bg-tg-bg px-4 py-3 text-sm font-semibold text-tg-link shadow-sm disabled:opacity-60"
                      >
                        {saving ? "Сохраняем…" : "Сохранить программу"}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setActiveProgramId(savedProgramId);
                          setAutoAssignedProgram(false);
                          setDirtyTabs((current) => {
                            const next = new Set(current);
                            next.delete("program");
                            return next;
                          });
                        }}
                        className="w-full rounded-lg px-3 py-1.5 text-xs underline disabled:opacity-60"
                      >
                        Отменить выбор
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>

          <Link to="/programs" className="block text-center text-xs text-tg-link">
            Открыть полный каталог программ
          </Link>
        </div>
      ) : null}

      {tab === "supplements" ? (
        <div className="space-y-3">
          <div className="profile-program-hero">
            <div>
              <p className="font-medium">Сегодня</p>
              <p className="text-xs text-tg-hint">
                {intakes?.total
                  ? `Принято ${intakes.taken} из ${intakes.total}`
                  : "На сегодня приёмов нет"}
              </p>
            </div>
            {intakeGroups.length ? (
              <div className="mt-3 space-y-3">
                {intakeGroups.map(([scheduledAt, items]) => {
                  const pending = items.filter((item) => item.status === "pending");
                  return (
                    <section key={scheduledAt}>
                      <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                        <p className="text-xs font-medium text-tg-hint">
                          {new Date(scheduledAt).toLocaleTimeString("ru-RU", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                        {pending.length > 1 ? (
                          <button
                            type="button"
                            className="text-xs font-medium text-tg-link"
                            onClick={() => {
                              void markSupplementIntakeGroup(pending[0].id, "taken")
                                .then(() => fetchTodaySupplementIntakes())
                                .then(setIntakes)
                                .catch((e) => setError(toUserMessage(e, "Не удалось отметить приёмы")));
                            }}
                          >
                            Принял всё в {new Date(scheduledAt).toLocaleTimeString("ru-RU", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </button>
                        ) : null}
                      </div>
                      <ul className="space-y-2">
                        {items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl bg-tg-bg p-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{item.name_ru}</p>
                      <p className="text-[11px] text-tg-hint">
                        {item.dose || "Дозировка не указана"}
                      </p>
                    </div>
                    {item.status === "pending" ? (
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          className="app-button app-gradient-action text-xs"
                          onClick={() => {
                            void markSupplementIntake(item.id, "taken")
                              .then(() => fetchTodaySupplementIntakes())
                              .then(setIntakes)
                              .catch((e) => setError(toUserMessage(e, "Не удалось отметить приём")));
                          }}
                        >
                          Принял
                        </button>
                        <button
                          type="button"
                          className="rounded-lg bg-tg-secondary px-2 py-2 text-xs text-tg-hint"
                          onClick={() => {
                            void markSupplementIntake(item.id, "skipped")
                              .then(() => fetchTodaySupplementIntakes())
                              .then(setIntakes)
                              .catch((e) => setError(toUserMessage(e, "Не удалось отметить приём")));
                          }}
                        >
                          Пропуск
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="shrink-0 text-xs text-tg-link"
                        onClick={() => {
                          void markSupplementIntake(item.id, "pending")
                            .then(() => fetchTodaySupplementIntakes())
                            .then(setIntakes)
                            .catch((e) => setError(toUserMessage(e, "Не удалось отменить отметку")));
                        }}
                      >
                        {item.status === "taken" ? "✅ Принято" : "⏭ Пропущено"}
                      </button>
                    )}
                  </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            ) : null}
          </div>
          <div className="app-card app-card-ember p-4 text-sm">
            <p className="font-medium">Мой стек добавок</p>
            <p className="mt-1 text-xs text-tg-hint">
              По умолчанию стек пуст — добавьте сами из каталога (только добавки с доказанной
              эффективностью) или свою. У каждой — принцип действия и дозировка.
            </p>
            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-tg-bg px-3 py-2">
              <div>
                <p className="text-xs font-medium">
                  Напоминания: {supEnabled ? "вкл" : "выкл"}
                </p>
                <p className="text-[11px] text-tg-hint">
                  Время приёма — ниже у каждой добавки. Глобальный рубильник — здесь.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void setSupplementRemindersEnabled(!supEnabled)}
                className={[
                  "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
                  supEnabled
                    ? "app-gradient-action text-white"
                    : "bg-tg-secondary text-tg-hint",
                ].join(" ")}
              >
                {supEnabled ? "Вкл" : "Выкл"}
              </button>
            </div>
            <Link to="/notifications" className="mt-2 inline-flex min-h-11 items-center text-xs text-tg-link">
              Все уведомления →
            </Link>
          </div>

          {stack.length === 0 ? (
            <div className="app-card app-card-inset p-4 text-sm text-tg-hint">
              <p>Стек пуст — добавьте из каталога ниже.</p>
              <Link
                to="/faq?article=supplements"
                state={{ returnTo: "/profile/settings?section=supplements" }}
                className="mt-1 block min-h-11 py-3 text-xs text-tg-link"
              >
                Как работают добавки и отметки?
              </Link>
            </div>
          ) : (
            <ul className="space-y-2">
              {stack.map((item) => {
                const meta = catalogByKey.get(item.key);
                const open = detailKey === item.id;
                return (
                  <li key={item.id} className="app-card app-card-inset p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{item.name_ru}</p>
                        <p className="text-xs text-tg-hint">
                          {item.dose || meta?.default_dose || "доза не указана"}
                          {scheduleFromEntry(item).length
                            ? ` · ${formatScheduleLabel(scheduleFromEntry(item))}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          className="text-xs text-tg-link"
                          onClick={() => setDetailKey(open ? null : item.id)}
                        >
                          {open ? "Скрыть" : "Описание"}
                        </button>
                        <button
                          type="button"
                          className="text-xs text-red-500"
                          onClick={() => {
                            if (saving) return;
                            setSaving(true);
                            void removeSupplement(item.id)
                              .then(async (r) => {
                                setStack(r.items);
                                supplementDraft.clear(
                                  { stack: r.items, pickerKey: "", customName: "", customDose: "" },
                                  { stack: r.items, pickerKey, customName, customDose },
                                );
                                setIntakes(await fetchTodaySupplementIntakes());
                                setOk(`Удалено: ${item.name_ru}`);
                              })
                              .catch((e) =>
                                setError(toUserMessage(e, "Не удалось удалить добавку")),
                              ).finally(() => setSaving(false));
                          }}
                        >
                          Удалить
                        </button>
                      </div>
                    </div>
                    {open ? (
                      <div className="mt-2 space-y-1 border-t border-black/5 pt-2 text-xs text-tg-hint">
                        {meta?.mechanism ? (
                          <p>
                            <span className="font-medium text-tg-text">Как работает: </span>
                            {meta.mechanism}
                          </p>
                        ) : null}
                        {meta?.effects ? (
                          <p>
                            <span className="font-medium text-tg-text">На что влияет: </span>
                            {meta.effects}
                          </p>
                        ) : null}
                        {meta?.dose_notes ? (
                          <p>
                            <span className="font-medium text-tg-text">Дозировка: </span>
                            {meta.dose_notes}
                          </p>
                        ) : null}
                        {item.notes ? <p>Заметка: {item.notes}</p> : null}
                        <label className="mt-2 block">
                          Доза
                          <input
                            value={item.dose}
                            onChange={(e) => {
                              const dose = e.target.value;
                              setStack((prev) =>
                                prev.map((x) => (x.id === item.id ? { ...x, dose } : x)),
                              );
                            }}
                            className="app-field mt-1 w-full"
                          />
                        </label>
                        <div className="mt-2 space-y-2">
                          <p className="text-xs font-medium text-tg-text">Напоминания</p>
                          <p className="text-[11px] text-tg-hint">
                            Можно несколько времён. Для каждого — каждый день, только в день
                            тренировки или только в день без тренировки. Предустановки: до/после
                            тренировки или точное время.
                          </p>
                          {scheduleFromEntry(item).map((row, idx) => (
                            <div
                              key={`${item.id}-sch-${idx}`}
                              className="space-y-1 rounded-xl bg-tg-bg p-2"
                            >
                              <div className="grid grid-cols-1 gap-1">
                                <label className="block text-[11px] text-tg-hint">
                                  Когда
                                  <select
                                    value={
                                      SUPPLEMENT_SLOT_PRESETS.some((p) => p.id === row.slot)
                                        ? row.slot
                                        : "__custom__"
                                    }
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setStack((prev) =>
                                        prev.map((x) => {
                                          if (x.id !== item.id) return x;
                                          const sch = scheduleFromEntry(x);
                                          if (v === "__custom__") {
                                            sch[idx] = { ...sch[idx], slot: "12:00" };
                                          } else {
                                            sch[idx] = { ...sch[idx], slot: v };
                                          }
                                          return {
                                            ...x,
                                            schedule: sch,
                                            times: sch.map((s) => s.slot),
                                          };
                                        }),
                                      );
                                    }}
                                    className="app-field mt-1 w-full"
                                  >
                                    {SUPPLEMENT_SLOT_PRESETS.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.label}
                                      </option>
                                    ))}
                                    <option value="__custom__">Своё время…</option>
                                  </select>
                                </label>
                                {!SUPPLEMENT_SLOT_PRESETS.some((p) => p.id === row.slot) ||
                                /^\d{1,2}:\d{2}$/.test(row.slot) ? (
                                  <label className="block text-[11px] text-tg-hint">
                                    Время
                                    <input
                                      type="time"
                                      value={
                                        /^\d{1,2}:\d{2}$/.test(row.slot) ? row.slot : "12:00"
                                      }
                                      onChange={(e) => {
                                        const slot = e.target.value;
                                        setStack((prev) =>
                                          prev.map((x) => {
                                            if (x.id !== item.id) return x;
                                            const sch = scheduleFromEntry(x);
                                            sch[idx] = { ...sch[idx], slot };
                                            return {
                                              ...x,
                                              schedule: sch,
                                              times: sch.map((s) => s.slot),
                                            };
                                          }),
                                        );
                                      }}
                                      className="app-field mt-1 w-full"
                                    />
                                  </label>
                                ) : null}
                                <label className="block text-[11px] text-tg-hint">
                                  В какие дни
                                  <select
                                    value={row.days}
                                    onChange={(e) => {
                                      const days = normalizeSuppDays(e.target.value);
                                      setStack((prev) =>
                                        prev.map((x) => {
                                          if (x.id !== item.id) return x;
                                          const sch = scheduleFromEntry(x);
                                          sch[idx] = { ...sch[idx], days };
                                          return {
                                            ...x,
                                            schedule: sch,
                                            times: sch.map((s) => s.slot),
                                          };
                                        }),
                                      );
                                    }}
                                    className="app-field mt-1 w-full"
                                  >
                                    <option value="every">Каждый день</option>
                                    <option value="workout">В день тренировки</option>
                                    <option value="rest">В день без тренировки</option>
                                  </select>
                                </label>
                              </div>
                              <button
                                type="button"
                                className="text-[11px] text-red-500"
                                onClick={() => {
                                  setStack((prev) =>
                                    prev.map((x) => {
                                      if (x.id !== item.id) return x;
                                      const sch = scheduleFromEntry(x).filter((_, i) => i !== idx);
                                      return {
                                        ...x,
                                        schedule: sch,
                                        times: sch.map((s) => s.slot),
                                      };
                                    }),
                                  );
                                }}
                              >
                                Удалить время
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            className="w-full rounded-lg bg-tg-bg px-2 py-1.5 text-xs text-tg-link"
                            onClick={() => {
                              setStack((prev) =>
                                prev.map((x) => {
                                  if (x.id !== item.id) return x;
                                  const sch = [
                                    ...scheduleFromEntry(x),
                                    { slot: "10:00", days: "every" as const },
                                  ];
                                  return {
                                    ...x,
                                    schedule: sch,
                                    times: sch.map((s) => s.slot),
                                  };
                                }),
                              );
                            }}
                          >
                            + Ещё время
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            className="app-button app-gradient-action w-full"
            onClick={() => {
              void persistStack(stack)
                .then(() => setOk("Стек добавок сохранён"))
                .catch((e) => setError(toUserMessage(e, "Не удалось сохранить добавки")));
            }}
          >
            Сохранить дозы и время
          </button>

          <div className="app-card app-card-indigo space-y-2 p-4">
            <p id={supplementCatalogLabelId} className="text-sm font-medium">Добавить из каталога</p>
            <select
              aria-labelledby={supplementCatalogLabelId}
              value={pickerKey}
              onChange={(e) => setPickerKey(e.target.value)}
              className="app-field w-full"
            >
              {unusedCatalog.length === 0 ? (
                <option value="">Все из каталога уже добавлены</option>
              ) : (
                <>
                  <option value="">Выберите добавку…</option>
                  {unusedCatalog.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name_ru}
                    </option>
                  ))}
                </>
              )}
            </select>
            {selectedSupplement ? (
              <div className="space-y-1 text-xs text-tg-hint">
                {selectedSupplement.effects ? <p>{selectedSupplement.effects}</p> : null}
                {selectedSupplement.default_dose ? <p>{selectedSupplement.default_dose}</p> : null}
                {selectedSupplement.dose_notes ? <p>{selectedSupplement.dose_notes}</p> : null}
              </div>
            ) : null}
            <button
              type="button"
              disabled={!pickerKey || unusedCatalog.length === 0}
              className="app-button app-gradient-action w-full disabled:opacity-50"
              onClick={() => {
                if (saving) return;
                setSaving(true);
                void addSupplementFromCatalog(pickerKey)
                  .then(async (r) => {
                    setStack(r.items);
                    setCatalog(r.catalog);
                    setIntakes(await fetchTodaySupplementIntakes());
                    setPickerKey("");
                    supplementDraft.clear(
                      { stack: r.items, pickerKey: "", customName: "", customDose: "" },
                      { stack: r.items, pickerKey: "", customName, customDose },
                    );
                    setOk("Добавка добавлена");
                  })
                  .catch((e) => setError(toUserMessage(e, "Не удалось добавить добавку")))
                  .finally(() => setSaving(false));
              }}
            >
              Добавить выбранную
            </button>
          </div>

          <div className="app-card app-card-plum space-y-2 p-4">
            <p className="text-sm font-medium">Своя добавка</p>
            <label className="block text-xs text-tg-hint">Название своей добавки
              <input
                placeholder="Название"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                className="app-field w-full"
              />
            </label>
            <label className="block text-xs text-tg-hint">Доза своей добавки
              <input
                placeholder="Доза, напр. 5 г"
                value={customDose}
                onChange={(e) => setCustomDose(e.target.value)}
                className="app-field w-full"
              />
            </label>
            <button
              type="button"
              disabled={!customName.trim()}
              className="app-button app-gradient-action w-full disabled:opacity-50"
              onClick={() => {
                if (saving) return;
                setSaving(true);
                void addCustomSupplement({
                  name_ru: customName.trim(),
                  dose: customDose,
                  times: ["10:00"],
                })
                  .then(async (r) => {
                    setStack(r.items);
                    setIntakes(await fetchTodaySupplementIntakes());
                    setCustomName("");
                    setCustomDose("");
                    supplementDraft.clear(
                      { stack: r.items, pickerKey: "", customName: "", customDose: "" },
                      { stack: r.items, pickerKey, customName: "", customDose: "" },
                    );
                    setOk("Своя добавка добавлена");
                  })
                  .catch((e) => setError(toUserMessage(e, "Не удалось создать добавку")))
                  .finally(() => setSaving(false));
              }}
            >
              Добавить свою
            </button>
          </div>
        </div>
      ) : null}

      {tab === "account" ? (
        <div className="space-y-4">
          <div className="profile-account-card">
            <p className="text-sm font-semibold">Аккаунт</p>
            <p className="mt-2 break-all text-sm">
              {authEmail || (storeUser?.username ? `@${storeUser.username.replace(/^@/, "")}` : "Telegram-аккаунт")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-tg-bg px-2.5 py-1">
                Тариф: {hasPlus(storeUser) ? "PLUS" : "FREE"}
              </span>
              {hasPlus(storeUser) ? <PlusBadge /> : null}
              {storeUser?.telegram_id ? <span className="rounded-full bg-tg-bg px-2.5 py-1">Telegram подключён</span> : null}
            </div>
            {hasPlus(storeUser) ? (
              <p className="mt-2 text-xs text-tg-hint">
                {plusValidUntilText(storeUser)
                  ? `PLUS действует до ${plusValidUntilText(storeUser)}`
                  : "Предоставлен бесплатно на время развития приложения"}
              </p>
            ) : null}
          </div>
          {storeUser?.id ? <DiaryExportCard key={storeUser.id} owner={storeUser.id} /> : null}
          <LinkEmailCard
            currentEmail={authEmail}
            onLinked={(u) => {
              setAuthEmail(u.auth_email ?? null);
              setUser({
                ...(storeUser || {
                  id: u.id,
                  subscription_status: u.subscription_status,
                  onboarding_completed: u.onboarding_completed ?? false,
                }),
                ...u,
                auth_email: u.auth_email ?? null,
              });
              setOk(u.auth_email ? `Почта привязана: ${u.auth_email}` : "Почта привязана");
            }}
          />
          <p className="rounded-xl bg-tg-secondary p-3 text-xs text-tg-hint">
            Статус аккаунта показывается только здесь и в разделе «Ещё», чтобы не занимать место на основных экранах.
          </p>
        </div>
      ) : null}

      <Link to="/nutrition" className="profile-footer-link">
        К дневнику питания
      </Link>
      {detailExercise ? (
        <ExerciseDetailModal
          exercise={detailExercise}
          onClose={() => setDetailExercise(null)}
        />
      ) : null}
      </fieldset>
    </section>
  );
}
