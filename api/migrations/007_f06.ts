export const name = "007_f06";

// O vínculo fica só no apontamento repetido, que é estado final. A revisão não o copia: o histórico o
// lê daqui para a gestão. Os apontamentos que já existiam ganham a revisão de quando chegaram.
export const up = `
ALTER TABLE entries ADD original_id uuid REFERENCES entries CHECK (original_id <> id);
-- NOT VALID: "down" apaga os vínculos, e o repetido que sobra não pode impedir a volta.
ALTER TABLE entries ADD CONSTRAINT entries_duplicate_has_original
  CHECK ((state = 'duplicate') = (original_id IS NOT NULL)) NOT VALID;
CREATE INDEX entries_original ON entries (original_id) WHERE original_id IS NOT NULL;

CREATE TABLE entry_revisions (
  entry_id uuid NOT NULL REFERENCES entries,
  version integer NOT NULL CHECK (version >= 1),
  actor_id uuid NOT NULL REFERENCES users,
  changed_at timestamptz(3) NOT NULL DEFAULT now(),
  reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination',
    'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other')),
  day date NOT NULL,
  operation jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'returned', 'reviewed', 'duplicate')),
  PRIMARY KEY (entry_id, version)
);
INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, reason, day, operation, state)
  SELECT id, version, author_id, received_at, reason, day, operation, state FROM entries;
-- O histórico só cresce, como o do estoque.
REVOKE UPDATE, DELETE ON entry_revisions FROM CURRENT_USER;
`;

export const down = `
DROP TABLE entry_revisions;
ALTER TABLE entries DROP COLUMN original_id;
`;
