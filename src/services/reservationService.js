const crypto = require('crypto');
const db = require('../db');
const { AppError } = require('../errors');
const tableService = require('./tableService');

const RANGE = "tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)')";
const LOCAL = "'Asia/Ho_Chi_Minh'";

const DETAIL_SQL = `
  SELECT r.id, r.booking_code, r.status, r.channel, r.party_size, r.note, r.arrived_at,
         t.code AS table_code, t.floor, c.full_name AS customer_name,
         to_char(r.start_time AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS start_local,
         to_char(r.end_time AT TIME ZONE ${LOCAL}, 'YYYY-MM-DD HH24:MI') AS end_local
    FROM reservations r
    JOIN dining_tables t ON t.id = r.table_id
    JOIN customers c ON c.id = r.customer_id`;

const ALLOC_SQL = `
  SELECT rt.table_id AS id, dt.code, dt.floor, dt.capacity, rt.seats
    FROM reservation_tables rt
    JOIN dining_tables dt ON dt.id = rt.table_id
   WHERE rt.reservation_id = $1
   ORDER BY rt.seats DESC, dt.floor ASC, dt.code ASC`;

function formatFloors(floors) {
  const uniq = [...new Set(floors.map((f) => Number(f)))].sort((a, b) => a - b);
  if (uniq.length <= 1) return uniq[0] || 1;
  return uniq.join(' & ');
}

function toDto(row, allocRows = [], includeTable = false) {
  const tables = allocRows.length > 0
    ? allocRows.map((a) => ({
        id: a.id,
        code: a.code,
        floor: a.floor,
        capacity: a.capacity,
        seats: a.seats,
      }))
    : [{ id: null, code: row.table_code, floor: row.floor, capacity: null, seats: row.party_size }];

  const dto = {
    bookingCode: row.booking_code,
    status: row.status,
    channel: row.channel,
    partySize: row.party_size,
    note: row.note,
    customerName: row.customer_name,
    start: row.start_local,
    end: row.end_local,
    canCancel: row.status === 'confirmed' && row.arrived_at == null,
  };
  if (includeTable) {
    dto.tableCode = tables.map((t) => t.code).join(', ');
    dto.floor = formatFloors(tables.map((t) => t.floor));
    dto.tables = tables;
  }
  return dto;
}

const randomCode = () => `GYU-${String(crypto.randomInt(0, 10000)).padStart(4, '0')}`;

async function create(input) {
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await db.withTransaction((client) => createInTransaction(client, input));
      } catch (err) {
        if (err.code === '23505' && err.constraint === 'reservations_booking_code_key') continue;
        if (err.code === '23P01' && !input.tableId && attempt < 4) continue;
        throw err;
      }
    }
    throw new AppError(500, 'Không tạo được đặt bàn lúc này, vui lòng thử lại', 'CODE_FAILED');
  } finally {
    if (input.lockToken) await tableService.releaseLock(input.lockToken).catch(() => {});
  }
}

