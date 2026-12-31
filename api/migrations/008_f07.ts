export const name = "008_f07";

// A coleta nasce da retirada conferida e guarda o aceite, que não volta para o apontamento nem para o
// estoque. "active" cai quando a retirada deixa de valer: o histórico não se apaga.
// As retiradas já conferidas, depois de um "down", voltam a ter a coleta, a conferir.
export const up = `
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  origin_id uuid NOT NULL UNIQUE REFERENCES entries,
  lot_id uuid NOT NULL REFERENCES lots,
  day date NOT NULL,
  collected_litres numeric(15, 3) NOT NULL CHECK (collected_litres > 0),
  accepted_litres numeric(15, 3) CHECK (accepted_litres BETWEEN 0 AND collected_litres),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'disputed', 'resolved')),
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT collections_pending_without_acceptance
    CHECK ((status = 'pending') = (accepted_litres IS NULL)),
  CONSTRAINT collections_disputed_has_difference
    CHECK (status <> 'disputed' OR accepted_litres < collected_litres),
  CONSTRAINT collections_accepted_stays CHECK (active OR accepted_litres IS NULL)
);
CREATE INDEX collections_by_day ON collections (day DESC, id DESC) WHERE active;
CREATE INDEX collections_by_lot ON collections (lot_id, day DESC, id DESC) WHERE active;

CREATE TABLE collection_revisions (
  collection_id uuid NOT NULL REFERENCES collections,
  version integer NOT NULL CHECK (version >= 1),
  actor_id uuid NOT NULL REFERENCES users,
  changed_at timestamptz(3) NOT NULL DEFAULT now(),
  reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination',
    'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other')),
  accepted_litres numeric(15, 3) CHECK (accepted_litres >= 0),
  -- Retirado menos aceito, também na linha que resolve.
  disputed_litres numeric(15, 3) CHECK (disputed_litres >= 0),
  status text NOT NULL CHECK (status IN ('pending', 'disputed', 'resolved')),
  PRIMARY KEY (collection_id, version),
  CHECK (num_nulls(accepted_litres, disputed_litres) = CASE status WHEN 'pending' THEN 2 ELSE 0 END)
);

INSERT INTO collections (origin_id, lot_id, day, collected_litres)
  SELECT id, lot_id, day, (operation->>'quantity')::numeric FROM entries
  WHERE kind = 'milk_collection' AND state = 'reviewed';
INSERT INTO collection_revisions (collection_id, version, actor_id, changed_at, reason, status)
  SELECT c.id, c.version, r.actor_id, r.changed_at, r.reason, c.status
  FROM collections c JOIN entries e ON e.id = c.origin_id
    JOIN entry_revisions r ON r.entry_id = e.id AND r.version = e.version;
-- O histórico só cresce, como o do apontamento.
REVOKE UPDATE, DELETE ON collection_revisions FROM CURRENT_USER;
`;

export const down = "DROP TABLE collection_revisions, collections;";
