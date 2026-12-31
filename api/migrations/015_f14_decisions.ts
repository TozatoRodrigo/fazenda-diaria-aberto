// À parte da 015, que já rodou nos bancos de quem testa.
export const name = "015_f14_decisions";

// O que a gestão decidiu no dia e o que o reabriu, com quem e quando. "days" e "activity_checks" só
// dizem como o dia está agora. Na reabertura, "undone" são as partes que voltam a pedir conferência.
export const up = `
CREATE TABLE day_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day date NOT NULL REFERENCES days (day),
  action text NOT NULL CHECK (action IN ('check_activity', 'check_expenses', 'close', 'reopen')),
  activity text CHECK (activity IN ('coffee', 'beef', 'milk')),
  outcome text CHECK (outcome IN ('movement', 'no_activity')),
  undone text[] CHECK (undone <@ ARRAY['coffee', 'beef', 'milk', 'expenses']),
  actor_id uuid NOT NULL REFERENCES users (id),
  decided_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT day_decisions_check_has_outcome CHECK (
    (action = 'check_activity') = (activity IS NOT NULL)
    AND (action = 'check_activity') = (outcome IS NOT NULL)),
  CONSTRAINT day_decisions_reopen_has_undone CHECK ((action = 'reopen') = (undone IS NOT NULL))
);
CREATE INDEX day_decisions_day ON day_decisions (day, id);
-- O histórico só cresce. Nem a própria API altera ou apaga uma linha.
REVOKE UPDATE, DELETE ON day_decisions FROM CURRENT_USER;
`;

export const down = "DROP TABLE day_decisions;";
