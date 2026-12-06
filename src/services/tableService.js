const db = require('../db');
const { AppError } = require('../errors');

// Khoảng thời gian giữ bàn: bắt đầu từ $1, kéo dài $2 phút.
const RANGE = "tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)')";
const AVAILABLE_SQL =
  'available_tables($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), $3::smallint, $4::uuid)';

// Thứ tự ưu tiên khi ghép nhiều bàn cho đoàn đông:
// Ưu tiên tầng 2: VIP1 (8) + VIP2 (8) + B9 (2) / B8 (2) = 18 chỗ;
// nếu hết VIP1/VIP2 thì ưu tiên dãy bàn 6 chỗ B5, B4, B3 (6 + 6 + 6 = 18 chỗ), B2, B1, rồi các bàn còn lại.
const GROUP_PRIORITY = [
  'vip1', 'vip2', 'b9', 'b8',
  'b5', 'b4', 'b3', 'b2', 'b1',
  'b6', 'b7',
  'a7', 'a6', 'a5', 'a4', 'a3', 'a2', 'a1',
];
const PRIO_MAP = new Map(GROUP_PRIORITY.map((code, idx) => [code, idx]));
const prioOf = (code) => (PRIO_MAP.has(code) ? PRIO_MAP.get(code) : 99);

function compareTuple(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

// Tìm tổ hợp bàn tối ưu cho số khách `party` từ danh sách bàn trống `freeTables`.
// Trả về mảng [{ table, seats }, ...] hoặc null nếu không đủ chỗ.
function allocateTables(freeTables, party) {
  const totalCap = freeTables.reduce((sum, t) => sum + Number(t.capacity), 0);
  if (totalCap < party) return null;

  // 1. Nhóm từ 1..8 khách: ưu tiên xếp 1 bàn đơn nhỏ nhất đủ chỗ.
  if (party <= 8) {
    const singles = freeTables
      .filter((t) => Number(t.capacity) >= party)
      .sort((a, b) => Number(a.capacity) - Number(b.capacity) || Number(a.floor) - Number(b.floor) || Number(a.id) - Number(b.id));
    if (singles.length > 0) {
      return [{ table: singles[0], seats: party }];
    }
  }

  // 2. Quy tắc ưu tiên trực tiếp cho đoàn 18 khách:
  //    - Nếu còn trống VIP1 (8), VIP2 (8), B9 (2) -> 8 người VIP1, 8 người VIP2, 2 người B9
  //    - Hoặc còn trống VIP1 (8), VIP2 (8), B8 (2) -> 8 người VIP1, 8 người VIP2, 2 người B8
  //    - Nếu hết VIP1 hoặc VIP2 mà còn B5 (6), B4 (6), B3 (6) -> 6 người B5, 6 người B4, 6 người B3
  if (party === 18) {
    const byCode = new Map(freeTables.map((t) => [String(t.code).toLowerCase(), t]));
    const presetCombos = [
      [['vip1', 8], ['vip2', 8], ['b9', 2]],
      [['vip1', 8], ['vip2', 8], ['b8', 2]],
      [['b5', 6], ['b4', 6], ['b3', 6]],
    ];
    for (const combo of presetCombos) {
      if (combo.every(([code, need]) => byCode.has(code) && Number(byCode.get(code).capacity) >= need)) {
        return combo.map(([code, seats]) => ({ table: byCode.get(code), seats }));
      }
    }
  }

  // 3. Thuật toán tìm tổ hợp ít bàn nhất, ưu tiên cùng 1 tầng, ít chỗ dư nhất và theo thứ tự ưu tiên bàn.
  const ordered = [...freeTables].sort((a, b) => prioOf(a.code) - prioOf(b.code));
  const n = ordered.length;
  const suffixCap = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    suffixCap[i] = suffixCap[i + 1] + Number(ordered[i].capacity);
  }

  const byCapDesc = [...ordered].sort((a, b) => Number(b.capacity) - Number(a.capacity));
  let acc = 0;
  let kMin = 0;
  for (const t of byCapDesc) {
    acc += Number(t.capacity);
    kMin += 1;
    if (acc >= party) break;
  }

  let bestScore = null;
  let bestSubset = null;
  const maxK = Math.min(n, kMin + 1);

  function dfs(idx, chosen, curCap, floorsMask) {
    const k = chosen.length;
    if (curCap >= party) {
      const floorsCount = (floorsMask === 1 || floorsMask === 2) ? 1 : 2;
      const waste = curCap - party;
      const vipCount = chosen.filter((t) => t.is_vip || t.isVip).length;
      const mixedSingleVip = (vipCount === 1 && k > 1) ? 1 : 0;
      const ranks = chosen.map((t) => prioOf(t.code));
      const score = [k, floorsCount, waste, mixedSingleVip, ...ranks];
      if (!bestScore || compareTuple(score, bestScore) < 0) {
        bestScore = score;
        bestSubset = [...chosen];
      }
      return;
    }
    if (idx >= n || k >= maxK) return;
    if (curCap + suffixCap[idx] < party) return;
    if (bestScore && k > bestScore[0]) return;

    const t = ordered[idx];
    chosen.push(t);
    dfs(idx + 1, chosen, curCap + Number(t.capacity), floorsMask | (1 << (Number(t.floor) - 1)));
    chosen.pop();

    dfs(idx + 1, chosen, curCap, floorsMask);
  }

  dfs(0, [], 0, 0);
  if (!bestSubset) return null;

  const allocOrder = [...bestSubset].sort(
    (a, b) => Number(b.capacity) - Number(a.capacity) || prioOf(a.code) - prioOf(b.code)
  );
  let rem = party;
  const result = [];
  for (const t of allocOrder) {
    const seats = Math.min(Number(t.capacity), rem);
    if (seats > 0) {
      result.push({ table: t, seats });
      rem -= seats;
    }
  }
  return result;
}

