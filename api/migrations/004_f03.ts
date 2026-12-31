export const name = "004_f03";

// "notes" guarda a versão atual e quem a fez. "note_revisions" guarda as que ela substituiu, sem alterar
// nem apagar. A nota retirada fica no banco até a eliminação ser decidida, mas sai do índice de palavras.
export const up = `
ALTER TABLE notes
  ADD COLUMN changed_by uuid REFERENCES users,
  ADD COLUMN changed_at timestamptz(3),
  ADD COLUMN reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date',
    'wrong_destination', 'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'other')),
  ADD COLUMN withdrawn_by uuid REFERENCES users,
  ADD COLUMN withdrawn_at timestamptz(3),
  ADD CONSTRAINT notes_whole_change CHECK (num_nonnulls(changed_by, changed_at, reason) IN (0, 3)),
  ADD CONSTRAINT notes_whole_withdrawal CHECK (num_nonnulls(withdrawn_by, withdrawn_at) IN (0, 2));

CREATE TABLE note_revisions (
  note_id uuid NOT NULL REFERENCES notes,
  version integer NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  changed_at timestamptz(3) NOT NULL,
  reason text,
  text text NOT NULL,
  PRIMARY KEY (note_id, version)
);
REVOKE UPDATE, DELETE ON note_revisions FROM CURRENT_USER;

DROP INDEX notes_words;
CREATE INDEX notes_words ON notes USING gin (to_tsvector('simple', note_words(text)))
  WHERE withdrawn_at IS NULL;
`;

// Sem as colunas, a nota retirada voltaria a aparecer. Nesse caso não desfaz.
export const down = `
DO $$ BEGIN
  IF EXISTS (SELECT FROM notes WHERE withdrawn_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Existem notas retiradas.';
  END IF;
END $$;
DROP TABLE note_revisions;
DROP INDEX notes_words;
ALTER TABLE notes DROP COLUMN changed_by, DROP COLUMN changed_at, DROP COLUMN reason,
  DROP COLUMN withdrawn_by, DROP COLUMN withdrawn_at;
CREATE INDEX notes_words ON notes USING gin (to_tsvector('simple', note_words(text)));
`;
