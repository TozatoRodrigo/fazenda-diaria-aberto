export const name = "003_f02";

// note_words deixa a nota e o termo buscado na mesma forma: minúsculas, Unicode composto e só letras
// e números, com um espaço entre as palavras e nas pontas. Sem pontuação, o analisador do PostgreSQL
// não junta "porteira/pasto" nem lê e-mail, endereço ou sinal: cada palavra é uma ficha. Palavra longa
// demais para o índice é ignorada por ele, sem impedir a gravação da nota.
export const up = `
CREATE FUNCTION note_words(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN ' ' || btrim(regexp_replace(normalize(lower(normalize($1, NFC)), NFC), '[^[:alnum:]]+', ' ', 'g')) || ' ';
CREATE INDEX notes_words ON notes USING gin (to_tsvector('simple', note_words(text)));
`;

export const down = "DROP INDEX notes_words; DROP FUNCTION note_words;";
