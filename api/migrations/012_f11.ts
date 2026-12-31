export const name = "012_f11";

// O plano da gestão fica fora de "entries" e de "entry_revisions", que a equipe lê. O dia e o texto que
// a pessoa escreveu continuam só no apontamento. "expenses" é o plano que vale: existe enquanto o gasto
// está conferido. "expense_revisions" guarda cada plano, na versão do apontamento que o recebeu.
export const up = `
-- Nulo é o valor que a pessoa não sabe.
ALTER TABLE entries ADD CONSTRAINT entries_amount_ceiling
  CHECK ((operation->>'amountCents')::numeric BETWEEN 1 AND 10000000000);

CREATE TABLE expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  entry_id uuid NOT NULL UNIQUE REFERENCES entries,
  amount_cents bigint NOT NULL
    CONSTRAINT expenses_amount_ceiling CHECK (amount_cents BETWEEN 1 AND 10000000000),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 80),
  treatment text NOT NULL CHECK (treatment IN ('cost', 'purchase', 'investment')),
  criterion text CHECK (char_length(criterion) BETWEEN 1 AND 80),
  CONSTRAINT expenses_cost_has_criterion CHECK ((treatment = 'cost') = (criterion IS NOT NULL))
);
CREATE TABLE allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES expenses,
  activity text NOT NULL CHECK (activity IN ('coffee', 'beef', 'milk', 'general')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  UNIQUE (expense_id, activity)
);
CREATE TABLE installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  expense_id uuid NOT NULL REFERENCES expenses,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 120),
  due_on date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  UNIQUE (expense_id, position)
);
CREATE TABLE expense_revisions (
  entry_id uuid NOT NULL REFERENCES entries,
  version integer NOT NULL CHECK (version >= 1),
  plan jsonb NOT NULL,
  PRIMARY KEY (entry_id, version)
);
-- O histórico só cresce, como o do apontamento.
REVOKE UPDATE, DELETE ON expense_revisions FROM CURRENT_USER;

-- Parcelas somam o gasto, e a divisão soma o custo. Conferido no fim da transação, com tudo gravado.
CREATE FUNCTION expense_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
BEGIN
  IF EXISTS (
    SELECT FROM expenses x WHERE x.id = coalesce(line->>'expense_id', line->>'id')::uuid AND (
      x.amount_cents <> (SELECT coalesce(sum(amount_cents), 0) FROM installments WHERE expense_id = x.id)
      OR CASE x.treatment WHEN 'cost' THEN x.amount_cents ELSE 0 END
        <> (SELECT coalesce(sum(amount_cents), 0) FROM allocations WHERE expense_id = x.id))
  ) THEN
    RAISE EXCEPTION 'expense_adds_up' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER expense_adds_up AFTER INSERT OR UPDATE OR DELETE ON expenses
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION expense_adds_up();
CREATE CONSTRAINT TRIGGER expense_adds_up AFTER INSERT OR UPDATE OR DELETE ON allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION expense_adds_up();
CREATE CONSTRAINT TRIGGER expense_adds_up AFTER INSERT OR UPDATE OR DELETE ON installments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION expense_adds_up();
`;

// Sem o plano, o gasto conferido volta a esperar conferência, para poder receber outro.
export const down = `
DROP TABLE expense_revisions, installments, allocations, expenses;
DROP FUNCTION expense_adds_up;
ALTER TABLE entries DROP CONSTRAINT entries_amount_ceiling;
UPDATE entries SET state = 'pending', reason = NULL WHERE kind = 'expense' AND state = 'reviewed';
`;
