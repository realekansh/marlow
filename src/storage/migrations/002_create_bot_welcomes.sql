CREATE TABLE bot_welcomes (
    chat_id bigint PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    template jsonb
);
