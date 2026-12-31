export const name = "006_f05";

// A operação fica como a pessoa informou, no formato do contrato. As colunas de busca saem dela, para
// os dois nunca divergirem. O gasto entra pela atividade escrita no apontamento, que pode faltar.
export const up = `
CREATE TABLE entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  author_id uuid NOT NULL REFERENCES users,
  occurred_at timestamptz(3) NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  day date NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'returned', 'reviewed', 'duplicate')),
  reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination',
    'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other')),
  operation jsonb NOT NULL,
  kind text NOT NULL GENERATED ALWAYS AS (operation->>'kind') STORED CHECK (kind IN ('expense',
    'milk_production', 'milk_use', 'milk_discard', 'milk_collection', 'coffee_harvest',
    'coffee_processing', 'cattle_in', 'cattle_out', 'weighing', 'no_activity')),
  activity text GENERATED ALWAYS AS (coalesce(operation->>'activity',
    CASE split_part(operation->>'kind', '_', 1) WHEN 'milk' THEN 'milk' WHEN 'coffee' THEN 'coffee'
      WHEN 'cattle' THEN 'beef' WHEN 'weighing' THEN 'beef' END)) STORED,
  lot_id uuid GENERATED ALWAYS AS ((operation->>'lotId')::uuid) STORED REFERENCES lots,
  CONSTRAINT entries_positive_quantity CHECK ((operation->>'quantity')::numeric > 0)
);
CREATE INDEX entries_recent ON entries (occurred_at DESC, id DESC);
CREATE INDEX entries_author_recent ON entries (author_id, occurred_at DESC, id DESC);
CREATE INDEX entries_day_recent ON entries (day, occurred_at DESC, id DESC);
`;

export const down = "DROP TABLE entries;";
