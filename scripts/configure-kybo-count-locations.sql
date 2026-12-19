-- Apply once after 0049 to the existing Kybo catalog. No stock movements.
DO $kybo_station$
DECLARE
  shop uuid;
  prepared text[] := ARRAY[
    'BASE-SOFT-AMERICANA-PREPARADA',
    'PERLAS-DE-TAPIOCA-COCIDAS',
    'TRIANGULO-MIGA-CLASICO-PREPARADO',
    'PREPARADO-DE-TE-CHAI'
  ];
  changed int;
BEGIN
  SELECT id INTO STRICT shop FROM branches
    WHERE code='PRINCIPAL' AND archived_at IS NULL FOR UPDATE NOWAIT;
  IF (SELECT count(*) FROM locations WHERE branch_id=shop AND archived_at IS NULL
      AND name IN ('Depósito','Estación de Trabajo')) <> 2
    OR EXISTS (SELECT FROM daily_inventory_counts WHERE branch_id=shop)
  THEN RAISE EXCEPTION 'Review locations and existing counts before changing the configuration'; END IF;

  UPDATE daily_inventory_policies p SET station_only=true
    FROM items i WHERE p.branch_id=shop AND p.item_id=i.id AND i.code=ANY(prepared)
    AND NOT p.station_only AND NOT i.purchasable AND i.archived_at IS NULL
    AND NOT EXISTS (SELECT FROM location_stock_balances b JOIN locations l ON b.location_id=l.id
      WHERE b.branch_id=shop AND b.item_id=i.id AND l.name='Depósito' AND (b.quantity<>0 OR b.reserved<>0));
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>cardinality(prepared) THEN RAISE EXCEPTION 'Review prepared items and depot balances'; END IF;

  UPDATE daily_inventory_policies p SET frequency='excluded'
    FROM items i WHERE p.branch_id=shop AND p.item_id=i.id AND i.code='GALLETA-BASTON'
    AND i.archived_at IS NULL AND p.frequency='weekly';
  IF NOT FOUND THEN RAISE EXCEPTION 'Review wafer policy'; END IF;

  UPDATE daily_inventory_policies p SET extra_pack_quantity=30, presentation_mode='both'
    FROM items i WHERE p.branch_id=shop AND p.item_id=i.id AND i.code='HUEVO'
    AND i.archived_at IS NULL AND i.base_unit='unit' AND p.extra_pack_quantity IS NULL
    AND p.presentation_mode='station' AND p.method='standard';
  IF NOT FOUND THEN RAISE EXCEPTION 'Review egg packaging'; END IF;
END $kybo_station$;
