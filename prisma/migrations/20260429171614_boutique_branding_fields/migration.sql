-- boutique_branding_fields: add 8 nullable branding columns to boutiques
-- Reference: PRODUCT_SPECIFICATION_V1.md §boutique branding (Stage 5D)

ALTER TABLE boutiques ADD COLUMN category VARCHAR(30);
ALTER TABLE boutiques ADD COLUMN city VARCHAR(50);
ALTER TABLE boutiques ADD COLUMN logo_url VARCHAR(255);
ALTER TABLE boutiques ADD COLUMN logo_cloudinary_public_id VARCHAR(255);
ALTER TABLE boutiques ADD COLUMN brand_color VARCHAR(7);
ALTER TABLE boutiques ADD COLUMN address VARCHAR(255);
ALTER TABLE boutiques ADD COLUMN email VARCHAR(255);
ALTER TABLE boutiques ADD COLUMN mf VARCHAR(20);

ALTER TABLE boutiques ADD CONSTRAINT boutiques_brand_color_check
  CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE boutiques ADD CONSTRAINT boutiques_category_check
  CHECK (category IS NULL OR category IN (
    'Vêtements','Accessoires','Beauté','Alimentation',
    'Électronique','Maison','Services','Autre'
  ));
