-- FitnessScape, CC BY 3.0. The GIF is a trimmed, locally hosted demonstration.
-- https://commons.wikimedia.org/wiki/File:Incline_press_-_exercise_demonstration_video.webm
INSERT INTO exercises (
    name_ru, muscle_group, equipment, description, technique, common_mistakes, difficulty,
    animation_url, image_url, thumbnail_url, media_source, secondary_muscle_groups, tags, media_review_status
)
SELECT
    'Жим штанги на наклонной скамье',
    'грудь',
    'штанга',
    'Наклонный жим штанги с акцентом на верхнюю часть груди. Также работают передние дельты и трицепсы.',
    '1. Поставьте скамью под умеренным углом. Упритесь стопами в пол, прижмите таз к скамье, сведите лопатки.
2. Возьмите гриф закрытым хватом немного шире плеч. Снимите его со стоек и удерживайте над плечами.
3. Плавно опустите гриф к верхней части груди, удерживая кисти над предплечьями.
4. Выжмите штангу вверх и немного назад, к исходной позиции над плечами. После подхода верните гриф на стойки.',
    'Отрыв таза, залом кистей, отскок грифа от груди, движение грифа к шее.',
    3,
    '/exercise-gifs/incline-barbell-bench-press.gif',
    '/exercise-images/incline-barbell-bench-press.webp',
    '/exercise-thumbnails/incline-barbell-bench-press.webp',
    'none',
    '["плечи", "трицепс"]'::jsonb,
    '["source:fitnessscape-incline-press", "curated", "media:verified", "media:reviewed:2026-12-13", "primary:chest", "secondary:triceps", "secondary:deltoids", "pattern:horizontal_push", "role:main", "equipment:barbell", "focus:upper_chest"]'::jsonb,
    'verified'
WHERE NOT EXISTS (
    SELECT 1 FROM exercises WHERE NOT is_deleted AND name_ru = 'Жим штанги на наклонной скамье'
);
