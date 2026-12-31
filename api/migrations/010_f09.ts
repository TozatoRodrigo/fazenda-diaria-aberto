export const name = "010_f09";

// A mudança de elegíveis entra no histórico do lote com antes e depois, também na saída que os baixa.
// "eligible_before" nulo é número que ninguém tinha informado. O peso que vale sai das pesagens
// conferidas na hora de ler: as colunas de peso do lote guardam só o que veio do cadastro.
export const up = `
ALTER TABLE stock_moves
  ADD eligible_before bigint CHECK (eligible_before >= 0),
  ADD eligible_after bigint CHECK (eligible_after >= 0),
  DROP CONSTRAINT stock_moves_kind_check,
  DROP CONSTRAINT stock_moves_direction_check,
  DROP CONSTRAINT stock_moves_zero_only_opening,
  ADD CONSTRAINT stock_moves_kind_check CHECK (kind IN ('opening', 'production', 'purchase', 'consumption',
    'loss', 'exit', 'transfer', 'adjustment', 'reservation', 'release', 'delivery', 'processing', 'eligible')),
  ADD CONSTRAINT stock_moves_direction_check CHECK (direction IN ('in', 'out', 'hold', 'release', 'none')),
  ADD CONSTRAINT stock_moves_zero_only_opening CHECK (quantity > 0 OR kind IN ('opening', 'eligible')),
  ADD CONSTRAINT stock_moves_eligible_moves_nothing CHECK ((kind = 'eligible') = (direction = 'none')
    AND (kind <> 'eligible' OR (quantity = 0 AND reason IS NOT NULL AND eligible_after IS NOT NULL))),
  ADD CONSTRAINT stock_moves_only_exit_lowers_eligible CHECK (kind = 'eligible'
    OR num_nonnulls(eligible_before, eligible_after) = 0
    OR (direction = 'out' AND num_nulls(eligible_before, eligible_after) = 0
      AND eligible_after < eligible_before));
ALTER TABLE entries ADD CONSTRAINT entries_whole_heads CHECK
  ((operation->>'heads')::numeric BETWEEN 1 AND 999999999999
    AND (operation->>'heads')::numeric = trunc((operation->>'heads')::numeric));
CREATE INDEX entries_weighings
  ON entries (lot_id, (operation #>> '{weight,weighedOn}') DESC, occurred_at DESC, received_at DESC, id DESC)
  WHERE kind = 'weighing' AND state = 'reviewed';
`;

// As linhas de elegíveis não cabem no formato anterior e saem. O número atual continua no lote.
export const down = `
DROP INDEX entries_weighings;
ALTER TABLE entries DROP CONSTRAINT entries_whole_heads;
GRANT DELETE ON stock_moves TO CURRENT_USER;
DELETE FROM stock_moves WHERE kind = 'eligible';
REVOKE DELETE ON stock_moves FROM CURRENT_USER;
ALTER TABLE stock_moves
  DROP CONSTRAINT stock_moves_only_exit_lowers_eligible,
  DROP CONSTRAINT stock_moves_eligible_moves_nothing,
  DROP CONSTRAINT stock_moves_kind_check,
  DROP CONSTRAINT stock_moves_direction_check,
  DROP CONSTRAINT stock_moves_zero_only_opening,
  DROP COLUMN eligible_before,
  DROP COLUMN eligible_after,
  ADD CONSTRAINT stock_moves_kind_check CHECK (kind IN ('opening', 'production', 'purchase', 'consumption',
    'loss', 'exit', 'transfer', 'adjustment', 'reservation', 'release', 'delivery', 'processing')),
  ADD CONSTRAINT stock_moves_direction_check CHECK (direction IN ('in', 'out', 'hold', 'release')),
  ADD CONSTRAINT stock_moves_zero_only_opening CHECK (quantity > 0 OR kind = 'opening');
`;
