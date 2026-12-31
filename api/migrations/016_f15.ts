export const name = "016_f15";

export const up = `
-- Uma linha por município. Ela nasce na primeira tentativa, e a cópia chega inteira ou não chega.
CREATE TABLE forecast_cache (
  area text PRIMARY KEY CHECK (area = 'Ecoporanga-ES'),
  attempted_at timestamptz(3) NOT NULL,
  next_attempt_at timestamptz(3) NOT NULL,
  intervals jsonb,
  issued_at timestamptz(3),
  checked_at timestamptz(3),
  expires_at timestamptz(3),
  modified_at timestamptz(3),
  CHECK (num_nulls(intervals, issued_at, checked_at, expires_at) IN (0, 4))
);
`;

export const down = "DROP TABLE forecast_cache;";
