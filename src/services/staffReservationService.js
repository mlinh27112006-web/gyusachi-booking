const db = require('../db');
const { AppError } = require('../errors');
const { getSettings, getOpeningHours } = require('../settings');
const rules = require('./bookingRules');
const tableService = require('./tableService');

const LOCAL = "'Asia/Ho_Chi_Minh'";
const STATUSES = ['confirmed', 'completed', 'no_show', 'cancelled'];
const CHANNELS = ['website', 'hotline', 'fanpage', 'walkin'];

const SELECT_SQL = `
  SELECT r.id, r.booking_code, r.status, r.channel, r.party_size, r.note, r.table_id,
         r.start_time, r.end_time, r.arrived_at, r.released_at,
         c.full_name AS customer_name, c.phone AS customer_phone, c.no_show_count,
         t.code AS table_code, t.floor,
         s.full_name AS created_by_name,
         to_char(r.start_time AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS start_local,
         to_char(r.end_time AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS end_local,
         to_char(r.arrived_at AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS arrived_local,
         to_char(r.released_at AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS released_local,
         COALESCE(
           (SELECT json_agg(
                     json_build_object(
                       'id', dt.id,
                       'code', dt.code,
                       'floor', dt.floor,
                       'capacity', dt.capacity,
                       'seats', rt.seats
                     )
                     ORDER BY rt.seats DESC, dt.floor ASC, dt.code ASC
                   )
              FROM reservation_tables rt
              JOIN dining_tables dt ON dt.id = rt.table_id
             WHERE rt.reservation_id = r.id),
           '[]'::json
         ) AS tables_json
    FROM reservations r
    JOIN customers c ON c.id = r.customer_id
    JOIN dining_tables t ON t.id = r.table_id
    LEFT JOIN staff s ON s.id = r.created_by`;

function allowedActions(row, nowMs, settings) {
  const confirmed = row.status === 'confirmed';
  const arrived = row.arrived_at != null;
  const start = new Date(row.start_time).getTime();
  const end = new Date(row.end_time).getTime();
  return {
    arrive: confirmed && !arrived && nowMs >= start - settings.arrive_early_minutes * 60000 && nowMs < end,
    release: confirmed && arrived,
    no_show: confirmed && !arrived && nowMs >= start,
    cancel: confirmed && !arrived,
    edit: confirmed && !arrived && nowMs < end,
  };
}

function formatFloors(floors) {
  const uniq = [...new Set(floors.map((f) => Number(f)))].sort((a, b) => a - b);
  if (uniq.length <= 1) return uniq[0] || 1;
  return uniq.join(' & ');
}

function toDto(row, nowMs, settings) {
  const rawTables = Array.isArray(row.tables_json) ? row.tables_json : [];
  const tables = rawTables.length > 0
    ? rawTables
    : [{ id: row.table_id, code: row.table_code, floor: row.floor, capacity: null, seats: row.party_size }];

  return {
    id: row.id,
    bookingCode: row.booking_code,
    status: row.status,
    channel: row.channel,
    customerName: row.customer_name,
    customerPhone: /^0999\d{6}$/.test(row.customer_phone) ? 'Không có SĐT' : row.customer_phone,
    noShowCount: row.no_show_count,
    tableId: row.table_id,
    tableCode: tables.map((t) => t.code).join(', '),
    floor: formatFloors(tables.map((t) => t.floor)),
    tables,
    isGroup: tables.length > 1,
    partySize: row.party_size,
    note: row.note,
    start: row.start_local,
    end: row.end_local,
    arrivedAt: row.arrived_local,
    releasedAt: row.released_local,
    createdBy: row.created_by_name,
    actions: allowedActions(row, nowMs, settings),
  };
}

const MESSAGES = {
  arrive: 'Chưa thể bấm "khách đã đến": đặt bàn đã xử lý, đã bấm rồi, hoặc còn quá sớm so với giờ hẹn',
  release: 'Chỉ bấm "khách đã về" được khi đã bấm "khách đã đến"',
  no_show: 'Chỉ đánh dấu "không đến" khi khách chưa đến và đã qua giờ hẹn',
  cancel: 'Không thể hủy: đặt bàn đã xử lý hoặc khách đã đến (hãy bấm "khách đã về")',
};

async function list({ date, status, channel, q }) {
  const settings = await getSettings();
  const params = [date];
  let where = `r.start_time >= ($1::date::timestamp AT TIME ZONE ${LOCAL})
               AND r.start_time < (($1::date + 1)::timestamp AT TIME ZONE ${LOCAL})`;
  if (status) { params.push(status); where += ` AND r.status = $${params.length}`; }
  if (channel) { params.push(channel); where += ` AND r.channel = $${params.length}`; }
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    where += ` AND (c.full_name ILIKE $${params.length} OR c.phone LIKE $${params.length} OR r.booking_code ILIKE $${params.length})`;
  }
  const { rows } = await db.query(`${SELECT_SQL} WHERE ${where} ORDER BY r.start_time, t.code`, params);
  const now = Date.now();
  return rows.map((r) => toDto(r, now, settings));
}

