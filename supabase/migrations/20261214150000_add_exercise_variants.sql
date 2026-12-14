-- Add media-reviewed catalog variants without modifying existing exercise IDs.
-- Media reviews and sources are listed in docs/EXERCISE_VARIANTS_2026-12-14.md.
WITH variants (
    name_ru, muscle_group, equipment, description, technique, common_mistakes, difficulty,
    weight_rule, animation_url, image_url, thumbnail_url, media_source, media_review_status,
    secondary_muscle_groups, tags
) AS (
    VALUES
    (
        'Приседания с гирей у груди',
        'ноги',
        'гиря',
        'Вариант приседаний с одной гирей. Основная нагрузка приходится на квадрицепсы и ягодицы.',
        '1. Удерживайте гирю двумя руками вплотную к груди. Поставьте стопы на удобную ширину.
2. Согните колени и тазобедренные суставы. Опускайтесь на глубину, на которой сохраняете равновесие и опору всей стопой.
3. Встаньте, одновременно выпрямляя ноги и таз. Колени направляйте по линии носков.',
        'Подъём пяток, сведение коленей, отведение гири далеко от груди.',
        2,
        'total',
        '/exercise-gifs/kettlebell-goblet-squat.gif',
        '/exercise-images/kettlebell-goblet-squat.webp',
        '/exercise-thumbnails/kettlebell-goblet-squat.webp',
        'none',
        'verified',
        '["ягодицы", "пресс"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:quads", "secondary:glutes", "secondary:core", "pattern:squat", "role:main", "equipment:kettlebell"]'::jsonb
    ),
    (
        'Тяга гантели в наклоне с опорой на бедро',
        'спина',
        'гантели',
        'Тяга одной рукой для широчайших и верхней части спины. Для опоры достаточно передней ноги.',
        '1. Поставьте разноимённую рабочей руке ногу вперёд. Слегка согните её и обопритесь свободной рукой о бедро выше колена.
2. Наклонитесь от таза. Держите спину ровно, а гантель — под рабочим плечом.
3. Ведите локоть назад вдоль корпуса, затем плавно опустите гантель. Выполните подход на обе стороны.',
        'Разворот корпуса, рывок плечом, опора рукой прямо на коленную чашечку.',
        2,
        'total',
        '/exercise-gifs/dumbbell-row-thigh-support.gif',
        '/exercise-images/dumbbell-row-thigh-support.webp',
        '/exercise-thumbnails/dumbbell-row-thigh-support.webp',
        'none',
        'verified',
        '["бицепс", "плечи"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:back", "secondary:biceps", "secondary:rear_deltoids", "pattern:horizontal_pull", "role:main", "equipment:dumbbells", "unilateral"]'::jsonb
    ),
    (
        'Сгибание ноги лёжа на нижнем блоке',
        'ноги',
        'блок/кроссовер',
        'Изоляция задней поверхности бедра. Понадобятся нижний блок, манжета на голеностоп и устойчивая скамья.',
        '1. Поставьте скамью так, чтобы трос шёл к стопе по прямой. Закрепите манжету и лягте на живот ногами к блоку.
2. Удерживайте таз на скамье и согните рабочее колено, подтягивая пятку к ягодицам.
3. Плавно разогните колено до исходного положения. Поменяйте ногу после подхода.',
        'Отрыв таза, прогиб поясницы, бросок веса при опускании.',
        2,
        'total',
        '/exercise-gifs/lying-cable-single-leg-curl.gif',
        '/exercise-images/lying-cable-single-leg-curl.webp',
        '/exercise-thumbnails/lying-cable-single-leg-curl.webp',
        'none',
        'verified',
        '["икры"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:hamstrings", "secondary:calves", "pattern:knee_flexion", "role:accessory", "equipment:machines", "unilateral"]'::jsonb
    ),
    (
        'Дровосек на блоке сверху вниз',
        'пресс',
        'блок/кроссовер',
        'Диагональная тяга для косых мышц живота и контроля поворота корпуса.',
        '1. Встаньте боком к верхнему блоку, стопы чуть шире таза. Возьмите рукоять обеими руками.
2. Слегка согните локти. Проведите рукоять по диагонали к противоположному боку, поворачивая грудную клетку и таз согласованно.
3. Плавно вернитесь к блоку. Дайте стопе довернуться вместе с тазом и повторите на другую сторону.',
        'Рывок руками, поворот поясницы при неподвижном тазе, резкое возвращение троса.',
        2,
        'total',
        '/exercise-gifs/cable-high-to-low-woodchop.gif',
        '/exercise-images/cable-high-to-low-woodchop.webp',
        '/exercise-thumbnails/cable-high-to-low-woodchop.webp',
        'none',
        'verified',
        '["плечи"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:core", "secondary:deltoids", "pattern:rotation", "role:accessory", "equipment:machines", "unilateral"]'::jsonb
    ),
    (
        'Молотковые сгибания с канатом на нижнем блоке',
        'бицепс',
        'блок/кроссовер',
        'Вариант молотковых сгибаний с нейтральным хватом. Нагрузку получают бицепс, плечевая и плечелучевая мышцы.',
        '1. Прикрепите канат к нижнему блоку и возьмитесь за концы ладонями друг к другу.
2. Держите локти по бокам и согните руки, подтягивая концы каната к плечам.
3. Медленно опустите канат. Сохраняйте положение плеч и кистей.',
        'Раскачивание корпуса, выведение локтей вперёд, залом запястий.',
        2,
        'total',
        '/exercise-gifs/cable-rope-hammer-curl.gif',
        '/exercise-images/cable-rope-hammer-curl.webp',
        '/exercise-thumbnails/cable-rope-hammer-curl.webp',
        'none',
        'verified',
        '["предплечья"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:biceps", "secondary:forearms", "pattern:elbow_flexion", "role:accessory", "equipment:machines"]'::jsonb
    ),
    (
        'Отведение ноги назад в тренажёре',
        'ноги',
        'тренажёр',
        'Разгибание бедра с опорой корпуса. Подходит для отдельной работы на ягодицы, когда есть тренажёр для отведения ноги назад.',
        '1. Настройте упор и рычаг по росту. Обопритесь на подушку и установите рабочую ногу на рычаг.
2. Отведите бедро назад, сохраняя таз ровным и опору корпуса.
3. Плавно верните ногу. Используйте амплитуду, в которой движение идёт из бедра, затем смените сторону.',
        'Разворот таза, прогиб поясницы, отрыв от опоры, рывок рычага.',
        2,
        'total',
        '/exercise-gifs/machine-glute-kickback.gif',
        '/exercise-images/machine-glute-kickback.webp',
        '/exercise-thumbnails/machine-glute-kickback.webp',
        'none',
        'verified',
        '["бицепс бедра"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:glutes", "secondary:hamstrings", "pattern:hip_extension", "role:accessory", "equipment:machines", "unilateral"]'::jsonb
    ),
    (
        'Приседания с мини-лентой',
        'ноги',
        'резинка',
        'Присед с короткой резиновой петлёй над коленями. Подойдёт дома и на улице.',
        '1. Наденьте мини-ленту на бёдра чуть выше коленей. Поставьте стопы примерно на ширину плеч.
2. Отведите таз немного назад и согните колени. Сохраняйте натяжение ленты, колени направляйте по линии носков.
3. Встаньте с опорой на всю стопу и повторите.',
        'Сведение коленей внутрь, отрыв пяток, чрезмерное разведение коленей.',
        2,
        'none',
        '/exercise-gifs/mini-band-squat.gif',
        '/exercise-images/mini-band-squat.webp',
        '/exercise-thumbnails/mini-band-squat.webp',
        'none',
        'verified',
        '["ягодицы", "пресс"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:quads", "secondary:glutes", "secondary:core", "pattern:squat", "role:main", "equipment:bands", "load:reps_only"]'::jsonb
    ),
    (
        'Ягодичный мост с мини-лентой',
        'ноги',
        'резинка',
        'Ягодичный мост с петлёй над коленями. Для варианта достаточно мини-ленты и свободного места на полу.',
        '1. Лягте на спину и согните колени. Наденьте мини-ленту выше коленей, поставьте стопы на пол.
2. Сохраняя лёгкое натяжение ленты, поднимите таз до линии плеч, таза и коленей.
3. Плавно опустите таз. На протяжении подхода удерживайте колени по линии стоп.',
        'Сведение коленей, отрыв стоп, переразгибание поясницы в верхней точке.',
        2,
        'none',
        '/exercise-gifs/mini-band-glute-bridge.gif',
        '/exercise-images/mini-band-glute-bridge.webp',
        '/exercise-thumbnails/mini-band-glute-bridge.webp',
        'none',
        'verified',
        '["бицепс бедра", "пресс"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:glutes", "secondary:hamstrings", "secondary:core", "pattern:hip_extension", "role:accessory", "equipment:bands", "load:reps_only"]'::jsonb
    ),
    (
        'Подъёмы коленей в упоре на предплечьях',
        'пресс',
        'тренажёр',
        'Подъём коленей в стойке с опорой на предплечья. Вариант для пресса с устойчивым положением верхней части тела.',
        '1. Поставьте предплечья на подушки, возьмитесь за рукояти и упритесь спиной в спинку.
2. Поднимите согнутые колени, слегка подкручивая таз вперёд в верхней точке.
3. Медленно опустите ноги. Начинайте каждый повтор без раскачки.',
        'Мах ногами, запрокидывание головы, проваливание в плечах.',
        2,
        'none',
        '/exercise-gifs/captains-chair-knee-raise.gif',
        '/exercise-images/captains-chair-knee-raise.webp',
        '/exercise-thumbnails/captains-chair-knee-raise.webp',
        'none',
        'verified',
        '["ноги"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:core", "secondary:hip_flexors", "pattern:core_flexion", "role:accessory", "equipment:machines", "load:reps_only"]'::jsonb
    ),
    (
        'Подъёмы коленей в висе',
        'пресс',
        'турник',
        'Упражнение для пресса на перекладине. Можно делать на уличном турнике.',
        '1. Возьмитесь за перекладину закрытым хватом и стабилизируйте плечи.
2. Поднимите согнутые колени и немного подкрутите таз, сохраняя корпус под перекладиной.
3. Плавно опустите ноги до спокойного виса. Перед следующим повтором погасите раскачку.',
        'Мах ногами, падение из верхней точки, раскачивание между повторами.',
        3,
        'none',
        '/exercise-gifs/hanging-knee-raise.gif',
        '/exercise-images/hanging-knee-raise.webp',
        '/exercise-thumbnails/hanging-knee-raise.webp',
        'none',
        'verified',
        '["ноги", "предплечья"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:core", "secondary:hip_flexors", "secondary:forearms", "pattern:core_flexion", "role:accessory", "equipment:pullup_bar", "load:reps_only"]'::jsonb
    ),
    (
        'Отжимания с руками в подвесных петлях',
        'грудь',
        'подвесные петли',
        'Жим с собственным весом с опорой руками на рукояти подвесных петель. Чем ближе корпус к вертикали, тем легче движение.',
        '1. Надёжно закрепите петли выше головы и встаньте спиной к точке крепления. Возьмитесь за рукояти и наклоните прямой корпус, опираясь на носки.
2. Согните локти, контролируя положение рук и натяжение обеих строп.
3. Выпрямите руки и вернитесь к исходному наклону. Удерживайте рёбра над тазом.',
        'Провисание таза, потеря натяжения, разведение локтей до уровня плеч.',
        3,
        'none',
        '/exercise-gifs/suspension-chest-press.gif',
        '/exercise-images/suspension-chest-press.webp',
        '/exercise-thumbnails/suspension-chest-press.webp',
        'none',
        'verified',
        '["трицепс", "плечи", "пресс"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:chest", "secondary:triceps", "secondary:deltoids", "secondary:core", "pattern:horizontal_push", "role:main", "equipment:suspension", "load:reps_only"]'::jsonb
    ),
    (
        'Разгибания рук из-за головы с резинкой',
        'трицепс',
        'резинка',
        'Разгибание рук с длинной резинкой, закреплённой сзади. Вариант на трицепс без блока и гантелей.',
        '1. Закрепите длинную резинку на устойчивой опоре позади себя. Возьмитесь за концы и отойдите до лёгкого натяжения.
2. Поднимите руки по диагонали над головой. Слегка наклоните прямой корпус и согните локти, заведя кисти назад.
3. Выпрямите локти, сохраняя положение плеч. Вернитесь плавно и без провисания резинки.',
        'Раскачивание корпуса, сильный прогиб поясницы, разведение локтей и резкий возврат.',
        2,
        'none',
        '/exercise-gifs/band-overhead-triceps-extension.gif',
        '/exercise-images/band-overhead-triceps-extension.webp',
        '/exercise-thumbnails/band-overhead-triceps-extension.webp',
        'none',
        'verified',
        '["плечи", "пресс"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:triceps", "secondary:deltoids", "secondary:core", "pattern:elbow_extension", "role:accessory", "equipment:bands", "load:reps_only"]'::jsonb
    ),
    (
        'Подъём руки в сторону с резинкой',
        'плечи',
        'резинка',
        'Упражнение с длинной петлёй для средней части дельтовидной мышцы. Для каждой стороны требуется свободное место сбоку.',
        '1. Прижмите нижний конец резинки стопой со стороны рабочей руки. Возьмитесь за другой конец, слегка согните локоть.
2. Поднимите руку в сторону примерно до уровня плеча в контролируемой амплитуде.
3. Плавно опустите руку. Закончите подход и повторите на другой стороне.',
        'Раскачивание, подъём плеча к уху, рывок резинки, опора на неустойчивый участок ленты.',
        2,
        'none',
        '/exercise-gifs/band-single-arm-lateral-raise.gif',
        '/exercise-images/band-single-arm-lateral-raise.webp',
        '/exercise-thumbnails/band-single-arm-lateral-raise.webp',
        'none',
        'verified',
        '["трапеции"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:deltoids", "secondary:traps", "pattern:shoulder_abduction", "role:accessory", "equipment:bands", "focus:side_delts", "unilateral", "load:reps_only"]'::jsonb
    ),
    (
        'Разведение одной руки в наклоне с резинкой',
        'плечи',
        'резинка',
        'Вариант для задней части дельтовидной мышцы. Резинка позволяет выполнить движение без гантелей и тренажёра.',
        '1. Наступите на конец резинки со стороны рабочей руки и возьмитесь за другой конец. Наклонитесь от таза, упритесь свободной ладонью в бедро.
2. Слегка согните локоть и отведите рабочую руку в сторону до линии плеч, сохраняя положение туловища.
3. Плавно верните руку вниз. Выполните движение на обе стороны.',
        'Доворот корпуса, рывок, сильное сгибание локтя и потеря устойчивости.',
        2,
        'none',
        '/exercise-gifs/band-single-arm-rear-delt-raise.gif',
        '/exercise-images/band-single-arm-rear-delt-raise.webp',
        '/exercise-thumbnails/band-single-arm-rear-delt-raise.webp',
        'none',
        'verified',
        '["спина"]'::jsonb,
        '["source:licensed-demo", "curated", "media:verified", "media:reviewed:2026-12-14", "primary:deltoids", "secondary:upper_back", "pattern:horizontal_abduction", "role:accessory", "equipment:bands", "focus:rear_delts", "unilateral", "load:reps_only"]'::jsonb
    )
)
INSERT INTO exercises (
    name_ru, muscle_group, equipment, description, technique, common_mistakes, difficulty,
    weight_rule, animation_url, image_url, thumbnail_url, media_source, media_review_status,
    secondary_muscle_groups, tags
)
SELECT
    name_ru, muscle_group, equipment, description, technique, common_mistakes, difficulty,
    weight_rule, animation_url, image_url, thumbnail_url, media_source, media_review_status,
    secondary_muscle_groups, tags
FROM variants
WHERE NOT EXISTS (
    SELECT 1
    FROM exercises AS existing
    WHERE NOT existing.is_deleted
      AND lower(btrim(existing.name_ru)) = lower(btrim(variants.name_ru))
);
