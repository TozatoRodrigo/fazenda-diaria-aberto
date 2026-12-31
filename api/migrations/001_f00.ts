export const name = "001_f00";

export const up = `
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL UNIQUE,
  alias text NOT NULL,
  role text NOT NULL CHECK (role IN ('field', 'manager')),
  password_hash bytea NOT NULL,
  totp_secret text,
  totp_counter bigint,
  CHECK (role <> 'manager' OR totp_secret IS NOT NULL)
);

CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  device_id uuid NOT NULL REFERENCES devices,
  second_factor boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE login_attempts (
  key bytea PRIMARY KEY,
  failures integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  author_id uuid NOT NULL REFERENCES users,
  occurred_at timestamptz(3) NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 8000)
);
CREATE INDEX notes_recent ON notes (occurred_at DESC, id DESC);
CREATE INDEX notes_author_recent ON notes (author_id, occurred_at DESC, id DESC);

-- O recibo vale para qualquer operação futura, por isso record_id não aponta só para notas.
CREATE TABLE commands (
  actor_id uuid NOT NULL REFERENCES users,
  idempotency_key uuid NOT NULL,
  fingerprint bytea NOT NULL,
  record_id uuid NOT NULL,
  version integer NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, idempotency_key)
);
`;

export const down = "DROP TABLE commands, notes, login_attempts, sessions, devices, users;";
