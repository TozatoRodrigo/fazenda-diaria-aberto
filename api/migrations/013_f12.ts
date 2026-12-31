export const name = "013_f12";

// O uso da compra fica fora do que a equipe lê, como o plano. O gasto e as parcelas não mudam com ele.
export const up = `
CREATE TABLE consumptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES expenses,
  actor_id uuid NOT NULL REFERENCES users,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  day date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000000),
  criterion text NOT NULL CHECK (char_length(criterion) BETWEEN 1 AND 80)
);
CREATE INDEX consumptions_by_expense ON consumptions (expense_id);
CREATE TABLE consumption_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consumption_id uuid NOT NULL REFERENCES consumptions,
  activity text NOT NULL CHECK (activity IN ('coffee', 'beef', 'milk', 'general')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  UNIQUE (consumption_id, activity)
);
-- Não há como desfazer um uso. Ao gravar a parte, o banco trava o uso dela, e para isso precisa poder
-- mudar uma coluna: fica só o id, e a própria parte impede que ele troque.
REVOKE UPDATE, DELETE ON consumptions, consumption_parts FROM CURRENT_USER;
GRANT UPDATE (id) ON consumptions TO CURRENT_USER;

-- As partes somam o uso, e os usos cabem na compra. Conferido no fim da transação, com tudo gravado.
CREATE FUNCTION consumption_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(NEW);
  expense uuid := CASE TG_TABLE_NAME
    WHEN 'expenses' THEN line->>'id'
    WHEN 'consumptions' THEN line->>'expense_id'
    ELSE (SELECT expense_id::text FROM consumptions WHERE id = (line->>'consumption_id')::uuid)
  END;
BEGIN
  IF EXISTS (
    SELECT FROM consumptions c WHERE c.expense_id = expense AND c.amount_cents
      <> (SELECT coalesce(sum(amount_cents), 0) FROM consumption_parts WHERE consumption_id = c.id)
  ) OR EXISTS (
    SELECT FROM expenses x WHERE x.id = expense
      AND CASE x.treatment WHEN 'purchase' THEN x.amount_cents ELSE 0 END
        < (SELECT coalesce(sum(amount_cents), 0) FROM consumptions WHERE expense_id = x.id)
  ) THEN
    RAISE EXCEPTION 'consumption_adds_up' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER consumption_adds_up AFTER INSERT ON consumptions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consumption_adds_up();
CREATE CONSTRAINT TRIGGER consumption_adds_up AFTER INSERT ON consumption_parts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consumption_adds_up();
CREATE CONSTRAINT TRIGGER consumption_adds_up AFTER UPDATE ON expenses
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION consumption_adds_up();
`;

// Sem os usos, a compra volta a ter o valor inteiro para usar.
export const down = `
DROP TRIGGER consumption_adds_up ON expenses;
DROP TABLE consumption_parts, consumptions;
DROP FUNCTION consumption_adds_up;
`;
