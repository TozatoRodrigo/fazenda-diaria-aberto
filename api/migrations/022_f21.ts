export const name = "022_f21";

// Uma linha por entrega, que não muda nem se apaga. A saída apontada serve a uma entrega só. O aceite do
// leite fica na coleta, e a quantidade que resta sai da soma daqui.
export const up = `
CREATE TABLE deliveries (
  id uuid PRIMARY KEY,
  sale_id uuid NOT NULL REFERENCES sales,
  actor_id uuid NOT NULL REFERENCES users,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  day date NOT NULL,
  quantity numeric(15, 3) NOT NULL CHECK (quantity > 0),
  carcass_kg numeric(15, 3) CHECK (carcass_kg > 0),
  entry_id uuid UNIQUE REFERENCES entries
);
CREATE INDEX deliveries_of_sale ON deliveries (sale_id, day DESC, id DESC);
REVOKE UPDATE, DELETE ON deliveries FROM CURRENT_USER;

-- Cancelada ou encerrada, a venda fica assim. A versão ainda sobe com o acerto.
CREATE FUNCTION sales_end_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'sales_end_is_final' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER sales_end_is_final BEFORE UPDATE ON sales FOR EACH ROW
  WHEN (OLD.ended_at IS NOT NULL
    AND (OLD.ended_kind, OLD.ended_quantity, OLD.ended_reason, OLD.ended_by, OLD.ended_at)
      IS DISTINCT FROM
        (NEW.ended_kind, NEW.ended_quantity, NEW.ended_reason, NEW.ended_by, NEW.ended_at))
  EXECUTE FUNCTION sales_end_is_final();

-- A cabeça que já tinha saído pelo apontamento só deixa os elegíveis quando a gestão diz que era da venda.
ALTER TABLE stock_moves
  DROP CONSTRAINT stock_moves_only_exit_lowers_eligible,
  ADD CONSTRAINT stock_moves_only_exit_lowers_eligible CHECK (kind = 'eligible'
    OR num_nonnulls(eligible_before, eligible_after) = 0
    OR ((direction = 'out' OR (kind = 'delivery' AND direction = 'release'))
      AND num_nulls(eligible_before, eligible_after) = 0 AND eligible_after < eligible_before));
`;

// A venda entregue em parte não cabe na versão anterior, que soltaria a reserva inteira: sai com o que
// ainda reservava e com as linhas da reserva. O que saiu do estoque continua fora.
export const down = `
CREATE TEMP TABLE undone ON COMMIT DROP AS
  SELECT s.id, s.lot_id, CASE WHEN s.ended_at IS NULL THEN s.quantity - sum(d.quantity) ELSE 0 END AS rest
  FROM sales s JOIN deliveries d ON d.sale_id = s.id GROUP BY s.id;
UPDATE lots l SET version = l.version + 1, reserved = l.reserved - u.rest
  FROM (SELECT lot_id, sum(rest) AS rest FROM undone GROUP BY lot_id) u
  WHERE u.lot_id = l.id AND u.rest > 0;
GRANT DELETE ON stock_moves, sales TO CURRENT_USER;
DELETE FROM stock_moves WHERE direction IN ('hold', 'release')
  AND (kind = 'delivery' OR origin_id IN (SELECT id FROM undone));
DROP TABLE deliveries;
DELETE FROM sales WHERE id IN (SELECT id FROM undone);
REVOKE DELETE ON stock_moves, sales FROM CURRENT_USER;
DROP TABLE undone;
DROP TRIGGER sales_end_is_final ON sales;
DROP FUNCTION sales_end_is_final;
ALTER TABLE stock_moves
  DROP CONSTRAINT stock_moves_only_exit_lowers_eligible,
  ADD CONSTRAINT stock_moves_only_exit_lowers_eligible CHECK (kind = 'eligible'
    OR num_nonnulls(eligible_before, eligible_after) = 0
    OR (direction = 'out' AND num_nulls(eligible_before, eligible_after) = 0
      AND eligible_after < eligible_before));
`;