async function getFreeTablesAt({ start, holdMinutes, lockToken = null }) {
  const tablesRes = await db.query(
    `SELECT id, code, floor, capacity, is_vip, map_x, map_y
       FROM dining_tables WHERE is_active ORDER BY floor, code`
  );
  const takenRes = await db.query(
    `SELECT table_id FROM reservation_tables
      WHERE is_blocking AND tstzrange(start_time, end_time, '[)') && ${RANGE}
     UNION
     SELECT table_id FROM table_locks
      WHERE expires_at > now() AND during && ${RANGE}
        AND lock_token IS DISTINCT FROM $3::uuid`,
    [start, holdMinutes, lockToken]
  );
  const taken = new Set(takenRes.rows.map((r) => r.table_id));
  const freeTables = tablesRes.rows.filter((t) => !taken.has(t.id));
  return { allTables: tablesRes.rows, taken, freeTables };
}

async function getTableMap({ start, holdMinutes, party, lockToken = null, staffMode = false }) {
  const { allTables, taken, freeTables } = await getFreeTablesAt({ start, holdMinutes, lockToken });

  let offered;
  if (party > 8) {
    const plan = allocateTables(freeTables, party);
    if (!plan) {
      offered = new Set();
    } else if (staffMode) {
      offered = new Set(freeTables.map((t) => t.id));
    } else {
      offered = new Set(plan.map((x) => x.table.id));
    }
  } else if (staffMode) {
    const singles = freeTables.filter((t) => t.capacity >= party);
    if (singles.length > 0) {
      offered = new Set(singles.map((t) => t.id));
    } else {
      const plan = allocateTables(freeTables, party);
      offered = plan ? new Set(freeTables.map((t) => t.id)) : new Set();
    }
  } else {
    const r = await db.query(`SELECT id FROM ${AVAILABLE_SQL}`, [start, holdMinutes, Math.min(party, 8), lockToken]);
    if (r.rowCount > 0) {
      offered = new Set(r.rows.map((x) => x.id));
    } else {
      const plan = allocateTables(freeTables, party);
      offered = plan ? new Set(plan.map((x) => x.table.id)) : new Set();
    }
  }

  const tables = allTables.map((t) => {
    let reason = null;
    if (!offered.has(t.id)) {
      if (taken.has(t.id)) reason = 'taken';
      else if (t.capacity < party) reason = 'too_small';
      else reason = 'not_offered';
    }
    return {
      id: t.id,
      code: t.code,
      floor: t.floor,
      capacity: t.capacity,
      isVip: t.is_vip,
      mapX: Number(t.map_x),
      mapY: Number(t.map_y),
      selectable: offered.has(t.id),
      reason,
    };
  });
  return { tables };
}

async function countAvailable({ start, holdMinutes, party }) {
  if (party <= 8) {
    const r = await db.query(`SELECT count(*)::int AS n FROM ${AVAILABLE_SQL}`, [start, holdMinutes, party, null]);
    if (r.rows[0].n > 0) return r.rows[0].n;
  }
  const { freeTables } = await getFreeTablesAt({ start, holdMinutes, lockToken: null });
  return allocateTables(freeTables, party) ? 1 : 0;
}

async function acquireLock({ tableId, start, holdMinutes, party, token = null, ttlSeconds }) {
  return db.withTransaction(async (client) => {
    await client.query('DELETE FROM table_locks WHERE expires_at <= now()');
    if (token) await client.query('DELETE FROM table_locks WHERE lock_token = $1::uuid', [token]);

    const ok = await client.query(
      `SELECT id FROM ${AVAILABLE_SQL} WHERE id = $5`,
      [start, holdMinutes, Math.min(party, 8), null, tableId]
    );
    if (ok.rowCount === 0) {
      throw new AppError(409, 'Bàn này không còn trống hoặc không phù hợp với số khách của bạn. Vui lòng chọn bàn khác', 'TABLE_UNAVAILABLE');
    }

    const lock = await client.query(
      `INSERT INTO table_locks (table_id, during, expires_at, lock_token)
       VALUES ($5, tstzrange($1::timestamptz, $1::timestamptz + make_interval(mins => $2::int), '[)'),
               now() + make_interval(secs => $3::int), COALESCE($4::uuid, gen_random_uuid()))
       RETURNING lock_token, expires_at`,
      [start, holdMinutes, ttlSeconds, token, tableId]
    );
    return { lockToken: lock.rows[0].lock_token, expiresAt: lock.rows[0].expires_at, ttlSeconds };
  });
}

async function releaseLock(token) {
  await db.query('DELETE FROM table_locks WHERE lock_token = $1::uuid', [token]);
}

async function getSlotCapacitySummary({ start, holdMinutes }) {
  const { allTables, freeTables } = await getFreeTablesAt({ start, holdMinutes, lockToken: null });

  const byCapacity = {};
  let totalFreeSeats = 0;
  for (const t of freeTables) {
    byCapacity[t.capacity] = (byCapacity[t.capacity] || 0) + 1;
    totalFreeSeats += Number(t.capacity);
  }
  const maxPartyAllowed = freeTables.length > 0 ? Math.max(...freeTables.map((t) => Number(t.capacity))) : 0;

  return {
    totalTables: allTables.length,
    freeCount: freeTables.length,
    totalFreeSeats,
    byCapacity,
    maxPartyAllowed,
  };
}

module.exports = {
  getTableMap,
  countAvailable,
  acquireLock,
  releaseLock,
  getSlotCapacitySummary,
  allocateTables,
  GROUP_PRIORITY,
};
