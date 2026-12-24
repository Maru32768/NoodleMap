-- +goose Up
CREATE TABLE meal_record_drafts (
    id            TEXT NOT NULL PRIMARY KEY,
    shop_ids      TEXT NOT NULL DEFAULT '[]',
    venue_name    TEXT,
    eaten_on      TEXT CHECK (eaten_on IS NULL OR
        (eaten_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(eaten_on, '+0 days') IS eaten_on)),
    menu_items    TEXT NOT NULL DEFAULT '[]',
    rate          REAL CHECK (rate BETWEEN 0 AND 100),
    rate_shop_ids TEXT NOT NULL DEFAULT '[]',
    public_note   TEXT,
    private_note  TEXT,
    version       INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
    updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- +goose StatementBegin
CREATE TRIGGER update_meal_record_drafts_modtime
AFTER UPDATE ON meal_record_drafts
FOR EACH ROW
BEGIN
    UPDATE meal_record_drafts SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
END;
-- +goose StatementEnd

CREATE TABLE meal_record_draft_images (
    id                TEXT NOT NULL PRIMARY KEY,
    draft_id          TEXT NOT NULL,
    storage_key       TEXT NOT NULL,
    thumb_storage_key TEXT,
    width             INTEGER NOT NULL CHECK (width > 0),
    height            INTEGER NOT NULL CHECK (height > 0),
    caption           TEXT CHECK (length(caption) <= 100),
    sort_order        INTEGER NOT NULL,
    created_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (draft_id) REFERENCES meal_record_drafts (id) ON DELETE CASCADE
);

CREATE INDEX idx_meal_record_draft_images_draft_id ON meal_record_draft_images (draft_id);

-- +goose StatementBegin
CREATE TRIGGER update_meal_record_draft_images_modtime
AFTER UPDATE ON meal_record_draft_images
FOR EACH ROW
BEGIN
    UPDATE meal_record_draft_images SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
END;
-- +goose StatementEnd

-- Migrate any legacy 00026 status='draft' rows with their ordered shops and menu items.
INSERT INTO meal_record_drafts (id, shop_ids, venue_name, eaten_on, menu_items, rate, public_note, private_note, created_at, updated_at)
SELECT
    r.id,
    COALESCE(
        (SELECT json_group_array(s.shop_id) FROM (SELECT shop_id FROM meal_record_shops WHERE meal_record_id = r.id ORDER BY sort_order) s),
        '[]'
    ),
    v.name,
    r.eaten_on,
    COALESCE(
        (SELECT json_group_array(
            CASE
                WHEN m.price IS NOT NULL THEN json_object('name', m.name, 'isLimited', CASE WHEN m.is_limited != 0 THEN json('true') ELSE json('false') END, 'price', m.price)
                ELSE json_object('name', m.name, 'isLimited', CASE WHEN m.is_limited != 0 THEN json('true') ELSE json('false') END)
            END
        ) FROM (SELECT name, is_limited, price FROM meal_record_menu_items WHERE meal_record_id = r.id ORDER BY sort_order) m),
        '[]'
    ),
    r.rate,
    r.public_note,
    r.private_note,
    r.created_at,
    r.updated_at
FROM meal_records r
LEFT JOIN venues v ON v.id = r.venue_id
WHERE r.status = 'draft';

CREATE TEMP TABLE _migrated_draft_venue_ids (id TEXT PRIMARY KEY);
INSERT OR IGNORE INTO _migrated_draft_venue_ids (id)
SELECT venue_id FROM meal_records WHERE status = 'draft' AND venue_id IS NOT NULL;

DELETE FROM meal_record_images WHERE meal_record_id IN (SELECT id FROM meal_records WHERE status = 'draft');
DELETE FROM meal_record_menu_items WHERE meal_record_id IN (SELECT id FROM meal_records WHERE status = 'draft');
DELETE FROM meal_record_shops WHERE meal_record_id IN (SELECT id FROM meal_records WHERE status = 'draft');
DELETE FROM meal_records WHERE status = 'draft';

-- Remove draft-only venue rows so unpublished venue names are not exposed via /api/v1/venues/{id}.
DELETE FROM venues
WHERE id IN (SELECT id FROM _migrated_draft_venue_ids)
  AND id NOT IN (SELECT venue_id FROM meal_records WHERE venue_id IS NOT NULL);
DROP TABLE _migrated_draft_venue_ids;

DROP INDEX idx_meal_records_status;
ALTER TABLE meal_records DROP COLUMN status;

-- +goose Down
ALTER TABLE meal_records ADD COLUMN status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('draft', 'published'));
CREATE INDEX idx_meal_records_status ON meal_records (status);
DROP TRIGGER IF EXISTS update_meal_record_draft_images_modtime;
DROP TABLE IF EXISTS meal_record_draft_images;
DROP TRIGGER IF EXISTS update_meal_record_drafts_modtime;
DROP TABLE IF EXISTS meal_record_drafts;
