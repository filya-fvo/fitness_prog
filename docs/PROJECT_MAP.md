# Карта FilFit

Сверено 26 ноября 2026 года по WEB/API `3cd8815` и Android `4c92f68`.
Android `versionCode 34`, `0.8.26-dev`. Gitlink и `shared-version.json`
ссылаются на `3cd8815`.

## Границы исходников

| Слой | Точка входа | Ответственность |
|---|---|---|
| WEB, PWA и Telegram Mini App | `frontend/src/main.tsx`, `App.tsx`, `components/layout/Shell.tsx` | Общие маршруты, интерфейс, выбор платформенной реализации и восстановление сессии |
| API | `backend/app/main.py`, `routers/`, `services/` | Авторизация, бизнес-правила, сохранение пользовательских данных |
| PostgreSQL и фоновые задачи | `supabase/migrations/`, `backend/app/models/`, `backend/app/tasks/` | Схема, транзакции и доставка уведомлений |
| Android APK | `src/main.tsx`, `config/platform.ts`, `src/native/`, `android/app/src/main/` в Android-репозитории | Capacitor, HTTP bridge, SQLite, защищённое хранение сессии, системные ссылки, камера и обновление APK |
| Интеграция APK с API | `backend/app/routers/android_sync.py`, `backend/app/services/android_sync/` | Снимки и применение очереди Android. `server/` Android-репозитория служит локальным стендом совместимости |

## Общие сценарии

| Сценарий | WEB и API | Где смотреть в Android |
|---|---|---|
| Активная тренировка | `frontend/src/features/workout/`, `frontend/src/db/workoutExecution.ts`, `backend/app/services/workout_service.py` | `src/native/diaryAdapter.ts`, `src/native/syncEngine.ts`, `FitnessStorage.java` |
| Расписание и подготовка | `backend/app/services/scheduler.py`, `workout_reschedule.py`, `workout_preparation.py`, `android_sync/prepared_start.py` | Native-адаптер дневника и тесты подготовки и старта в `src/native/` |
| Дневной чек-ин, питание и замеры | `frontend/src/api/`, `frontend/src/db/`, профильные API router/service | Native-адаптер дневника, SQLite и применение outbox |
| Ссылки и обновления | `frontend/src/App.tsx`, `frontend/src/lib/telegram.ts`, `frontend/src/lib/appUpdate.ts`, `docs/RELEASE_NOTICES.md` | `src/native/`, Android Manifest и штатный publisher |

Сначала сверяйте Git SHA общего кода и APK. Общие изменения вносятся в WEB/API.
Для включения их в APK обновите Android gitlink, manifest закреплённой версии и
согласованные зависимости. Затем выполните `npm run check:shared` и проверки
затронутого сценария в обеих сборках. SQLite после закрытия процесса, системные
ссылки и установку поверх прежней версии проверяйте на установленном APK.

Правила разработки и выпуска описаны в [AGENTS.md](../AGENTS.md).
