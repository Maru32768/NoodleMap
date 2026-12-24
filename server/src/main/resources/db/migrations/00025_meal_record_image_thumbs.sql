-- +goose Up
ALTER TABLE meal_record_images ADD COLUMN thumb_storage_key TEXT;

-- +goose Down
ALTER TABLE meal_record_images DROP COLUMN thumb_storage_key;
