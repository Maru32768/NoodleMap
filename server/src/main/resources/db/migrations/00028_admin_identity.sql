-- +goose Up
CREATE TABLE legacy_admin (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    email TEXT,
    google_sub TEXT
);

-- +goose Down
DROP TABLE legacy_admin;
