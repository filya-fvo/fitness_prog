# Timeweb VPS: перенос без Cloudflare и без потери данных

Эта инструкция описывает фактическую production-схему проекта на 25 августа
2026 года. Локальный Windows-сервер с Supervisor и Tailscale остаётся включённым
до финальной проверки Timeweb.

## Текущая схема

```text
Telegram / браузер
        ├── https://app.filfitclub.ru → Caddy → Nginx → React
        └── https://api.filfitclub.ru → Caddy → FastAPI
                                              ├── PostgreSQL 18 + pgvector
                                              └── Redis 7.4 → ARQ worker
```

Все компоненты находятся на одном VPS `fitness-prod-vps` в закрытой Docker-сети.
Наружу открыты только SSH, HTTP и HTTPS. PostgreSQL, Redis, API и Nginx не
публикуют свои порты напрямую. Cloudflare в схеме нет.

## Что уже сделано

- VPS Timeweb: Ubuntu 24.04, 2 CPU, 4 ГБ RAM, 50 ГБ NVMe;
- публичный IPv4: `201.24.48.145`;
- установлены Docker и Compose, UFW, fail2ban, автообновления и swap 2 ГБ;
- подключено официальное зеркало Docker Hub от Timeweb;
- код находится в `/opt/fitness/source`, production-ветка —
  `timeweb-production-20260825`;
- PostgreSQL и Redis работают только во внутренней Docker-сети;
- дамп локальной PostgreSQL проверен по SHA-256 и восстановлен;
- все 14 таблиц и количество строк сверены с локальной базой;
- миграции завершились сообщением `MIGRATIONS_OK`;
- API и frontend внутри VPS проходят healthcheck;
- VPS-worker остановлен до финального переключения, чтобы не дублировать
  уведомления локального worker.

Управляемый кластер PostgreSQL `fitness-prog` пока не удалять. Он не участвует в
работе VPS, но удалять его следует только после полной проверки и подтверждения
владельца.

## Правила безопасного переключения

1. Не выключать локальный Supervisor и Tailscale до финального шага.
2. Не запускать одновременно локальный и VPS-worker: они отправят дубли.
3. Не менять Telegram Menu Button и webhook до рабочего HTTPS на обоих доменах.
4. Не удалять локальную PostgreSQL и дампы после переключения.
5. Перед финальным переключением сделать свежий дамп: текущая VPS-база — снимок,
   а локальное приложение продолжает принимать изменения.
6. Никогда не выполнять `docker compose down -v`: ключ `-v` удаляет данные.

## Шаг 1. Подготовить DNS-зону Timeweb

Откройте **Домены и SSL** → `filfitclub.ru` → **DNS**. До смены NS проверьте или
создайте записи:

| Тип | Хост | Значение | Приоритет |
|---|---|---|---|
| A | `app` | `201.24.48.145` | — |
| A | `api` | `201.24.48.145` | — |
| MX | `@` | `mx1.timeweb.ru` | 10 |
| MX | `@` | `mx2.timeweb.ru` | 20 |
| TXT | `@` | `v=spf1 include:_spf.timeweb.ru ~all` | — |

Старые CNAME на `cfargotunnel.com` и другие Cloudflare-записи не переносить.
AAAA для `app` и `api` пока не добавлять. TTL оставить стандартным.

Затем на вкладке **Управление** нажмите **Установить NS-серверы Timeweb**. Должны
быть указаны:

```text
ns1.timeweb.ru
ns2.timeweb.ru
ns3.timeweb.org
ns4.timeweb.org
```

Делегирование обычно занимает от 3 до 24 часов. Проверка из PowerShell:

```powershell
Resolve-DnsName filfitclub.ru -Type NS
Resolve-DnsName app.filfitclub.ru -Type A
Resolve-DnsName api.filfitclub.ru -Type A
Resolve-DnsName filfitclub.ru -Type MX
```

Продолжать можно, когда NS показывают только Timeweb, а оба A-домена —
`201.24.48.145`.

