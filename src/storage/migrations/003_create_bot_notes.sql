CREATE TABLE bot_notes (
    chat_id bigint NOT NULL,
    name text NOT NULL CHECK (name COLLATE "C" ~ '^[a-z0-9_-]{1,32}$'),
    template jsonb NOT NULL,
    PRIMARY KEY (chat_id, name)
);
