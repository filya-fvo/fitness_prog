CREATE TABLE IF NOT EXISTS user_exercise_notes (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exercise_id uuid NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
    PRIMARY KEY (user_id, exercise_id)
);
