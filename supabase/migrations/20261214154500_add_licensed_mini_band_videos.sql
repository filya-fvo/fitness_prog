-- Local, licensed Pexels technique videos for existing mini-band variants.
-- Preserve any video assigned by a catalog administrator.
WITH videos (animation_url, video_url, duration_sec) AS (
    VALUES
        ('/exercise-gifs/mini-band-squat.gif', '/exercise-videos/mini-band-squat.mp4', 9),
        ('/exercise-gifs/mini-band-glute-bridge.gif', '/exercise-videos/mini-band-glute-bridge.mp4', 7)
)
UPDATE exercises AS exercise
SET video_url = videos.video_url,
    media_duration_sec = videos.duration_sec,
    media_source = 'external'
FROM videos
WHERE exercise.animation_url = videos.animation_url
  AND exercise.tags ? 'source:licensed-demo'
  AND NOT exercise.is_deleted
  AND exercise.video_url IS NULL;
