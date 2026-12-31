export const name = "021_f20";

const reasons = `'wrong_unit', 'wrong_quantity', 'wrong_date', 'wrong_destination', 'wrong_value',
    'wrong_text', 'missing_data', 'duplicate', 'mismatch', 'privacy', 'other'`;

// "quantity" é o que a venda reservou, e 0 no leite que já saiu do tanque. Entregas e acertos terão
// tabela própria. O texto da oferta fica só em "quotes", que não muda nem se apaga. Não há chave
// estrangeira até lá porque ela pede poder alterar aquela tabela.
export const up = `
CREATE TABLE sales (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  actor_id uuid NOT NULL REFERENCES users,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  day date NOT NULL,
  lot_id uuid NOT NULL REFERENCES lots,
  collection_id uuid REFERENCES collections,
  offer_id uuid NOT NULL,
  subject jsonb NOT NULL,
  original jsonb NOT NULL,
  quantity numeric(15, 3) NOT NULL CHECK (quantity >= 0),
  ended_kind text CHECK (ended_kind IN ('cancellation', 'closure')),
  ended_quantity numeric(15, 3) CHECK (ended_quantity BETWEEN 0 AND quantity),
  ended_reason text CHECK (ended_reason IN (${reasons}, 'buyer_withdrew')),
  ended_by uuid REFERENCES users,
  ended_at timestamptz(3),
  CONSTRAINT sales_accepted_reserves_nothing CHECK ((collection_id IS NULL) = (quantity > 0)),
  CONSTRAINT sales_whole_end CHECK
    (num_nonnulls(ended_kind, ended_quantity, ended_reason, ended_by, ended_at) IN (0, 5)),
  CONSTRAINT sales_cancelled_whole CHECK (ended_kind <> 'cancellation' OR ended_quantity = quantity),
  CONSTRAINT sales_closed_had_rest CHECK (ended_kind <> 'closure' OR ended_quantity > 0)
);
CREATE UNIQUE INDEX sales_one_per_collection ON sales (collection_id) WHERE ended_at IS NULL;
CREATE INDEX sales_recent ON sales (day DESC, seq DESC);
CREATE INDEX sales_by_lot ON sales (lot_id, day DESC, seq DESC);
-- O que foi combinado não muda. Só o fim da venda se escreve depois.
REVOKE UPDATE, DELETE ON sales FROM CURRENT_USER;
GRANT UPDATE (version, ended_kind, ended_quantity, ended_reason, ended_by, ended_at)
  ON sales TO CURRENT_USER;

ALTER TABLE stock_moves
  DROP CONSTRAINT stock_moves_reason_check,
  ADD CONSTRAINT stock_moves_reason_check CHECK (reason IN (${reasons})
    OR (reason = 'buyer_withdrew' AND kind = 'release'));
`;

// Sem as vendas, nada mais está reservado, e as linhas delas saem do histórico.
export const down = `
UPDATE lots SET reserved = 0, version = version + 1 WHERE reserved > 0;
GRANT DELETE ON stock_moves TO CURRENT_USER;
DELETE FROM stock_moves WHERE kind IN ('reservation', 'release');
REVOKE DELETE ON stock_moves FROM CURRENT_USER;
ALTER TABLE stock_moves
  DROP CONSTRAINT stock_moves_reason_check,
  ADD CONSTRAINT stock_moves_reason_check CHECK (reason IN (${reasons}));
DROP TABLE sales;
`;
