// Chạy file SQL nâng cấp (migration) trên PostgreSQL bằng Node.js (không cần cài psql).
// Mặc định chạy migration mới nhất (006_separate_owner_admin_rbac.sql), hoặc truyền tên file:
//   npm run db:migrate
//   npm run db:migrate -- 006_separate_owner_admin_rbac.sql
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config();

const url = process.env.DATABASE_URL;
const parts = process.env.DB_NAME ? {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME,
} : null;

if (!url && !parts) {
  console.error('Thiếu DATABASE_URL (hoặc DB_NAME...) trong .env hoặc dòng lệnh.');
  process.exit(1);
}

const ssl = /^(1|true|yes)$/i.test(process.env.DATABASE_SSL || '') ? { rejectUnauthorized: false } : undefined;
const arg = process.argv.slice(2).find((a) => !a.startsWith('-')) || '006_separate_owner_admin_rbac.sql';
const filePath = path.isAbsolute(arg) ? arg : path.join(__dirname, '..', 'db', 'migrations', arg);

if (!fs.existsSync(filePath)) {
  console.error('Không tìm thấy file migration:', filePath);
  process.exit(1);
}

(async () => {
  const client = new Client({ ...(parts || { connectionString: url }), ssl });
  await client.connect();
  try {
    const sql = fs.readFileSync(filePath, 'utf8');
    console.log('Đang chạy migration:', path.basename(filePath), '...');
    await client.query(sql);
    const check = await client.query(`
      SELECT r.code AS role, array_agg(rp.permission_code ORDER BY rp.permission_code) AS perms
      FROM roles r
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      WHERE r.code IN ('owner', 'admin')
      GROUP BY r.code
      ORDER BY r.code
    `);
    for (const row of check.rows) {
      console.log(`  ${row.role}: ${(row.perms || []).join(', ')}`);
    }
    console.log('Hoàn tất nâng cấp phân quyền.');
  } catch (e) {
    console.error('Lỗi:', e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
