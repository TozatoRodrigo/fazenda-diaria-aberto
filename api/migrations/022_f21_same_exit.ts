export const name = "022_f21_same_exit";

// A entrega lançada sem apontamento se liga uma vez à saída que a gestão disse ser a mesma. O resto da
// linha continua sem mudar. "delivery_id" fica só na versão do apontamento que fez a ligação.
export const up = `
ALTER TABLE deliveries ADD COLUMN distinct_confirmed boolean NOT NULL DEFAULT false;
CREATE INDEX deliveries_unlinked ON deliveries (day) WHERE entry_id IS NULL;
GRANT UPDATE (entry_id) ON deliveries TO CURRENT_USER;
CREATE FUNCTION deliveries_link_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'deliveries_link_once' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER deliveries_link_once BEFORE UPDATE ON deliveries FOR EACH ROW
  WHEN (OLD.entry_id IS NOT NULL OR NEW.entry_id IS NULL) EXECUTE FUNCTION deliveries_link_once();
ALTER TABLE entry_revisions ADD COLUMN delivery_id uuid UNIQUE REFERENCES deliveries;
`;

// A ligação fica em "deliveries", onde a versão anterior já a entende. Some quem confirmou e quando ligou.
export const down = `
ALTER TABLE entry_revisions DROP COLUMN delivery_id;
DROP TRIGGER deliveries_link_once ON deliveries;
DROP FUNCTION deliveries_link_once;
REVOKE UPDATE (entry_id) ON deliveries FROM CURRENT_USER;
DROP INDEX deliveries_unlinked;
ALTER TABLE deliveries DROP COLUMN distinct_confirmed;
`;
