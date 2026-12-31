export const name = "009_f08";

// O outro lote do beneficiamento ou da transferência, e a versão em que a gestão confirmou que dois
// registros parecidos são distintos. As linhas antigas não mudam: o histórico só cresce.
export const up = `
ALTER TABLE stock_moves ADD other_lot_id uuid REFERENCES lots CHECK (other_lot_id <> lot_id);
ALTER TABLE entry_revisions ADD distinct_confirmed boolean NOT NULL DEFAULT false;
`;

export const down = `
ALTER TABLE entry_revisions DROP COLUMN distinct_confirmed;
ALTER TABLE stock_moves DROP COLUMN other_lot_id;
`;
