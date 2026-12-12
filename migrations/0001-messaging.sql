CREATE SCHEMA orbit4;
REVOKE ALL ON SCHEMA orbit4 FROM PUBLIC;
CREATE TABLE orbit4.accounts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username text UNIQUE NOT NULL,
    password_hash text NOT NULL
);
CREATE TABLE orbit4.sessions (
    digest bytea PRIMARY KEY,
    account bigint NOT NULL REFERENCES orbit4.accounts ON DELETE CASCADE,
    expires timestamptz NOT NULL DEFAULT (now() + interval '7 days')
);
CREATE INDEX session_expiry ON orbit4.sessions(expires);
CREATE TABLE orbit4.rooms (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    owner bigint NOT NULL REFERENCES orbit4.accounts,
    last_seq bigint NOT NULL DEFAULT 0
);
CREATE TABLE orbit4.members (
    room bigint NOT NULL REFERENCES orbit4.rooms ON DELETE CASCADE,
    account bigint NOT NULL REFERENCES orbit4.accounts ON DELETE CASCADE,
    PRIMARY KEY (room,account)
);
CREATE INDEX account_rooms ON orbit4.members(account,room);
CREATE TABLE orbit4.invites (
    digest bytea PRIMARY KEY,
    room bigint NOT NULL REFERENCES orbit4.rooms ON DELETE CASCADE,
    expires timestamptz NOT NULL DEFAULT (now() + interval '1 day')
);
CREATE TABLE orbit4.messages (
    room bigint NOT NULL REFERENCES orbit4.rooms ON DELETE CASCADE,
    seq bigint NOT NULL,
    sender bigint NOT NULL REFERENCES orbit4.accounts,
    nonce text NOT NULL,
    body text NOT NULL,
    created timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(room,seq),
    UNIQUE(room,sender,nonce)
);
