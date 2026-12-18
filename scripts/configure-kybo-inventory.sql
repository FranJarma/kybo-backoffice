-- One-time Kybo inventory configuration for the original catalog, after
-- 0045 and stock location consolidation. A second run cannot reset edits.
DO $kybo_inventory$
DECLARE
  shop uuid;
  owner_id text;
  cup_id uuid;
  cup_code constant text := 'VASO-DESCARTABLE-DE-500ML-CON-TAPA';
  initial_codes int;
  rec record;
BEGIN
  SELECT id INTO STRICT shop FROM branches WHERE code='PRINCIPAL' AND archived_at IS NULL FOR UPDATE NOWAIT;
  SELECT user_id INTO STRICT owner_id FROM operational_users WHERE role='admin' AND NOT disabled;
  SELECT id INTO STRICT cup_id FROM items WHERE code=cup_code AND archived_at IS NULL AND stock_tracked AND base_unit='unit';
  IF (SELECT count(*) FROM locations WHERE branch_id=shop AND archived_at IS NULL)<>2
     OR (SELECT count(DISTINCT name) FROM locations WHERE branch_id=shop AND archived_at IS NULL AND name IN ('Depósito','Estación de Trabajo'))<>2
     OR EXISTS (SELECT 1 FROM daily_inventory_counts WHERE branch_id=shop)
     OR EXISTS (SELECT 1 FROM audit_events WHERE record_id=shop AND entity='daily-inventory' AND action='configure-kybo-v1')
  THEN RAISE EXCEPTION 'Kybo inventory setup requires a clean, consolidated branch'; END IF;

  CREATE TEMP TABLE kybo_counts (
    code text PRIMARY KEY, base_unit text, frequency text, method text, mode text,
    pack numeric(18,6), normal numeric(18,6), critical numeric(18,6), absolute_limit numeric(18,6)
  ) ON COMMIT DROP;
  INSERT INTO kybo_counts VALUES
    ('7UP-500ML', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('7UP-EN-LATA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('ACEITE-DE-GIRASOL', 'ml', 'weekly', 'volume_fraction', 'both', 5000, 5, 15, NULL),
    ('AZUCAR-DE-MASCABO', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('AZUCAR-EN-SOBRES', 'unit', 'weekly', 'standard', 'station', 50, 5, 20, NULL),
    ('BASE-SOFT-AMERICANA-PREPARADA', 'g', 'daily', 'standard', 'station', NULL, 5, 12, NULL),
    ('BASE-SOFT-DULCE-DE-LECHE-PREPARADA', 'g', 'daily', 'standard', 'station', NULL, 5, 12, NULL),
    ('CAFE', 'g', 'weekly', 'standard', 'loose_station', NULL, 2, 5, NULL),
    ('CAJA-PAPAS-FRITAS', 'unit', 'weekly', 'standard', 'station', NULL, 3, 10, NULL),
    ('CHEDDAR', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('CHOCOLATE-EN-POLVO-TODDY', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('CONO-PARA-HELADO-SOFT', 'unit', 'weekly', 'standard', 'station', 25, 1, 3, NULL),
    ('CUCHARITA-DESCARTABLE-PARA-HELADO', 'unit', 'weekly', 'standard', 'station', 25, 3, 10, NULL),
    ('DESCARTABLE-PARA-SUPER-PANCHO', 'unit', 'weekly', 'standard', 'station', 25, 3, 10, NULL),
    ('EDULCORANTE-EN-SOBRES', 'unit', 'weekly', 'standard', 'station', 50, 5, 20, NULL),
    ('FECULA-DE-MANDIOCA', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTILLA-ZARZAMORA', 'g', 'daily', 'standard', 'both', 200, 3, 8, NULL),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTOS-ROJOS', 'g', 'daily', 'standard', 'both', 200, 3, 8, NULL),
    ('FRUTAS-CONGELADAS-SMOOTHIE-MANGO-DURAZNO', 'g', 'daily', 'standard', 'both', 200, 3, 8, NULL),
    ('GALLETA-BASTON', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('HARINA-000', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('HELADO-AMERICANA', 'ml', 'daily', 'weight_volume', 'station', NULL, 3, 10, NULL),
    ('HELADO-CHOCOLATE', 'ml', 'daily', 'weight_volume', 'station', NULL, 3, 10, NULL),
    ('HELADO-DULCE-DE-LECHE', 'ml', 'daily', 'weight_volume', 'station', NULL, 3, 10, NULL),
    ('HELADO-FRUTILLA', 'ml', 'daily', 'weight_volume', 'station', NULL, 3, 10, NULL),
    ('HUEVO', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('JAMON-COCIDO', 'g', 'daily', 'deli', 'station', NULL, 2, 5, 150),
    ('JUGO-DE-NARANJA', 'ml', 'daily', 'volume_fraction', 'both', 1000, 5, 15, NULL),
    ('KETCHUP', 'g', 'weekly', 'volume_fraction', 'both', 3000, 8, 20, NULL),
    ('LECHE', 'ml', 'daily', 'volume_fraction', 'groups_station', 1000, 5, 15, 2000),
    ('MANTECA', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('MATCHA-EN-POLVO', 'g', 'weekly', 'standard', 'station', 100, 2, 5, 10),
    ('MATCHA-EN-POLVO-AZUL', 'g', 'weekly', 'standard', 'station', 100, 2, 5, 10),
    ('MAYONESA', 'g', 'weekly', 'volume_fraction', 'both', 3000, 8, 20, NULL),
    ('MEDIALUNA', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('MEZCLA-SOFT-AMERICANA-EN-POLVO', 'g', 'daily', 'standard', 'station', 1000, 2, 5, NULL),
    ('MEZCLA-SOFT-DULCE-DE-LECHE-EN-POLVO', 'g', 'daily', 'standard', 'station', 1000, 2, 5, NULL),
    ('MIRINDA-500ML', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('MIRINDA-EN-LATA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('MOSTAZA', 'g', 'weekly', 'volume_fraction', 'both', 3000, 8, 20, NULL),
    ('OREO', 'g', 'daily', 'standard', 'loose_station', NULL, 3, 8, NULL),
    ('PAN-DE-MIGA-PLANCHA', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('PAN-PARA-SUPERPANCHO', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('PASO-DE-LOS-TOROS-500ML', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PASO-DE-LOS-TOROS-EN-LATA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PEPSI-500ML', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PEPSI-EN-LATA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PEPSI-MAX-500ML', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PEPSI-MAX-EN-LATA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 2, 2),
    ('PERLAS-DE-TAPIOCA-COCIDAS', 'g', 'daily', 'standard', 'loose_station', NULL, 2, 5, 120),
    ('PERLAS-DE-TAPIOCA-CRUDAS', 'g', 'daily', 'standard', 'station', NULL, 2, 5, 100),
    ('PERLAS-EXPLOSIVAS-DE-CHOCOLATE', 'g', 'daily', 'standard', 'both', 4000, 2, 5, 120),
    ('PERLAS-EXPLOSIVAS-DE-FRUTILLA', 'g', 'daily', 'standard', 'both', 4000, 2, 5, 120),
    ('PERLAS-EXPLOSIVAS-DE-MANGO', 'g', 'daily', 'standard', 'both', 4000, 2, 5, 120),
    ('PERLAS-EXPLOSIVAS-DE-MARACUYA', 'g', 'daily', 'standard', 'both', 4000, 2, 5, 120),
    ('PERLAS-EXPLOSIVAS-DE-MORA', 'g', 'daily', 'standard', 'both', 4000, 2, 5, 120),
    ('PREPARADO-DE-TE-CHAI', 'ml', 'weekly', 'standard', 'station', NULL, 5, 12, NULL),
    ('PULPA-DE-FRUTOS-ROJOS', 'g', 'weekly', 'standard', 'loose_station', NULL, 3, 8, NULL),
    ('PULPA-DE-MARACUYA', 'g', 'weekly', 'standard', 'loose_station', NULL, 3, 8, NULL),
    ('QUESO-TYBO', 'g', 'daily', 'deli', 'station', NULL, 2, 5, 150),
    ('ROCKLETS', 'g', 'weekly', 'standard', 'station', NULL, 8, 20, NULL),
    ('SAL-FINA', 'g', 'weekly', 'standard', 'station', NULL, 5, 15, NULL),
    ('SALAME', 'g', 'daily', 'deli', 'station', NULL, 2, 5, 150),
    ('SALCHICHA', 'unit', 'weekly', 'standard', 'station', NULL, 0, 5, NULL),
    ('SALSA-DE-CARAMELO', 'g', 'weekly', 'volume_fraction', 'both', 900, 8, 20, NULL),
    ('SALSA-DE-CHOCOLATE', 'g', 'weekly', 'volume_fraction', 'both', 900, 8, 20, NULL),
    ('SALSA-DE-DULCE-DE-LECHE', 'g', 'weekly', 'volume_fraction', 'both', 900, 8, 20, NULL),
    ('SALSA-DE-FRUTILLA', 'g', 'weekly', 'volume_fraction', 'both', 900, 8, 20, NULL),
    ('SALSA-DE-FRUTOS-ROJOS', 'g', 'excluded', 'standard', 'loose_station', NULL, 8, 20, NULL),
    ('SORBETE-DESCARTABLE', 'unit', 'weekly', 'standard', 'station', 50, 3, 10, NULL),
    ('SPRINKLES-PARA-HELADO', 'g', 'weekly', 'standard', 'station', NULL, 8, 20, NULL),
    ('STICKER-KYBO', 'unit', 'weekly', 'standard', 'station', 50, 3, 10, NULL),
    ('SYRUP-PISTACHO', 'ml', 'weekly', 'standard', 'station', NULL, 2, 5, NULL),
    ('TAPA-DE-WAFFLE-COMUN', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 5, NULL),
    ('TAPA-DE-WAFFLE-DE-CHIPA', 'unit', 'daily', 'standard', 'loose_station', NULL, 0, 5, NULL),
    ('TAPA-VASO-500ML', 'unit', 'weekly', 'standard', 'groups_station', 100, 1, 3, 3),
    ('TARO-EN-POLVO', 'g', 'weekly', 'standard', 'loose_station', NULL, 2, 5, NULL),
    ('TE-CHAI', 'g', 'weekly', 'standard', 'station', NULL, 2, 5, NULL),
    ('TRIANGULO-MIGA-CLASICO-PREPARADO', 'unit', 'weekly', 'standard', 'station', 8, 0, 5, NULL),
    ('TRIANGULO-MIGA-SALAME-PREPARADO', 'unit', 'weekly', 'standard', 'station', 8, 0, 5, NULL),
    ('VASO-DESCARTABLE-DE-500ML-CON-TAPA', 'unit', 'weekly', 'standard', 'groups_station', 100, 1, 3, 3),
    ('VASO-PARA-SUNDAE', 'unit', 'weekly', 'standard', 'station', 25, 1, 3, 3),
    ('VASO-POLIPAPEL-12OZ-CON-TAPA', 'unit', 'weekly', 'standard', 'station', 25, 1, 3, 3),
    ('VASO-POLIPAPEL-8OZ-CON-TAPA', 'unit', 'weekly', 'standard', 'station', 25, 1, 3, 3);
  -- No guessed opening balances, supplier prices, or recipe costs.
  CREATE TEMP TABLE kybo_new_items (
    code text PRIMARY KEY, name text, class text, base_unit text, recipe_usable boolean
  ) ON COMMIT DROP;
  INSERT INTO kybo_new_items VALUES
    ('CHEDDAR', 'Cheddar', 'food', 'unit', true),
    ('PASO-DE-LOS-TOROS-500ML', 'Paso de los Toros 500 ml', 'beverage', 'unit', false),
    ('PASO-DE-LOS-TOROS-EN-LATA', 'Paso de los Toros en lata', 'beverage', 'unit', false),
    ('ROCKLETS', 'Rocklets', 'food', 'g', true),
    ('TAPA-VASO-500ML', 'Tapa para vaso de 500 ml', 'packaging', 'unit', true);
  SELECT count(*) INTO initial_codes FROM kybo_counts c
    JOIN items i ON i.code=c.code AND i.base_unit=c.base_unit AND i.stock_tracked AND i.archived_at IS NULL
    WHERE NOT EXISTS (SELECT 1 FROM kybo_new_items n WHERE n.code=c.code);
  IF initial_codes<>79 OR EXISTS (SELECT 1 FROM kybo_new_items n JOIN items i ON i.code=n.code OR lower(i.name)=lower(n.name))
     OR (SELECT count(*) FROM daily_inventory_policies WHERE branch_id=shop) NOT IN (0,79)
  THEN RAISE EXCEPTION 'Unexpected catalog or existing inventory policies'; END IF;

  WITH created AS (
    INSERT INTO items(code,name,class,base_unit,purchasable,recipe_usable,stock_tracked)
      SELECT code,name,class,base_unit,true,recipe_usable,true FROM kybo_new_items RETURNING *
  ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
      SELECT owner_id,'items',id,'create',to_jsonb(created) FROM created;
  -- Keep the original identifier, recipe links, historical costs and quotations.
  INSERT INTO audit_events(actor_id,entity,record_id,action,before,after)
    SELECT owner_id,'items',id,'update',to_jsonb(i),jsonb_build_object('name','Vaso de 500 ml','source','kybo-inventory-v1') FROM items i WHERE id=cup_id;
  UPDATE items SET name='Vaso de 500 ml', revision=revision+1, updated_at=now() WHERE id=cup_id;

  WITH created AS (
    INSERT INTO suppliers(name)
      SELECT n FROM (VALUES ('Bounce'),('Helatuc')) v(n)
      WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE lower(name)=lower(n) AND archived_at IS NULL) RETURNING *
  ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
      SELECT owner_id,'suppliers',id,'create',to_jsonb(created) FROM created;

  CREATE TEMP TABLE kybo_packs (
    code text PRIMARY KEY, supplier text, label text, quantity numeric(18,6)
  ) ON COMMIT DROP;
  INSERT INTO kybo_packs VALUES
    ('7UP-500ML', 'Bounce', 'Bulto de 24 botellas de 500 ml', 24),
    ('7UP-EN-LATA', 'Bounce', 'Bulto de 24 latas', 24),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTILLA-ZARZAMORA', 'Distribuidora Milenium', 'Bolsa de 1 kg (5 bolsitas de 200 g)', 1000),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTOS-ROJOS', 'Distribuidora Milenium', 'Bolsa de 1 kg (5 bolsitas de 200 g)', 1000),
    ('FRUTAS-CONGELADAS-SMOOTHIE-MANGO-DURAZNO', 'Distribuidora Milenium', 'Bolsa de 1 kg (5 bolsitas de 200 g)', 1000),
    ('MATCHA-EN-POLVO', 'Pablo Paz', 'Bolsa de 100 g', 100),
    ('MATCHA-EN-POLVO-AZUL', 'Pablo Paz', 'Bolsa de 100 g', 100),
    ('MEZCLA-SOFT-AMERICANA-EN-POLVO', 'Helatuc', 'Bolsa de 1 kg', 1000),
    ('MEZCLA-SOFT-DULCE-DE-LECHE-EN-POLVO', 'Helatuc', 'Bolsa de 1 kg', 1000),
    ('MIRINDA-500ML', 'Bounce', 'Bulto de 24 botellas de 500 ml', 24),
    ('MIRINDA-EN-LATA', 'Bounce', 'Bulto de 24 latas', 24),
    ('PASO-DE-LOS-TOROS-500ML', 'Bounce', 'Bulto de 24 botellas de 500 ml', 24),
    ('PASO-DE-LOS-TOROS-EN-LATA', 'Bounce', 'Bulto de 24 latas', 24),
    ('PEPSI-500ML', 'Bounce', 'Bulto de 24 botellas de 500 ml', 24),
    ('PEPSI-EN-LATA', 'Bounce', 'Bulto de 24 latas', 24),
    ('PEPSI-MAX-500ML', 'Bounce', 'Bulto de 24 botellas de 500 ml', 24),
    ('PEPSI-MAX-EN-LATA', 'Bounce', 'Bulto de 24 latas', 24),
    ('TAPA-VASO-500ML', 'Bubble Lab', 'Caja de 1.000 tapas para vasos de 500 ml', 1000),
    ('VASO-DESCARTABLE-DE-500ML-CON-TAPA', 'Bubble Lab', 'Bulto de 1.000 vasos de 500 ml', 1000);
  IF EXISTS (
    SELECT 1 FROM kybo_packs p WHERE (SELECT count(*) FROM suppliers s WHERE s.name=p.supplier AND s.archived_at IS NULL)<>1
  ) THEN RAISE EXCEPTION 'Missing or ambiguous supplier'; END IF;
  -- An old 100-unit purchase remains available to historical documents only.
  WITH archived AS (
    UPDATE purchase_presentations pp SET archived_at=now(),updated_at=now(),revision=pp.revision+1
      FROM suppliers s WHERE pp.item_id=cup_id AND pp.supplier_id=s.id AND s.name='Bubble Lab'
        AND pp.base_quantity=100 AND pp.archived_at IS NULL
        AND pp.name='Paquete de 100 unidades de vasos de 500ml con tapa' RETURNING pp.*
  ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
      SELECT owner_id,'presentations',id,'archive',to_jsonb(archived) FROM archived;

  FOR rec IN SELECT i.id AS iid,s.id AS sid,p.* FROM kybo_packs p JOIN items i USING(code)
      JOIN suppliers s ON s.name=p.supplier AND s.archived_at IS NULL
  LOOP
    WITH linked AS (
      INSERT INTO item_suppliers(item_id,supplier_id) VALUES(rec.iid,rec.sid)
        ON CONFLICT (item_id,supplier_id) DO NOTHING RETURNING *
    ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
      SELECT owner_id,'items',item_id,'link-supplier',to_jsonb(linked) FROM linked;
    WITH created AS (
      INSERT INTO purchase_presentations(item_id,supplier_id,name,base_quantity)
        SELECT rec.iid,rec.sid,rec.label,rec.quantity WHERE NOT EXISTS (
          SELECT 1 FROM purchase_presentations WHERE item_id=rec.iid AND supplier_id=rec.sid
          AND base_quantity=rec.quantity AND archived_at IS NULL
        ) RETURNING *
    ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
        SELECT owner_id,'presentations',id,'create',to_jsonb(created) FROM created;
  END LOOP;
  WITH corrected AS (
    UPDATE purchase_presentations SET name='Bulto de 1.000 vasos de 500 ml',revision=revision+1,updated_at=now()
      WHERE item_id=cup_id AND base_quantity=1000 AND name='Bulto de 1000 vasos de 500 ml con tapa'
        AND archived_at IS NULL RETURNING *
  ) INSERT INTO audit_events(actor_id,entity,record_id,action,after)
      SELECT owner_id,'presentations',id,'update',to_jsonb(corrected) FROM corrected;

  INSERT INTO daily_inventory_policies(branch_id,item_id,frequency,method,presentation_mode,extra_pack_quantity,thresholds)
    SELECT shop,i.id,c.frequency,c.method,c.mode,c.pack,
      jsonb_build_object('normalPercent',c.normal::text,'criticalPercent',c.critical::text,'criticalQuantity',c.absolute_limit::text)
    FROM kybo_counts c JOIN items i ON i.code=c.code AND i.base_unit=c.base_unit AND i.archived_at IS NULL AND i.stock_tracked
    ON CONFLICT (branch_id,item_id) DO UPDATE SET frequency=excluded.frequency;
  IF (SELECT count(*) FROM kybo_counts c JOIN items i USING(code)
    JOIN daily_inventory_policies p ON p.item_id=i.id AND p.branch_id=shop
    WHERE p.frequency=c.frequency AND p.presentation_mode=c.mode AND p.method=c.method
      AND p.extra_pack_quantity IS NOT DISTINCT FROM c.pack AND p.tolerance=0
      AND p.thresholds=jsonb_build_object('normalPercent',c.normal::text,'criticalPercent',c.critical::text,'criticalQuantity',c.absolute_limit::text)
  )<>84 THEN RAISE EXCEPTION 'Count configuration mismatch'; END IF;

  CREATE TEMP TABLE kybo_levels (
    code text, location text, minimum numeric(18,6), target numeric(18,6),
    minutes integer, enabled boolean, PRIMARY KEY (code,location)
  ) ON COMMIT DROP;
  INSERT INTO kybo_levels VALUES
    ('AZUCAR-EN-SOBRES', 'Estación de Trabajo', 50, 100, NULL, true),
    ('CAFE', 'Estación de Trabajo', 250, 500, NULL, true),
    ('CUCHARITA-DESCARTABLE-PARA-HELADO', 'Estación de Trabajo', 25, 50, NULL, true),
    ('DESCARTABLE-PARA-SUPER-PANCHO', 'Estación de Trabajo', 25, 50, NULL, false),
    ('EDULCORANTE-EN-SOBRES', 'Estación de Trabajo', 25, 50, NULL, true),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTILLA-ZARZAMORA', 'Estación de Trabajo', 400, 1000, NULL, true),
    ('FRUTAS-CONGELADAS-SMOOTHIE-FRUTOS-ROJOS', 'Estación de Trabajo', 400, 1000, NULL, true),
    ('FRUTAS-CONGELADAS-SMOOTHIE-MANGO-DURAZNO', 'Estación de Trabajo', 400, 1000, NULL, true),
    ('JAMON-COCIDO', 'Estación de Trabajo', 250, 500, NULL, true),
    ('JUGO-DE-NARANJA', 'Estación de Trabajo', 4000, 10000, NULL, true),
    ('LECHE', 'Estación de Trabajo', 6000, 12000, NULL, true),
    ('MATCHA-EN-POLVO', 'Estación de Trabajo', 25, 100, NULL, true),
    ('MATCHA-EN-POLVO-AZUL', 'Estación de Trabajo', 25, 100, NULL, true),
    ('OREO', 'Estación de Trabajo', 100, 200, NULL, true),
    ('PAN-PARA-SUPERPANCHO', 'Estación de Trabajo', 12, 24, NULL, false),
    ('PERLAS-DE-TAPIOCA-COCIDAS', 'Estación de Trabajo', 1000, 1600, NULL, true),
    ('PERLAS-EXPLOSIVAS-DE-CHOCOLATE', 'Estación de Trabajo', 1000, 4000, NULL, true),
    ('PERLAS-EXPLOSIVAS-DE-FRUTILLA', 'Estación de Trabajo', 1000, 4000, NULL, true),
    ('PERLAS-EXPLOSIVAS-DE-MANGO', 'Estación de Trabajo', 1000, 4000, NULL, true),
    ('PERLAS-EXPLOSIVAS-DE-MARACUYA', 'Estación de Trabajo', 1000, 4000, NULL, true),
    ('PERLAS-EXPLOSIVAS-DE-MORA', 'Estación de Trabajo', 1000, 4000, NULL, true),
    ('PREPARADO-DE-TE-CHAI', 'Estación de Trabajo', 1500, 3000, NULL, true),
    ('PULPA-DE-FRUTOS-ROJOS', 'Estación de Trabajo', 100, 300, NULL, true),
    ('PULPA-DE-MARACUYA', 'Estación de Trabajo', 100, 300, NULL, true),
    ('QUESO-TYBO', 'Estación de Trabajo', 500, 1000, NULL, true),
    ('SALAME', 'Estación de Trabajo', 250, 500, NULL, true),
    ('SALCHICHA', 'Estación de Trabajo', 12, 24, NULL, false),
    ('SALSA-DE-CARAMELO', 'Estación de Trabajo', 100, 300, NULL, true),
    ('SALSA-DE-CHOCOLATE', 'Estación de Trabajo', 100, 300, NULL, true),
    ('SALSA-DE-DULCE-DE-LECHE', 'Estación de Trabajo', 100, 300, NULL, true),
    ('SALSA-DE-FRUTILLA', 'Estación de Trabajo', 100, 300, NULL, true),
    ('SALSA-DE-FRUTOS-ROJOS', 'Estación de Trabajo', 100, 300, NULL, false),
    ('SORBETE-DESCARTABLE', 'Estación de Trabajo', 100, 200, NULL, true),
    ('STICKER-KYBO', 'Estación de Trabajo', 100, 200, NULL, true),
    ('TAPA-DE-WAFFLE-COMUN', 'Estación de Trabajo', 6, 12, NULL, true),
    ('TAPA-DE-WAFFLE-DE-CHIPA', 'Estación de Trabajo', 12, 36, NULL, true),
    ('TAPA-VASO-500ML', 'Estación de Trabajo', 100, 300, NULL, true),
    ('TARO-EN-POLVO', 'Estación de Trabajo', 100, 300, NULL, true),
    ('TRIANGULO-MIGA-CLASICO-PREPARADO', 'Estación de Trabajo', 8, 24, NULL, true),
    ('TRIANGULO-MIGA-SALAME-PREPARADO', 'Estación de Trabajo', 8, 16, NULL, true),
    ('VASO-DESCARTABLE-DE-500ML-CON-TAPA', 'Estación de Trabajo', 100, 300, NULL, true),
    ('VASO-PARA-SUNDAE', 'Estación de Trabajo', 25, 50, NULL, true),
    ('VASO-POLIPAPEL-12OZ-CON-TAPA', 'Estación de Trabajo', 10, 25, NULL, true),
    ('VASO-POLIPAPEL-8OZ-CON-TAPA', 'Estación de Trabajo', 25, 50, NULL, true);
  FOR rec IN SELECT i.id AS iid, l.id AS lid, t.* FROM kybo_levels t JOIN items i USING(code)
    JOIN locations l ON l.name=t.location AND l.branch_id=shop AND l.archived_at IS NULL
  LOOP
    WITH prior AS MATERIALIZED (
      SELECT * FROM replenishment_policies WHERE branch_id=shop AND item_id=rec.iid AND location_id=rec.lid
    ), changed AS (
      INSERT INTO replenishment_policies(branch_id,item_id,location_id,minimum_quantity,target_quantity,preparation_minutes,enabled,updated_by)
        VALUES(shop,rec.iid,rec.lid,rec.minimum,rec.target,rec.minutes,rec.enabled,owner_id)
        ON CONFLICT(branch_id,location_id,item_id) DO UPDATE SET
          minimum_quantity=excluded.minimum_quantity,target_quantity=excluded.target_quantity,
          preparation_minutes=excluded.preparation_minutes,enabled=excluded.enabled,updated_by=owner_id,
          updated_at=now(),revision=replenishment_policies.revision+1
        WHERE (replenishment_policies.minimum_quantity,replenishment_policies.target_quantity,replenishment_policies.preparation_minutes,replenishment_policies.enabled)
          IS DISTINCT FROM (rec.minimum,rec.target,rec.minutes,rec.enabled)
        RETURNING *
    ) INSERT INTO audit_events(actor_id,entity,record_id,action,before,after)
      SELECT owner_id,'replenishment-policies',changed.id,CASE WHEN prior.id IS NULL THEN 'create' ELSE 'update' END,to_jsonb(prior),to_jsonb(changed)
      FROM changed LEFT JOIN prior ON prior.id=changed.id;
  END LOOP;

  IF (SELECT count(*) FROM kybo_levels t JOIN items i USING(code) JOIN locations l ON l.name=t.location AND l.branch_id=shop AND l.archived_at IS NULL
      JOIN replenishment_policies p ON p.branch_id=shop AND p.location_id=l.id AND p.item_id=i.id
      WHERE (p.minimum_quantity,p.target_quantity,p.preparation_minutes,p.enabled) IS NOT DISTINCT FROM (t.minimum,t.target,t.minutes,t.enabled))<>44
    OR (SELECT count(*) FROM kybo_packs x JOIN items i USING(code) JOIN suppliers s ON s.name=x.supplier AND s.archived_at IS NULL
      JOIN purchase_presentations p ON p.item_id=i.id AND p.supplier_id=s.id AND p.name=x.label AND p.base_quantity=x.quantity AND p.archived_at IS NULL)<>19
    OR EXISTS (SELECT 1 FROM purchase_presentations WHERE item_id=cup_id AND base_quantity=100 AND archived_at IS NULL)
  THEN RAISE EXCEPTION 'Pack or level mismatch'; END IF;
  INSERT INTO audit_events(actor_id,entity,record_id,action,after)
    VALUES (owner_id,'daily-inventory',shop,'configure-kybo-v1',jsonb_build_object('source','kybo-inventory-v1','daily',36,'weekly',47,'excluded',1));
END $kybo_inventory$;