async function pickAutoTables(client, start, holdMinutes, party) {
  const { rows: freeTables } = await client.query(
    `SELECT t.id, t.code, t.floor, t.capacity, t.is_vip
       FROM dining_tables t
      WHERE t.is_active
        AND NOT EXISTS (
          SELECT 1 FROM reservation_tables rt
           WHERE rt.table_id = t.id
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
    [start, holdMinutes]
  );

  const totalFreeSeats = freeTables.reduce((sum, t) => sum + Number(t.capacity), 0);
  const plan = tableService.allocateTables(freeTables, party);
  if (!plan) {
    throw new AppError(
      409,
      `Không đủ bàn trống cho ${party} khách vào khung giờ này (hiện còn tối đa ${totalFreeSeats} chỗ trống)`,
      'TABLE_UNAVAILABLE'
    );
  }
  return plan;
}

async function createInTransaction(client, input) {
  const { source, channel, tableId, party, start, holdMinutes, note, lockToken, seatNow, customer, staffUser, rawRequest, externalUserId } = input;

  let allocations;
  if (tableId) {
    allocations = [{ table: { id: tableId }, seats: party }];
  } else {
    allocations = await pickAutoTables(client, start, holdMinutes, party);
  }

  const lockIds = [...new Set(allocations.map((a) => Number(a.table.id)))].sort((a, b) => a - b);
  for (const tid of lockIds) {
    await client.query('SELECT pg_advisory_xact_lock(1001, $1::int)', [tid]);
  }

  if (source === 'website') {
    const lock = await client.query(
      `SELECT 1 FROM table_locks
        WHERE lock_token = $3::uuid AND table_id = $4 AND expires_at > now()
          AND during = ${RANGE}
          FOR UPDATE`,
      [start, holdMinutes, lockToken, lockIds[0]]
    );
    if (lock.rowCount === 0) {
      throw new AppError(410, 'Hết thời gian giữ bàn. Vui lòng chọn lại bàn', 'LOCK_EXPIRED');
    }
    const ok = await client.query(
      `SELECT 1 FROM available_tables($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), $3::smallint, $4::uuid)
        WHERE id = $5`,
      [start, holdMinutes, Math.min(party, 8), lockToken, lockIds[0]]
    );
    if (ok.rowCount === 0) {
      throw new AppError(409, 'Bàn này không phù hợp với số khách. Vui lòng chọn lại bàn', 'TABLE_UNAVAILABLE');
    }
  } else {
    const held = await client.query(
      `SELECT 1 FROM table_locks WHERE table_id = ANY($3::int[]) AND expires_at > now() AND during && ${RANGE}`,
      [start, holdMinutes, lockIds]
    );
    if (held.rowCount > 0) {
      throw new AppError(409, 'Bàn này đang được khách khác giữ chỗ. Vui lòng thử lại sau ít phút', 'TABLE_HELD');
    }
  }

  let effectivePhone = customer.phone;
  if (!effectivePhone) {
    for (let i = 0; i < 10; i += 1) {
      const candidate = `0999${String(crypto.randomInt(0, 1000000)).padStart(6, '0')}`;
      const exists = await client.query('SELECT 1 FROM customers WHERE phone = $1', [candidate]);
      if (exists.rowCount === 0) {
        effectivePhone = candidate;
        break;
      }
    }
    if (!effectivePhone) {
      effectivePhone = `0999${String(Date.now()).slice(-6)}`;
    }
  }

  const cust = await client.query(
    `INSERT INTO customers (full_name, phone) VALUES ($1, $2)
     ON CONFLICT (phone) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING id`,
    [customer.name, effectivePhone]
  );

  const primaryTableId = allocations[0].table.id;
  const arrivedClause = seatNow && source === 'staff' ? 'now()' : 'NULL';
  const inserted = await client.query(
    `INSERT INTO reservations
       (booking_code, customer_id, table_id, party_size, start_time, end_time, channel, note, created_by, arrived_at)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + make_interval(mins => $6::int), $7, $8, $9, ${arrivedClause})
     RETURNING id`,
    [randomCode(), cust.rows[0].id, primaryTableId, party, start, holdMinutes, channel, note, staffUser ? staffUser.id : null]
  );
  const reservationId = inserted.rows[0].id;

  for (const alloc of allocations) {
    await client.query(
      `INSERT INTO reservation_tables (reservation_id, table_id, seats, start_time, end_time, is_blocking)
       VALUES ($1, $2, $3, $4::timestamptz, $4::timestamptz + make_interval(mins => $5::int), true)`,
      [reservationId, alloc.table.id, alloc.seats, start, holdMinutes]
    );
  }

  await client.query(
    `INSERT INTO channel_logs (reservation_id, channel, direction, external_user_id, raw_payload)
     VALUES ($1, $2, 'in', $3, $4::jsonb)`,
    [reservationId, channel, externalUserId || null, JSON.stringify(rawRequest)]
  );
  await client.query(
    `INSERT INTO audit_logs (staff_id, actor_label, action, entity_type, entity_id, detail)
     VALUES ($1, $2, 'reservation.create', 'reservation', $3, $4::jsonb)`,
    [
      staffUser ? staffUser.id : null,
      staffUser ? 'staff' : 'customer',
      String(reservationId),
      JSON.stringify({
        channel,
        tableId: primaryTableId,
        tables: allocations.map((a) => ({ code: a.table.code || a.table.id, seats: a.seats })),
        party,
        start,
      }),
    ]
  );

  if (lockToken) await client.query('DELETE FROM table_locks WHERE lock_token = $1::uuid', [lockToken]);

  const detail = await client.query(`${DETAIL_SQL} WHERE r.id = $1`, [reservationId]);
  const allocRows = (await client.query(ALLOC_SQL, [reservationId])).rows;
  return toDto(detail.rows[0], allocRows, source === 'staff');
}

async function lookup(phone, code) {
  const { rows } = await db.query(`${DETAIL_SQL} WHERE r.booking_code = $1 AND c.phone = $2`, [code, phone]);
  if (rows.length === 0) {
    throw new AppError(404, 'Không tìm thấy đặt bàn. Vui lòng kiểm tra lại số điện thoại và mã đặt bàn', 'NOT_FOUND');
  }
  const allocRows = (await db.query(ALLOC_SQL, [rows[0].id])).rows;
  return toDto(rows[0], allocRows, false);
}

async function cancelByCustomer(phone, code) {
  return db.withTransaction(async (client) => {
    const found = await client.query(
      `SELECT r.id, r.status, r.arrived_at FROM reservations r
         JOIN customers c ON c.id = r.customer_id
        WHERE r.booking_code = $1 AND c.phone = $2
          FOR UPDATE OF r`,
      [code, phone]
    );
    if (found.rowCount === 0) {
      throw new AppError(404, 'Không tìm thấy đặt bàn. Vui lòng kiểm tra lại số điện thoại và mã đặt bàn', 'NOT_FOUND');
    }
    const { id, status, arrived_at: arrivedAt } = found.rows[0];
    if (status !== 'confirmed' || arrivedAt != null) {
      throw new AppError(409, 'Đặt bàn này đã được xử lý nên không thể hủy', 'NOT_CANCELLABLE');
    }
    await client.query(`UPDATE reservations SET status = 'cancelled' WHERE id = $1`, [id]);
    await client.query(
      `INSERT INTO audit_logs (staff_id, actor_label, action, entity_type, entity_id, detail)
       VALUES (NULL, 'customer', 'reservation.status', 'reservation', $1, $2::jsonb)`,
      [String(id), JSON.stringify({ from: 'confirmed', to: 'cancelled' })]
    );
    const detail = await client.query(`${DETAIL_SQL} WHERE r.id = $1`, [id]);
    const allocRows = (await client.query(ALLOC_SQL, [id])).rows;
    return toDto(detail.rows[0], allocRows, false);
  });
}

module.exports = { create, lookup, cancelByCustomer, pickAutoTables };
