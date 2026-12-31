export const name = "023_f22";

const reasons = `'wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination', 'wrong_value',
    'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other'`;

// O acerto guarda o que foi declarado, e as parcelas dele ficam com as dos gastos: a baixa é a mesma nas
// duas. Bônus e desconto são só informação. O teto da saída de caixa era o do gasto, e venda passa dele.
export const up = `
CREATE TABLE settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL UNIQUE REFERENCES sales,
  sale_version integer NOT NULL CHECK (sale_version >= 1),
  actor_id uuid NOT NULL REFERENCES users,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  day date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 9007199254740991),
  reference_month text CHECK (reference_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  accepted_litres numeric(15, 3) CHECK (accepted_litres >= 0),
  reason text CHECK (reason IN (${reasons})),
  bonus_cents bigint CHECK (bonus_cents BETWEEN 0 AND 9007199254740991),
  deductions_cents bigint CHECK (deductions_cents BETWEEN 0 AND 9007199254740991),
  CONSTRAINT settlements_whole_milk CHECK ((reference_month IS NULL) = (accepted_litres IS NULL))
);

ALTER TABLE installments ALTER COLUMN expense_id DROP NOT NULL,
  ADD COLUMN settlement_id uuid REFERENCES settlements,
  ADD CONSTRAINT installments_one_origin CHECK (num_nonnulls(expense_id, settlement_id) = 1),
  ADD CONSTRAINT installments_settlement_id_position_key UNIQUE (settlement_id, position);
ALTER TABLE cash_moves DROP CONSTRAINT cash_moves_amount_cents_check,
  ADD CONSTRAINT cash_moves_amount_cents_check CHECK (amount_cents BETWEEN 1 AND 9007199254740991);

-- Um acerto não se corrige nem se apaga. Para gravar a parcela, o banco trava o acerto dela, e para isso
-- precisa poder mudar uma coluna: fica só o id, e o gatilho recusa a mudança. Na parcela, só a versão
-- muda, com a baixa.
REVOKE UPDATE, DELETE ON settlements FROM CURRENT_USER;
GRANT UPDATE (id) ON settlements TO CURRENT_USER;
CREATE FUNCTION settlements_are_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'settlements_are_final' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER settlements_are_final BEFORE UPDATE ON settlements
  FOR EACH STATEMENT EXECUTE FUNCTION settlements_are_final();
CREATE TRIGGER settlements_are_final BEFORE UPDATE ON installments FOR EACH ROW
  WHEN (num_nonnulls(OLD.settlement_id, NEW.settlement_id) > 0
    AND (OLD.id, OLD.expense_id, OLD.settlement_id, OLD.position, OLD.due_on, OLD.amount_cents)
      IS DISTINCT FROM
        (NEW.id, NEW.expense_id, NEW.settlement_id, NEW.position, NEW.due_on, NEW.amount_cents))
  EXECUTE FUNCTION settlements_are_final();
CREATE TRIGGER settlements_keep_installments BEFORE DELETE ON installments FOR EACH ROW
  WHEN (OLD.settlement_id IS NOT NULL) EXECUTE FUNCTION settlements_are_final();

-- As parcelas somam o acerto. Conferido no fim da transação, com tudo gravado.
CREATE FUNCTION settlement_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(NEW);
BEGIN
  IF EXISTS (
    SELECT FROM settlements s WHERE s.id = coalesce(line->>'settlement_id', line->>'id')::uuid
      AND s.amount_cents
        <> (SELECT coalesce(sum(amount_cents), 0) FROM installments WHERE settlement_id = s.id)
  ) THEN
    RAISE EXCEPTION 'settlement_adds_up' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER settlement_adds_up AFTER INSERT ON settlements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_adds_up();
CREATE CONSTRAINT TRIGGER settlement_adds_up AFTER INSERT ON installments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_adds_up();
`;

// Sem o acerto, a venda volta a esperar por ele, entregue como estava. As parcelas e as entradas dele
// saem juntas. As dos gastos ficam. As conferências pendentes rodam antes de mudar a tabela.
export const down = `
DROP TRIGGER settlements_are_final ON installments;
DROP TRIGGER settlements_keep_installments ON installments;
DROP TRIGGER settlement_adds_up ON installments;
UPDATE sales SET version = version + 1 WHERE id IN (SELECT sale_id FROM settlements);
GRANT DELETE ON cash_moves TO CURRENT_USER;
DELETE FROM cash_moves
  WHERE installment_id IN (SELECT id FROM installments WHERE settlement_id IS NOT NULL);
REVOKE DELETE ON cash_moves FROM CURRENT_USER;
DELETE FROM installments WHERE settlement_id IS NOT NULL;
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE cash_moves DROP CONSTRAINT cash_moves_amount_cents_check,
  ADD CONSTRAINT cash_moves_amount_cents_check CHECK (amount_cents BETWEEN 1 AND 10000000000);
ALTER TABLE installments DROP COLUMN settlement_id, ALTER COLUMN expense_id SET NOT NULL;
DROP TABLE settlements;
DROP FUNCTION settlement_adds_up, settlements_are_final;
`;
