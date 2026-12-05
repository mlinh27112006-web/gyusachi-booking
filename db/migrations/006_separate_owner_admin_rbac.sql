-- =====================================================================
-- Migration 006: Tách bạch phân quyền giữa Chủ nhà hàng (owner) và Quản trị viên kỹ thuật (admin)
-- - owner (Chủ nhà hàng): điều hành kinh doanh, xem Báo cáo, toàn quyền Quản lý nhân viên (gồm tạo/khóa admin), không xem Nhật ký kỹ thuật.
-- - admin (Quản trị viên - kỹ thuật bảo trì web): kiểm tra luồng đặt bàn, cấu hình Facebook/bot, hỗ trợ tài khoản nhân viên vận hành, xem Nhật ký hệ thống; không xem Báo cáo kinh doanh và không tạo/khóa admin khác.
-- =====================================================================
BEGIN;

-- 1. Thu hồi quyền kỹ thuật (audit.view) khỏi owner
DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE code = 'owner')
  AND permission_code = 'audit.view';

-- 2. Thu hồi quyền kinh doanh (report.*) và quyền tạo admin (staff.create_admin) khỏi admin
DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE code = 'admin')
  AND permission_code IN ('report.view', 'report.export', 'staff.create_admin');

-- 3. Đảm bảo đầy đủ bộ quyền chuẩn cho từng vai trò
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.perm
FROM roles r
JOIN (VALUES
 -- owner (Chủ nhà hàng)
 ('owner','table.view'), ('owner','reservation.view'), ('owner','reservation.create'),
 ('owner','reservation.status.update'), ('owner','reservation.details.update'), ('owner','reservation.cancel'),
 ('owner','report.view'), ('owner','report.export'),
 ('owner','facebook.conversation'), ('owner','facebook.script.view'), ('owner','facebook.script.manage'),
 ('owner','staff.view'), ('owner','staff.create'), ('owner','staff.create_admin'),

 -- admin (Quản trị viên - Kỹ thuật bảo trì web)
 ('admin','table.view'), ('admin','reservation.view'), ('admin','reservation.create'),
 ('admin','reservation.status.update'), ('admin','reservation.details.update'), ('admin','reservation.cancel'),
 ('admin','facebook.conversation'), ('admin','facebook.script.view'), ('admin','facebook.script.manage'),
 ('admin','staff.view'), ('admin','staff.create'), ('admin','audit.view'),

 -- manager (Quản lý)
 ('manager','table.view'), ('manager','reservation.view'), ('manager','reservation.create'),
 ('manager','reservation.status.update'), ('manager','reservation.details.update'), ('manager','reservation.cancel'),
 ('manager','report.view'), ('manager','report.export'),
 ('manager','facebook.conversation'), ('manager','facebook.script.view'), ('manager','facebook.script.manage'),

 -- hotline_staff (Nhân viên hotline)
 ('hotline_staff','table.view'), ('hotline_staff','reservation.view'),
 ('hotline_staff','reservation.create'), ('hotline_staff','reservation.status.update'),
 ('hotline_staff','reservation.details.update'), ('hotline_staff','reservation.cancel'),

 -- fanpage_staff (Nhân viên fanpage)
 ('fanpage_staff','table.view'), ('fanpage_staff','reservation.view'),
 ('fanpage_staff','reservation.create'), ('fanpage_staff','reservation.status.update'),
 ('fanpage_staff','reservation.details.update'), ('fanpage_staff','reservation.cancel'),
 ('fanpage_staff','facebook.conversation'), ('fanpage_staff','facebook.script.view')
) AS p(role_code, perm) ON p.role_code = r.code
ON CONFLICT DO NOTHING;

COMMIT;
