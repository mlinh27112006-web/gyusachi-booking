-- =====================================================================
-- Migration 007: Hỗ trợ nhận đoàn đông ghép nhiều bàn (ví dụ 18 khách: VIP1 + VIP2 + B9 hoặc B5 + B4 + B3)
-- =====================================================================
BEGIN;

ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_party_size_check;
ALTER TABLE reservations ADD CONSTRAINT reservations_party_size_check CHECK (party_size BETWEEN 1 AND 92);

ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_no_overlap;

CREATE TABLE IF NOT EXISTS reservation_tables (
    id             serial PRIMARY KEY,
    reservation_id integer NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    table_id       integer NOT NULL REFERENCES dining_tables(id),
    seats          smallint NOT NULL CHECK (seats BETWEEN 1 AND 8),
    start_time     timestamptz NOT NULL,
    end_time       timestamptz NOT NULL,
    is_blocking    boolean NOT NULL DEFAULT true,
    UNIQUE (reservation_id, table_id),
    CONSTRAINT reservation_tables_no_overlap
        EXCLUDE USING gist (
            table_id WITH =,
            tstzrange(start_time, end_time, '[)') WITH &&
        ) WHERE (is_blocking)
);

CREATE INDEX IF NOT EXISTS idx_reservation_tables_res ON reservation_tables (reservation_id);

INSERT INTO reservation_tables (reservation_id, table_id, seats, start_time, end_time, is_blocking)
SELECT r.id, r.table_id, LEAST(r.party_size, 8)::smallint, r.start_time, r.end_time,
       (r.status = 'confirmed' OR r.released_at IS NOT NULL)
  FROM reservations r
 WHERE NOT EXISTS (SELECT 1 FROM reservation_tables rt WHERE rt.reservation_id = r.id);

CREATE OR REPLACE FUNCTION trg_reservation_check_table() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_capacity integer;
    v_active   boolean;
    v_rt_count integer;
BEGIN
    SELECT capacity, is_active INTO v_capacity, v_active
    FROM dining_tables WHERE id = NEW.table_id;

    IF NOT v_active AND (TG_OP = 'INSERT' OR NEW.table_id <> OLD.table_id) THEN
        RAISE EXCEPTION 'Bàn này đang ngừng sử dụng' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        SELECT count(*)::int INTO v_rt_count FROM reservation_tables WHERE reservation_id = NEW.id;
        IF v_rt_count <= 1 AND NEW.party_size > v_capacity THEN
            RAISE EXCEPTION 'Bàn chỉ có % chỗ, không đủ cho % khách', v_capacity, NEW.party_size
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION trg_reservation_sync_tables() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE reservation_tables
       SET start_time = NEW.start_time,
           end_time = NEW.end_time,
           is_blocking = (NEW.status = 'confirmed' OR NEW.released_at IS NOT NULL)
     WHERE reservation_id = NEW.id;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS reservation_sync_tables ON reservations;
CREATE TRIGGER reservation_sync_tables
    AFTER UPDATE OF status, released_at, start_time, end_time ON reservations
    FOR EACH ROW EXECUTE FUNCTION trg_reservation_sync_tables();

CREATE OR REPLACE FUNCTION available_tables(
    p_start timestamptz,
    p_end   timestamptz,
    p_party smallint,
    p_lock_token uuid DEFAULT NULL
) RETURNS TABLE (id integer, code varchar, floor smallint, capacity smallint,
                 is_vip boolean, map_x numeric, map_y numeric)
LANGUAGE sql STABLE AS $$
    WITH free AS (
        SELECT t.*
        FROM dining_tables t
        WHERE t.is_active
          AND t.capacity >= p_party
          AND NOT EXISTS (
              SELECT 1 FROM reservation_tables rt
              WHERE rt.table_id = t.id AND rt.is_blocking
                AND tstzrange(rt.start_time, rt.end_time, '[)') && tstzrange(p_start, p_end, '[)'))
          AND NOT EXISTS (
              SELECT 1 FROM table_locks l
              WHERE l.table_id = t.id AND l.expires_at > now()
                AND l.during && tstzrange(p_start, p_end, '[)')
                AND l.lock_token IS DISTINCT FROM p_lock_token)
    )
    SELECT f.id, f.code, f.floor, f.capacity, f.is_vip, f.map_x, f.map_y
    FROM free f
    WHERE f.capacity = (SELECT min(capacity) FROM free)
    ORDER BY f.floor, f.code;
$$;

UPDATE settings SET value = '92' WHERE key = 'max_online_party_size' AND value::int < 92;

COMMIT;
