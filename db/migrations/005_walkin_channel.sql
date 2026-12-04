-- =====================================================================
-- Migration 005: Bổ sung kênh đặt bàn trực tiếp tại quán ('walkin')
-- =====================================================================
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'reservations'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%channel%'
  LOOP
    EXECUTE format('ALTER TABLE reservations DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE reservations
    ADD CONSTRAINT reservations_channel_check
    CHECK (channel IN ('website', 'hotline', 'fanpage', 'walkin'));

  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'channel_logs'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%channel%'
  LOOP
    EXECUTE format('ALTER TABLE channel_logs DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE channel_logs
    ADD CONSTRAINT channel_logs_channel_check
    CHECK (channel IN ('website', 'hotline', 'fanpage', 'walkin'));
END $$;
