CREATE INDEX messages_search ON orbit4.messages USING gin(to_tsvector('simple', body));
CREATE TABLE orbit4.bookmarks (
    account bigint NOT NULL REFERENCES orbit4.accounts ON DELETE CASCADE,
    room bigint NOT NULL,
    seq bigint NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account, room, seq),
    FOREIGN KEY (room, seq) REFERENCES orbit4.messages ON DELETE CASCADE
);
CREATE INDEX bookmarks_by_account ON orbit4.bookmarks(account, saved_at DESC);

