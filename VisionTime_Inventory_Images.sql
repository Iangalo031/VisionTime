ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS image_url text;
CREATE INDEX IF NOT EXISTS inventory_items_company_image_idx ON inventory_items (company_id) WHERE image_url IS NOT NULL;
