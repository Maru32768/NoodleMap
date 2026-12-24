-- +goose Up
ALTER TABLE meal_records ADD COLUMN status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('draft', 'published'));
CREATE INDEX idx_meal_records_status ON meal_records (status);

-- +goose Down
DROP INDEX idx_meal_records_status;
ALTER TABLE meal_records DROP COLUMN status;
