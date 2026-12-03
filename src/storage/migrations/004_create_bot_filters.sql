CREATE TABLE bot_filters (
    chat_id bigint NOT NULL,
    trigger text COLLATE "C" NOT NULL CHECK (char_length(trigger) BETWEEN 1 AND 256),
    template jsonb NOT NULL,
    PRIMARY KEY (chat_id, trigger)
);