async function transition(id, action, user, opts = {}) {
  const settings = await getSettings();
  const reason = String((opts && opts.reason) || '').trim();
  if (reason.length > 300) {
    throw new AppError(400, 'Lý do hủy tối đa 300 ký tự', 'INVALID_REASON');
  }

  return db.withTransaction(async (client) => {
    const found = await client.query(`${SELECT_SQL} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
    if (found.rowCount === 0) throw new AppError(404, 'Không tìm thấy đặt bàn', 'NOT_FOUND');
    const row = found.rows[0];

    const nowMs = new Date((await client.query('SELECT now() AS n')).rows[0].n).getTime();
    if (!allowedActions(row, nowMs, settings)[action]) throw new AppError(409, MESSAGES[action], 'NOT_ALLOWED');

    if (action === 'arrive') {
      await client.query('UPDATE reservations SET arrived_at = now() WHERE id = $1', [id]);
    } else if (action === 'release') {
      await client.query(
        `UPDATE reservations
            SET status = 'completed', released_at = now(),
                end_time = GREATEST(start_time + interval '1 minute',
                                    LEAST(end_time, now() + make_interval(mins => $2::int)))
          WHERE id = $1`,
        [id, settings.cleanup_minutes]
      );
    } else {
      const cancelNote = action === 'cancel' && reason
        ? [row.note, `[Lý do hủy - ${user.fullName}]: ${reason}`].filter(Boolean).join(' | ')
        : row.note;
      await client.query(
        'UPDATE reservations SET status = $2, note = $3 WHERE id = $1',
        [id, action === 'cancel' ? 'cancelled' : 'no_show', cancelNote]
      );
    }

    const dtoBefore = toDto(row, nowMs, settings);
    const auditDetail = { bookingCode: row.booking_code, table: dtoBefore.tableCode, from: row.status };
    if (action === 'cancel' && reason) auditDetail.reason = reason;

    await client.query(
      `INSERT INTO audit_logs (staff_id, actor_label, action, entity_type, entity_id, detail)
       VALUES ($1, 'staff', $2, 'reservation', $3, $4::jsonb)`,
      [user.id, `reservation.${action}`, String(id), JSON.stringify(auditDetail)]
    );

    const after = await client.query(`${SELECT_SQL} WHERE r.id = $1`, [id]);
    return toDto(after.rows[0], nowMs, settings);
  });
}

async function get(id) {
  const settings = await getSettings();
  const { rows } = await db.query(`${SELECT_SQL} WHERE r.id = $1`, [id]);
  if (rows.length === 0) throw new AppError(404, 'Không tìm thấy đặt bàn', 'NOT_FOUND');
  return toDto(rows[0], Date.now(), settings);
}

async function modify(id, input, user) {
  const [settings, hours] = await Promise.all([getSettings(), getOpeningHours()]);
  return db.withTransaction(async (client) => {
    const found = await client.query(`${SELECT_SQL} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
    if (found.rowCount === 0) throw new AppError(404, 'Không tìm thấy đặt bàn', 'NOT_FOUND');
    const row = found.rows[0];
    const nowMs = new Date((await client.query('SELECT now() AS n')).rows[0].n).getTime();
    if (!allowedActions(row, nowMs, settings).edit) {
      throw new AppError(409, 'Chỉ sửa được lượt đang chờ khách (chưa đến, chưa hủy và chưa hết giờ giữ bàn)', 'NOT_ALLOWED');
    }

    const dtoBefore = toDto(row, nowMs, settings);
    const curDate = row.start_local.slice(0, 10);
    const curTime = row.start_local.slice(11, 16);
    const date = input.date === undefined ? curDate : input.date;
    const time = input.time === undefined ? curTime : input.time;
    const party = input.party === undefined ? row.party_size : Number(input.party);
    const autoReassign = Boolean(input.autoReassign);
    const tableId = input.tableId === undefined ? row.table_id : input.tableId;

    if (!rules.isValidDate(date)) throw new AppError(400, 'Ngày không hợp lệ', 'INVALID_DATE');
    if (rules.parseTime(time) === null) throw new AppError(400, 'Giờ không hợp lệ', 'INVALID_TIME');
    if (!Number.isInteger(party) || party < 1 || party > 92) {
      throw new AppError(400, 'Số khách phải từ 1 đến 92', 'INVALID_PARTY');
    }

    const timeChanged = date !== curDate || time !== curTime;
    const tableChanged = !autoReassign && tableId !== row.table_id;
    if (!timeChanged && !tableChanged && !autoReassign && party === row.party_size) {
      throw new AppError(400, 'Chưa có thay đổi nào để lưu', 'NO_CHANGE');
    }

    const start = timeChanged ? rules.validateSlot(date, time, settings, hours) : `${date} ${time}:00+07`;

    let newAllocations;
    if (autoReassign || party > 8) {
      const { rows: freeTables } = await client.query(
        `SELECT t.id, t.code, t.floor, t.capacity, t.is_vip
           FROM dining_tables t
          WHERE t.is_active
            AND NOT EXISTS (
              SELECT 1 FROM reservation_tables rt
               WHERE rt.table_id = t.id
                 AND rt.reservation_id <> $3
                 AND rt.is_blocking
                 AND tstzrange(rt.start_time, rt.end_time, '[)') &&
                     tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)')
            )
            AND NOT EXISTS (
              SELECT 1 FROM table_locks l
               WHERE l.table_id = t.id
                 AND l.expires_at > now()
                 AND l.during && tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)')
            )
          ORDER BY t.floor ASC, t.code ASC`,
        [start, settings.hold_minutes, id]
      );
      const plan = tableService.allocateTables(freeTables, party);
      if (!plan) {
        throw new AppError(409, `Không đủ bàn trống phù hợp cho ${party} khách vào khung giờ này`, 'TABLE_UNAVAILABLE');
      }
      newAllocations = plan;
    } else {
      const tb = (await client.query('SELECT id, code, floor, capacity, is_active FROM dining_tables WHERE id = $1', [tableId])).rows[0];
      if (!tb) throw new AppError(404, 'Không tìm thấy bàn', 'NOT_FOUND');
      if (!tb.is_active) throw new AppError(409, `Bàn ${tb.code.toUpperCase()} đang tạm ngưng`, 'TABLE_UNAVAILABLE');
      if (party > tb.capacity) {
        throw new AppError(400, `Bàn ${tb.code.toUpperCase()} chỉ có ${tb.capacity} chỗ, không đủ cho ${party} khách`, 'PARTY_TOO_LARGE');
      }
      newAllocations = [{ table: tb, seats: party }];
    }

    const allLockIds = [...new Set([...dtoBefore.tables.map((t) => t.id).filter(Boolean), ...newAllocations.map((a) => a.table.id)])].sort((a, b) => a - b);
    for (const tid of allLockIds) {
      await client.query('SELECT pg_advisory_xact_lock(1001, $1::int)', [tid]);
    }

    const newIds = newAllocations.map((a) => a.table.id);
    const held = await client.query(
      `SELECT 1 FROM table_locks WHERE table_id = ANY($3::int[]) AND expires_at > now()
          AND during && tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)')`,
      [start, settings.hold_minutes, newIds]
    );
    if (held.rowCount > 0) {
      throw new AppError(409, 'Bàn này đang được khách khác giữ chỗ. Vui lòng chọn bàn khác hoặc thử lại sau ít phút', 'TABLE_HELD');
    }

    const primaryTableId = newAllocations[0].table.id;
    try {
      await client.query('DELETE FROM reservation_tables WHERE reservation_id = $1', [id]);
      await client.query(
        `UPDATE reservations SET table_id = $2, party_size = $3,
                start_time = $4::timestamptz,
                end_time = CASE WHEN $5::boolean THEN $4::timestamptz + make_interval(mins => $6::int) ELSE end_time END
          WHERE id = $1`,
        [id, primaryTableId, party, start, timeChanged, settings.hold_minutes]
      );
      const endExpr = timeChanged
        ? `$4::timestamptz + make_interval(mins => $5::int)`
        : `(SELECT end_time FROM reservations WHERE id = $1)`;
      for (const alloc of newAllocations) {
        await client.query(
          `INSERT INTO reservation_tables (reservation_id, table_id, seats, start_time, end_time, is_blocking)
           VALUES ($1, $2, $3, $4::timestamptz, ${endExpr}, true)`,
          [id, alloc.table.id, alloc.seats, start, settings.hold_minutes]
        );
      }
    } catch (err) {
      if (err.code === '23P01') {
        throw new AppError(409, 'Bàn đã có khách trong khung giờ này. Vui lòng chọn bàn hoặc giờ khác', 'TABLE_CONFLICT');
      }
      if (err.code === '23514') throw new AppError(409, err.message, 'TABLE_UNAVAILABLE');
      throw err;
    }

    const after = await client.query(`${SELECT_SQL} WHERE r.id = $1`, [id]);
    const dtoAfter = toDto(after.rows[0], nowMs, settings);

    await client.query(
      `INSERT INTO audit_logs (staff_id, actor_label, action, entity_type, entity_id, detail)
       VALUES ($1, 'staff', 'reservation.update', 'reservation', $2, $3::jsonb)`,
      [user.id, String(id), JSON.stringify({
        bookingCode: row.booking_code,
        from: { table: dtoBefore.tableCode, start: row.start_local, party: row.party_size },
        to: { table: dtoAfter.tableCode, start: `${date} ${time}`, party },
      })]
    );

    return dtoAfter;
  });
}

module.exports = { list, get, transition, modify, allowedActions, STATUSES, CHANNELS };
