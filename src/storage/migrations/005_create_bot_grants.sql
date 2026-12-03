CREATE TABLE bot_grants (
    chat_id bigint NOT NULL,
    user_id bigint NOT NULL CHECK (user_id > 0),
    permission text COLLATE "C" NOT NULL,
    PRIMARY KEY (chat_id, user_id, permission)
);
