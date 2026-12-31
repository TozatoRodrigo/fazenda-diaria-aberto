export const name = "014_f13";

// O pagamento fica fora do que a equipe lê, como o plano. O gasto e o apontamento não mudam com ele.
export const up = `
CREATE TABLE cash_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_id uuid NOT NULL REFERENCES installments,
  actor_id uuid NOT NULL REFERENCES users,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  day date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000000)
);
CREATE INDEX cash_moves_by_installment ON cash_moves (installment_id);

-- Não há estorno. Ao retirar uma parcela, o banco trava as saídas dela, e para isso precisa poder mudar
-- uma coluna: fica só o id, e o gatilho recusa a mudança.
REVOKE UPDATE, DELETE ON cash_moves FROM CURRENT_USER;
GRANT UPDATE (id) ON cash_moves TO CURRENT_USER;
CREATE FUNCTION cash_moves_are_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'cash_moves_are_final' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER cash_moves_are_final BEFORE UPDATE ON cash_moves
  FOR EACH STATEMENT EXECUTE FUNCTION cash_moves_are_final();

-- Os pagamentos cabem na parcela. Conferido no fim da transação, com tudo gravado.
CREATE FUNCTION payments_fit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(NEW);
BEGIN
  IF EXISTS (
    SELECT FROM installments i WHERE i.id = coalesce(line->>'installment_id', line->>'id')::uuid
      AND i.amount_cents
        < (SELECT coalesce(sum(amount_cents), 0) FROM cash_moves WHERE installment_id = i.id)
  ) THEN
    RAISE EXCEPTION 'payments_fit' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER payments_fit AFTER INSERT ON cash_moves
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payments_fit();
CREATE CONSTRAINT TRIGGER payments_fit AFTER UPDATE ON installments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payments_fit();

-- Parcelas trocam de lugar em um comando só: a posição é conferida no fim dele, e não linha a linha.
ALTER TABLE installments DROP CONSTRAINT installments_expense_id_position_key,
  ADD CONSTRAINT installments_expense_id_position_key UNIQUE (expense_id, position) DEFERRABLE;
`;

// Sem os pagamentos, cada parcela volta a dever o valor inteiro.
export const down = `
DROP TRIGGER payments_fit ON installments;
DROP TABLE cash_moves;
DROP FUNCTION payments_fit, cash_moves_are_final;
ALTER TABLE installments DROP CONSTRAINT installments_expense_id_position_key,
  ADD CONSTRAINT installments_expense_id_position_key UNIQUE (expense_id, position);
`;
