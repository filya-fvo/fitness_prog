-- Replace GIFs from live footage with reviewed Gym Visual or owner-approved FilFit animations.
-- Update existing records in place; workout and program exercise IDs stay intact.
WITH media (name_ru, previous_animation, animation_url, image_url, thumbnail_url, animation_tags) AS (
    VALUES
        ('Разводка в наклоне', '/exercise-gifs/2292-mu5Guxt.gif', '/exercise-gifs/0380-v1qBec9.gif', NULL, NULL, '["gymvisual", "ds:0380", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Кроссовер на верхних блоках', '/exercise-gifs/0158-7saC5zz.gif', '/exercise-gifs/0227-Pr9Rhf4.gif', NULL, NULL, '["gymvisual", "ds:0227", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Жим вверх в тренажёре сидя', '/exercise-gifs/0603-67n3r98.gif', '/exercise-gifs/2318-dNFYIU1.gif', NULL, NULL, '["gymvisual", "ds:2318", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Жим штанги на наклонной скамье', '/exercise-gifs/incline-barbell-bench-press.gif', '/exercise-gifs/0047-3TZduzM.gif', '/exercise-images/incline-barbell-bench-press-filfit-94733feb19.webp', '/exercise-thumbnails/incline-barbell-bench-press-filfit-94733feb19-start.webp', '["gymvisual", "ds:0047", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Приседания с гирей у груди', '/exercise-gifs/kettlebell-goblet-squat.gif', '/exercise-gifs/0534-ZA8b5hc.gif', NULL, NULL, '["gymvisual", "ds:0534", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Тяга гантели в наклоне с опорой на бедро', '/exercise-gifs/dumbbell-row-thigh-support.gif', '/exercise-gifs/filfit-dumbbell-row-thigh-support-cce733694f1d.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Сгибание ноги лёжа на нижнем блоке', '/exercise-gifs/lying-cable-single-leg-curl.gif', NULL, NULL, NULL, '["media:no-exact-gif"]'),
        ('Дровосек на блоке сверху вниз', '/exercise-gifs/cable-high-to-low-woodchop.gif', '/exercise-gifs/0862-fhZQPlV.gif', '/exercise-images/cable-high-to-low-woodchop-filfit-4e9267c5c3.webp', '/exercise-thumbnails/cable-high-to-low-woodchop-filfit-4e9267c5c3-start.webp', '["gymvisual", "ds:0862", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Молотковые сгибания с канатом на нижнем блоке', '/exercise-gifs/cable-rope-hammer-curl.gif', '/exercise-gifs/0165-HPlPoQA.gif', NULL, NULL, '["gymvisual", "ds:0165", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Отведение ноги назад в тренажёре', '/exercise-gifs/machine-glute-kickback.gif', '/exercise-gifs/filfit-machine-glute-kickback-364d2ad51d0f.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Приседания с мини-лентой', '/exercise-gifs/mini-band-squat.gif', '/exercise-gifs/filfit-mini-band-squat-a8b21d71f241.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Ягодичный мост с мини-лентой', '/exercise-gifs/mini-band-glute-bridge.gif', '/exercise-gifs/filfit-mini-band-glute-bridge-29e8e9289e10.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Подъёмы коленей в упоре на предплечьях', '/exercise-gifs/captains-chair-knee-raise.gif', '/exercise-gifs/filfit-captains-chair-knee-raise-400218539169.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Подъёмы коленей в висе', '/exercise-gifs/hanging-knee-raise.gif', '/exercise-gifs/0472-I3tsCnC.gif', NULL, NULL, '["gymvisual", "ds:0472", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Отжимания с руками в подвесных петлях', '/exercise-gifs/suspension-chest-press.gif', '/exercise-gifs/filfit-suspension-chest-press-76b8c85ef38a.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Разгибания рук из-за головы с резинкой', '/exercise-gifs/band-overhead-triceps-extension.gif', NULL, NULL, NULL, '["media:no-exact-gif"]'),
        ('Подъём руки в сторону с резинкой', '/exercise-gifs/band-single-arm-lateral-raise.gif', '/exercise-gifs/filfit-band-single-arm-lateral-raise-432ecc9b15d7.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]'),
        ('Разведение одной руки в наклоне с резинкой', '/exercise-gifs/band-single-arm-rear-delt-raise.gif', '/exercise-gifs/filfit-band-single-arm-rear-delt-raise-5b68dc73a085.gif', NULL, NULL, '["source:filfit-illustrated", "media:verified", "media:reviewed:2026-12-16"]')
)
UPDATE exercises AS exercise
SET animation_url = media.animation_url,
    image_url = COALESCE(media.image_url, exercise.image_url),
    thumbnail_url = COALESCE(media.thumbnail_url, exercise.thumbnail_url),
    media_review_status = CASE WHEN media.animation_url IS NULL THEN 'pending' ELSE 'verified' END,
    tags = COALESCE((
        SELECT jsonb_agg(tag)
        FROM jsonb_array_elements_text(COALESCE(exercise.tags, '[]'::jsonb)) AS previous(tag)
        WHERE tag NOT LIKE 'ds:%'
          AND tag NOT LIKE 'media:reviewed:%'
          AND tag NOT IN (
              'source:fitnessscape-incline-press', 'source:licensed-demo', 'media:verified',
              'media:no-exact-gif', 'gymvisual', '© Gym Visual'
          )
    ), '[]'::jsonb) || media.animation_tags::jsonb
FROM media
WHERE exercise.name_ru = media.name_ru
  AND exercise.animation_url = media.previous_animation
  AND NOT exercise.is_deleted;
