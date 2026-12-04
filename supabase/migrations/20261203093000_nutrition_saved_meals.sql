CREATE TABLE nutrition_saved_meals (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    meal_type meal_type NOT NULL,
    items JSONB NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX ix_nutrition_saved_meals_user_id ON nutrition_saved_meals (user_id);

CREATE TABLE nutrition_saved_meal_receipts (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    item_count INTEGER NOT NULL,
    PRIMARY KEY (user_id, operation_id)
);