Официальная инструкция: [DNS и NS Timeweb](https://timeweb.cloud/docs/domains/dns-records-management).

## Шаг 2. Включить HTTPS без worker

На VPS:

```bash
cd /opt/fitness/source
docker compose --env-file backend/.env.production up -d db redis api web caddy
docker compose --env-file backend/.env.production ps
```

Caddy автоматически получит сертификаты после обновления DNS. Проверка с
Windows:

```powershell
curl.exe --fail https://api.filfitclub.ru/health
curl.exe -sS --max-time 20 -o NUL -w "status=%{http_code}`n" https://app.filfitclub.ru/
```

Ожидаются `{"status":"ok"}` и `status=200`. Worker на этом шаге должен
оставаться остановленным.

## Шаг 3. Проверить интерфейс до переключения Telegram

Откройте `https://app.filfitclub.ru` в обычном браузере и войдите по email OTP.
Проверьте чтение данных:

- профиль и программа;
- история тренировок;
- питание и дневные показатели;
- каталог упражнений и изображения;
- страница подготовки следующей тренировки.

Не создавайте тренировку или запись питания: перед финальным переносом эта
тестовая база всё равно будет заменена свежим снимком локальной PostgreSQL.

## Шаг 4. Финальная синхронизация данных

Этот шаг выполняется вместе с владельцем в короткое окно обслуживания.

1. Дважды кликнуть `pause-local-for-vps-cutover.cmd`. Скрипт с правами
   администратора остановит только локальные Supervisor, API и worker. Tailscale,
   PostgreSQL, Redis, файлы и данные останутся на месте. Для отката предусмотрен
   `resume-local-after-vps-cutover.cmd`.
2. Создать новый дамп скриптом `export-local-postgres-for-timeweb.ps1`.
3. Сделать резервную копию VPS-базы командой:

```bash
cd /opt/fitness/source
BACKUP_DIR=/opt/fitness/backups sh scripts/backup_vps.sh
```

4. Остановить VPS API/web, пересоздать только базу `fitness` и восстановить новый
   дамп через `replace-timeweb-postgres.sh`. Скрипт требует ожидаемую SHA-256 и
   перед заменой сам делает дополнительный backup VPS. Это намеренно заменяет
   предварительный снимок и требует отдельного подтверждения владельца
   непосредственно перед выполнением.
5. Повторно сверить количества строк и выполнить миграции.
6. Запустить `api`, `web`, `caddy` и один VPS-worker.

До этого шага VPS-worker не включать.

## Шаг 5. Переключить Telegram

Только после зелёных HTTPS-проверок и финальной синхронизации:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\scripts\setup_telegram_bot.ps1 `
  -MiniAppUrl "https://app.filfitclub.ru" `
  -SkipWebhook `
  -SkipPersistMiniAppUrl
```

Скрипт настраивает слева кнопку входа в приложение, а флаг сохраняет локальный rollback-env;
production Compose сам отключает webhook без удаления ожидающих updates и запускает
`telegram-poller`. Это обходит нестабильный входящий маршрут Telegram → Timeweb.
Проверить:

1. `/start` открывает `https://app.filfitclub.ru`;
2. авторизация Telegram проходит;
3. главная, история и подготовка тренировки показывают перенесённые данные;
4. тестовое уведомление приходит один раз;
5. `api`, `worker` и `telegram-poller` имеют статус `Up`.

Production-poller при запуске также регистрирует `/start`, `/help` и обновляет Menu
Button типа `web_app` на актуальный адрес. Постоянные `/start` и `/help` находятся
под полем ввода, а приложение открывается левой кнопкой **Открыть** или inline-кнопкой
из ответа `/start`.

Когда VPS стабильно работает и локальный откат больше не должен запускаться после
перезагрузки Windows, выполните `disable-local-fitness-runtime.cmd`. В отличие от
временной паузы, команда удаляет fitness-задачи автозапуска, выключает старый Funnel
и переводит локальный PostgreSQL в ручной запуск, не удаляя его данные.

После успешного переключения один раз отправьте всем привязанным Telegram-пользователям
новый адрес и просьбу повторить `/start`:

```bash
docker compose --env-file backend/.env.production run --rm api \
  python scripts/sync_telegram_entrypoints.py \
  --announce-vps-cutover
```

Повторно команду без необходимости не запускать: это массовая рассылка.

Ежедневный backup PostgreSQL в 03:15 UTC включается один раз:

```bash
sh scripts/install-vps-backup-timer.sh
```

Копии лежат в `/opt/fitness/backups/daily`. Они защищают от ошибки в БД, но не от потери
всего VPS-диска; поэтому хотя бы раз в неделю скачивайте свежий `.dump` на другое устройство.

## Шаг 6. Наблюдение и отключение локального контура

Минимум 24 часа сохранять локальную PostgreSQL, Supervisor, Tailscale и исходный
дамп как резерв. Локальный worker после переключения должен оставаться
остановленным, иначе появятся дубли уведомлений.

После суток стабильной работы:

- повторно проверить Telegram и browser OTP;
- проверить автоматический backup VPS;
- отключить Windows-службу `cloudflared`, если она ещё установлена;
- только с отдельного подтверждения удалить неиспользуемую управляемую БД
  `fitness-prog`, чтобы прекратить её оплату;
- локальные PostgreSQL и дампы не удалять.

## Обновление приложения

При обновлении локального ИИ сначала загрузите и проверьте GGUF штатным
`scripts/install-local-ai-model.sh /opt/fitness/models`. Текстовый тренер
в основном выпуске `86c49b3` использует Qwen3-4B-Instruct-2507 Q4_K_S
с alias `qwen3-4b-instruct-2507`, thinking отключён, контекст 2048, один запрос,
2 CPU, RAM `2800m` и RAM + swap `3072m`. Последний локальный прогон —
837 backend-тестов, 49 целевых проверок и Ruff; импорт приложения проверен. Компактный chat
измерен токенизатором: 872 входных токена; отдельный анализ — 823, резерв
192 помещается в контекст 2048. Числовое назначение только следующего шага
заменяется проверенным серверным действием с сохранением модельных выводов
и `local`; отказ наблюдений, обрыв или недоступность модели дают явную сводку
`data`. Эти проверки не гарантируют каждый будущий вывод.
Основной выпуск опубликован и повторно проверен: три исходных анализа `local`
за 57,78 / 29,15 / 37,42 секунды. На момент публикации исправления результат повторного GitHub CI ожидается. Дополнительное
правило общего подбора рабочего веса RU/EN выпущено в `87953e8`: живые ответы
`rule` без модели за 0,10 / 0,02 секунды; повторный анализ тренировки `local`
за 53,19 секунды. Backup `fitness-20261007T072647Z.dump` создан до обновления;
API health и сайт проверены. Исправление `a50d2fe` даёт английской жалобе на боль
приоритет перед подбором веса; `pain-free` и `no pain` не вызывают ложное
предупреждение. Локальные проверки и независимый обзор пройдены; backup
`fitness-20261007T073156Z.dump` создан, выпуск проверен на VPS: EN-боль — rule за 0,08 с, RU-боль — rule за 0,01 с, pain-free — обычный подбор за 0,02 с. Повтор анализа — local за 47,53 с; API/сайт доступны, OOM и перезапусков нет.
Этикетки обрабатывает
отдельный OCR без передачи фото или распознанного текста в LLM.
Источники, SHA-256 и точные проверки — в
[runbook ИИ](ADMIN_AI_MODEL_RUNBOOK.md). Файл `qwen3-1.7b-q4_k_m.gguf`
после итоговой проверки выпущенного кода удалён; для отката требуется
повторная загрузка закреплённой 1.7B и проверка SHA-256. Каталог моделей
целиком не очищают.

```bash
cd /opt/fitness/source
BACKUP_DIR=/opt/fitness/backups sh scripts/backup_vps.sh
git pull --ff-only
docker compose --env-file backend/.env.production build --pull api worker telegram-poller web
docker compose --env-file backend/.env.production up -d
docker compose --env-file backend/.env.production --profile local-ai stop llm
sh scripts/write-admin-system-status.sh
docker compose --env-file backend/.env.production ps
# После успешного выпуска: age cleanup и лимит 5 GB; скрипт сам проверяет API/сайт.
# Рабочие и rollback images, контейнеры и volumes сохраняются.
sh scripts/maintain-vps-build-cache.sh --after-release
```

Первичная установка регулярного обслуживания build-кэша (после обновления
скриптов повторить ту же идемпотентную команду):

```bash
sh scripts/install-vps-build-cache-timers.sh
```

Без перезапуска Docker: каждый час в `:20–:25 UTC` неиспользуемый кэш
сокращается до 5 GB; по воскресеньям в `02:30–02:40 UTC` удаляется кэш,
не использованный 72 часа. В Москве это каждый час в `:20–:25` и воскресенье
`05:30–05:40`. Это целевой размер после обслуживания, а не запрет роста
во время сборки; используемые записи и shared layers могут ограничить освобождение.
Настройки daemon.json не меняются. Общий flock исключает наложение очисток;
активные сборки защищаются самим BuildKit.

```bash
systemctl list-timers 'fitness-build-cache-*.timer'
journalctl -u 'fitness-build-cache@*.service' -n 50 --no-pager
# При необходимости остановить только автоматическое обслуживание:
systemctl disable --now fitness-build-cache-budget.timer fitness-build-cache-stale.timer
```

После создания backup его можно проверить без изменения production-БД. Скрипт
поднимает временный PostgreSQL без сети и опубликованных портов, восстанавливает
dump, дважды прогоняет миграции, сверяет таблицы и append-only audit trigger, а
затем удаляет только свой временный контейнер и volume:

```bash
bash scripts/verify-postgres-backup.sh \
  /opt/fitness/backups/fitness-YYYYMMDDTHHMMSSZ.dump
```

Успешный результат начинается с `RESTORE_VERIFY_OK` и содержит длительность,
обезличенные количества строк и fingerprint полноты таблиц.

API, worker и telegram-poller подключены к отдельной dual-stack сети `ipv6_egress`: Telegram Bot
API в текущей сети Timeweb недоступен по IPv4, но доступен по IPv6. На VPS должен
быть установлен версионированный sysctl-файл и применены его параметры:

```bash
install -m 0644 deploy/timeweb/99-fitness-docker-ipv6.conf \
  /etc/sysctl.d/99-fitness-docker-ipv6.conf
sysctl --system
sysctl net.ipv6.conf.all.forwarding net.ipv6.conf.eth0.accept_ra
```

Ожидаются значения `1` и `2`. `accept_ra=2` обязателен: Timeweb выдаёт default
IPv6 route через Router Advertisement, и без него маршрут исчезнет после
включения forwarding. После первого добавления сети проверить исходящий канал:

```bash
docker compose --env-file backend/.env.production exec -T api \
  curl -6 -fsS --connect-timeout 5 https://api.telegram.org/ >/dev/null
```

Если Docker Hub возвращает `429 Too Many Requests`, проверить зеркало:

```bash
docker info --format '{{json .RegistryConfig.Mirrors}}'
```

Ожидается `https://dockerhub.timeweb.cloud/`.

## Быстрая диагностика

```bash
cd /opt/fitness/source
docker compose --env-file backend/.env.production ps
docker compose --env-file backend/.env.production logs --tail=100 api worker telegram-poller caddy
docker compose --env-file backend/.env.production exec -T db pg_isready -U fitness -d fitness
docker compose --env-file backend/.env.production exec -T redis redis-cli ping
```

Логи не должны содержать токены, OTP и пароли. Telegram-токен в HTTP-логах
редактируется как `[REDACTED]`.

## Автоматическая публикация Android APK (08.10.2026)

Перед новым web-контейнером создать `/opt/fitness/apk-releases` на VPS. Compose монтирует каталог read-only в Nginx независимо от volume с frontend-релизами. `/android/latest.apk` и `/android/latest.json` следуют одному `current` symlink; отсутствующий APK возвращает 404, без SPA fallback. Latest не кэшируется; архивы версий неизменяемы.

В Android checkout выполнить `npm run android:publish` с process env `FITNESS_APK_SSH_TARGET` и `FITNESS_APK_SSH_KEY` (путь к существующему локальному SSH-ключу). Команда собирает production API APK, проверяет прежнюю подпись владельца, package/config/JS, архивирует вне Git, отправляет только APK/публичный manifest в приватный `/opt/fitness/apk-upload`, проверяет bytes на VPS и атомарно переключает `current`. Signing key остаётся локальным. При отказе проверки или обрыве до переключения прежняя ссылка продолжает работать. Другому APK нужен больший versionCode; одинаковая повторная публикация не меняет current. CI placeholder APK не публикуется.

После выпуска сверить latest.json, SHA256 скачанного APK, Content-Type/Content-Length/Range и 404 для неизвестного файла, затем проверить `/app` в личном чате. Только после этого выполнять согласованную рассылку через штатный центр рассылок. Ручное изменение current допускается лишь для согласованного rollback к сохранённому проверенному релизу.

### Фактический выпуск 08.10.2026

Backend production `ea86d96`, frontend/shared `22e01e9`; APK `0.6.0-dev`, versionCode6, source `51b388c`, прежняя подпись владельца. Публичная ссылка https://app.filfitclub.ru/android/latest.apk; SHA256 `483e2f8d95e216ff66e13f083801225f9a7841fcd068d9a2d06acc26393d7682`, 74634857bytes. Полное скачивание/подпись/production API/Range206/MIME/no-store/404 проверены; реальное браузерное скачивание с действующим service worker даёт те же байты. `/app` зарегистрирована, кнопка доставлена администратору.

Backup `fitness-20261008T164144Z.dump` до backend hotfix восстановлен в изолированной БД:41tables/6334rows/audit trigger verified. Миграция54 применена штатным runner, повторный запуск безопасен; пользовательские дневники не сбрасывались. Live QA использовал только временные собственные аккаунты с последующим удалением. Проверены три текста/SHA, unchecked422/stale409, отдельные3receipts, повторное подтверждение и новый JWT без новых квитанций, независимый неподтверждённый аккаунт.

Рассылка `afc3b3e0-e6c2-49d3-9221-097521f8f602`, постоянный ключ `b9ad73d8-7b7d-4fea-9a56-c6d3f73cedbd`: завершена, expected16/sent13/skipped3/failed0/pending0; skipped — `telegram_unavailable`. Тест администратору выполнен перед запуском, повтор уже доставленных сообщений не запускался.

Установленный runtime403d5d4/shared22e прошёл offline cold/restart, pixels и11instrumentation. Owner APK4 и6 побайтово совпадают по всем файлам, включая6DEX, UI/assets, config/resources, кроме AndroidManifest.xml (версия). В новых6 CI все11instrumentation прошли, но pixel check честно отклонён системным boot ANR com.android.systemui; это ограничение CI, не зелёный результат. Физическая камера/телефон не проверены. Специальное согласие на здоровье отложено владельцем; полное юридическое соответствие не заявляется.

## Анонс проверенного обновления

После завершения WEB/APK-публикации выполнять постоянное решение владельца
29.10.2026: один анонс всем действующим пользователям через выбранный канал,
основные нововведения/исправления, Telegram со ссылкой на публичный APK.
Во всех версиях доступна отдельная выжимка-оверлей, которую пользователь сам
закрывает; её прочтение не отменяет внешнюю отправку. Подготовка, preview,
идемпотентная отправка и проверка агрегатов — [RELEASE_NOTICES.md](RELEASE_NOTICES.md).
Не запускать тестовые кампании и не повторять старые рассылки.
