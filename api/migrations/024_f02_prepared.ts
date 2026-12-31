export const name = "024_f02_prepared";

// O banco guarda, junto da nota, o texto na forma de "note_words" e as fichas dele. Refazer isso em cada
// nota achada custava segundos por busca. São colunas geradas: trocar ou apagar o texto troca as duas.
export const up = `
ALTER TABLE notes
  ADD COLUMN words text GENERATED ALWAYS AS (note_words(text)) STORED,
  ADD COLUMN lexemes tsvector GENERATED ALWAYS AS (to_tsvector('simple', note_words(text))) STORED;
DROP INDEX notes_words;
CREATE INDEX notes_words ON notes USING gin (lexemes) WHERE withdrawn_at IS NULL;
`;

export const down = `
DROP INDEX notes_words;
ALTER TABLE notes DROP COLUMN words, DROP COLUMN lexemes;
CREATE INDEX notes_words ON notes USING gin (to_tsvector('simple', note_words(text)))
  WHERE withdrawn_at IS NULL;
`;
