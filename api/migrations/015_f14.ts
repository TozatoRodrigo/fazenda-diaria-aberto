export const name = "015_f14";

// A linha do dia nasce no primeiro fato ou na primeira decisão e serve de trava para os dois. O dia em
// branco não tem linha. A conferência é uma linha por atividade: a que falta é "sem informação".
export const up = `
CREATE TABLE days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL UNIQUE,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'reopened')),
  expenses_checked boolean NOT NULL DEFAULT false,
  closed_at timestamptz(3),
  CONSTRAINT days_closed_has_time CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT days_closed_has_expenses CHECK (status <> 'closed' OR expenses_checked)
);
CREATE TABLE activity_checks (
  day date NOT NULL REFERENCES days (day),
  activity text NOT NULL CHECK (activity IN ('coffee', 'beef', 'milk')),
  outcome text NOT NULL CHECK (outcome IN ('movement', 'no_activity')),
  PRIMARY KEY (day, activity)
);
CREATE INDEX entries_arrival ON entries (received_at DESC);
`;

// Os apontamentos e as decisões sobre eles ficam. Some só o que a gestão conferiu e fechou por dia.
export const down = `
DROP INDEX entries_arrival;
DROP TABLE activity_checks, days;
`;
