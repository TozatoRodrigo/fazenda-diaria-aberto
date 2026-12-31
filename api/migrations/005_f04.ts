export const name = "005_f04";

export const up = `
CREATE TABLE lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  activity text NOT NULL,
  unit text NOT NULL,
  market text CHECK (char_length(market) BETWEEN 1 AND 80),
  plot text CHECK (char_length(plot) BETWEEN 1 AND 60),
  crop text CHECK (char_length(crop) BETWEEN 1 AND 40),
  quality text CHECK (char_length(quality) BETWEEN 1 AND 80),
  category text CHECK (char_length(category) BETWEEN 1 AND 60),
  eligible_heads bigint CHECK (eligible_heads >= 0),
  weight_basis text CHECK (weight_basis IN ('total_live', 'sample_average', 'average', 'carcass')),
  weight_kg numeric(15, 3) CHECK (weight_kg > 0),
  weighed_on date,
  -- NULL é saldo desconhecido, diferente de zero medido. Sem saldo conhecido não há o que reservar.
  physical numeric(15, 3) CHECK (physical >= 0),
  reserved numeric(15, 3) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  CONSTRAINT lots_reserved_within_physical CHECK (reserved <= coalesce(physical, 0)),
  CONSTRAINT lots_unit_of_activity CHECK ((activity, unit) IN
    (('coffee', 'kgHarvest'), ('coffee', 'bag60kg'), ('beef', 'head'), ('milk', 'litre'))),
  CONSTRAINT lots_whole_heads CHECK
    (unit <> 'head' OR (physical = trunc(physical) AND reserved = trunc(reserved))),
  CONSTRAINT lots_coffee_only CHECK (activity = 'coffee' OR num_nonnulls(plot, crop, quality) = 0),
  CONSTRAINT lots_beef_only CHECK ((activity = 'beef') = (category IS NOT NULL) AND
    (activity = 'beef' OR num_nonnulls(eligible_heads, weight_basis, weight_kg, weighed_on) = 0)),
  CONSTRAINT lots_whole_weight CHECK (num_nonnulls(weight_basis, weight_kg, weighed_on) IN (0, 3))
);
-- A equipe escolhe o lote só pelo nome, então ele não se repete na atividade. Compara sem maiúsculas,
-- com o acento em uma forma só, e o que "\\S" da entrada exclui some nas pontas e vale um espaço no meio. A ordenação é a do
-- próprio PostgreSQL porque a do banco pode não conhecer "Ã". O nome fica como a pessoa escreveu.
CREATE UNIQUE INDEX lots_one_name ON lots (activity, lower(btrim(regexp_replace(normalize(label, NFC),
  E'[ \\t\\n\\u000B\\f\\r\\u00A0\\u1680\\u2000\\u2001\\u2002\\u2003\\u2004\\u2005\\u2006\\u2007\\u2008\\u2009\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+',
  ' ', 'g')) COLLATE pg_c_utf8));
CREATE INDEX lots_recent ON lots (created_at DESC, id DESC);
CREATE INDEX lots_activity_recent ON lots (activity, created_at DESC, id DESC);

-- seq dá a ordem das linhas do mesmo dia, inclusive das gravadas no mesmo ato.
CREATE TABLE stock_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  lot_id uuid NOT NULL REFERENCES lots,
  origin_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opening', 'production', 'purchase', 'consumption', 'loss', 'exit',
    'transfer', 'adjustment', 'reservation', 'release', 'delivery', 'processing')),
  direction text NOT NULL CHECK (direction IN ('in', 'out', 'hold', 'release')),
  quantity numeric(15, 3) NOT NULL CHECK (quantity >= 0),
  reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination',
    'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other')),
  physical_after numeric(15, 3) CHECK (physical_after >= 0),
  reserved_after numeric(15, 3) NOT NULL CHECK (reserved_after >= 0),
  CONSTRAINT stock_moves_opening_in CHECK (kind <> 'opening' OR direction = 'in'),
  CONSTRAINT stock_moves_zero_only_opening CHECK (quantity > 0 OR kind = 'opening')
);
CREATE UNIQUE INDEX stock_moves_one_opening ON stock_moves (lot_id) WHERE kind = 'opening';
CREATE INDEX stock_moves_history ON stock_moves (lot_id, day DESC, seq DESC);
-- O histórico só cresce. Nem a própria API altera ou apaga uma linha.
REVOKE UPDATE, DELETE ON stock_moves FROM CURRENT_USER;
`;

export const down = "DROP TABLE stock_moves, lots;";
