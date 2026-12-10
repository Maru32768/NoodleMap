-- +goose Up
ALTER TABLE shops DROP COLUMN postal_code;

-- +goose Down
ALTER TABLE shops ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';
