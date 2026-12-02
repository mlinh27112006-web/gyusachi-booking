-- =====================================================================
-- Migration 004: Tinh chỉnh phân quyền RBAC chi tiết theo 4 điểm cải tiến
-- =====================================================================

-- 1. Bổ sung quyền chi tiết cho Facebook & Đặt bàn
INSERT INTO permissions (code, description) VALUES
 ('facebook.conversation',     'Xem hội thoại và nhắn trả lời khách trên Fanpage'),
 ('facebook.script.view',      'Xem kịch bản trả lời tự động trên Fanpage'),
 ('facebook.script.manage',    'Thêm, sửa, bật/tắt, xóa kịch bản trả lời tự động'),
 ('reservation.status.update', 'Cập nhật trạng thái lượt đặt (đã đến, đã về, không đến)'),
 ('reservation.details.update','Sửa thông tin lượt đặt (bàn, giờ, số khách)'),
 ('reservation.cancel',        'Hủy lượt đặt bàn (nhân viên cần lý do, chỉ hủy lượt chờ khách)'),
 ('report.export',             'Xuất báo cáo ra tệp CSV')
ON CONFLICT (code) DO NOTHING;

-- 2. Gán quyền mới cho từng vai trò
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.perm
FROM roles r
JOIN (VALUES
 -- owner
 ('owner','facebook.conversation'), ('owner','facebook.script.view'), ('owner','facebook.script.manage'),
 ('owner','reservation.status.update'), ('owner','reservation.details.update'), ('owner','reservation.cancel'),
 ('owner','report.export'), ('owner','staff.create_admin'),
 -- admin
 ('admin','facebook.conversation'), ('admin','facebook.script.view'), ('admin','facebook.script.manage'),
 ('admin','reservation.status.update'), ('admin','reservation.details.update'), ('admin','reservation.cancel'),
 ('admin','report.export'), ('admin','staff.create_admin'),
 -- manager (giám sát hội thoại, phê duyệt/quản lý kịch bản bot, xử lý ngoại lệ đặt bàn)
 ('manager','facebook.conversation'), ('manager','facebook.script.view'), ('manager','facebook.script.manage'),
 ('manager','reservation.status.update'), ('manager','reservation.details.update'), ('manager','reservation.cancel'),
 ('manager','report.export'),
 -- hotline_staff (cập nhật trạng thái, sửa giới hạn lượt đang chờ, hủy có lý do)
 ('hotline_staff','reservation.status.update'), ('hotline_staff','reservation.details.update'), ('hotline_staff','reservation.cancel'),
 -- fanpage_staff (xử lý hội thoại & xem kịch bản bot, KHÔNG sửa kịch bản bot)
 ('fanpage_staff','facebook.conversation'), ('fanpage_staff','facebook.script.view'),
 ('fanpage_staff','reservation.status.update'), ('fanpage_staff','reservation.details.update'), ('fanpage_staff','reservation.cancel')
) AS p(role_code, perm) ON p.role_code = r.code
ON CONFLICT DO NOTHING;

-- 3. Thu hồi quyền quản lý kịch bản tự động khỏi fanpage_staff (nếu trước đó dùng quyền gộp facebook.handle)
DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE code = 'fanpage_staff')
  AND permission_code IN ('facebook.script.manage', 'facebook.handle');
