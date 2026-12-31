export const name = "018_f17";

// Uma linha por correção, com a versão do lote que ela criou. Campo que não mudou fica igual nos dois
// lados. O motivo é da lista fechada, e trocar um valor preenchido o exige.
export const up = `
CREATE TABLE lot_revisions (
  lot_id uuid NOT NULL REFERENCES lots,
  version integer NOT NULL,
  market_before text,
  market_after text,
  quality_before text,
  quality_after text,
  reason text CHECK (reason IN ('wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination',
    'wrong_value', 'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'other')),
  actor_id uuid NOT NULL REFERENCES users,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (lot_id, version),
  CONSTRAINT lot_revisions_changes CHECK
    ((market_before, quality_before) IS DISTINCT FROM (market_after, quality_after)),
  CONSTRAINT lot_revisions_never_empties CHECK
    ((market_before IS NULL OR market_after IS NOT NULL)
      AND (quality_before IS NULL OR quality_after IS NOT NULL)),
  CONSTRAINT lot_revisions_replacing_has_reason CHECK (reason IS NOT NULL
    OR (coalesce(market_before = market_after, true)
      AND coalesce(quality_before = quality_after, true)))
);
-- O histórico só cresce. Nem a própria API altera ou apaga uma linha.
REVOKE UPDATE, DELETE ON lot_revisions FROM CURRENT_USER;
`;

export const down = "DROP TABLE lot_revisions;";
