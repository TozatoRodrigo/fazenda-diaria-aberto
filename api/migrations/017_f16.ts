export const name = "017_f16";

export const up = `
-- "data" é o que a gestão digitou. As outras colunas servem à busca. seq dá a ordem dentro do mesmo dia.
-- buyer_key é o apelido já preparado pela API para comparar. Com "C", o idioma do banco não interfere.
CREATE TABLE quotes (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  quoted_on date NOT NULL,
  consulted_at timestamptz(3) NOT NULL,
  product text NOT NULL,
  buyer_key text COLLATE "C",
  data jsonb NOT NULL,
  CONSTRAINT quotes_buyer_only_in_offer CHECK ((data->>'kind' = 'offer') = (buyer_key IS NOT NULL))
);
CREATE INDEX quotes_recent ON quotes (quoted_on DESC, seq DESC);
-- Cada proposta é um registro à parte. Nem a própria API altera ou apaga uma linha.
REVOKE UPDATE, DELETE ON quotes FROM CURRENT_USER;
`;

export const down = "DROP TABLE quotes;";
