const express = require('express');
const c = require('../controllers/facebookController');
const { authenticate, requirePermission, requireAnyPermission } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

// Trạng thái & hội thoại: Fanpage Staff trực tiếp xử lý, Manager trở lên giám sát
router.get('/status', requireAnyPermission('facebook.conversation', 'facebook.script.view', 'facebook.handle'), c.status);
router.post('/demo', requireAnyPermission('facebook.conversation', 'facebook.handle'), c.demo);
router.get('/conversations', requireAnyPermission('facebook.conversation', 'facebook.handle'), c.conversations);
router.get('/messages', requireAnyPermission('facebook.conversation', 'facebook.handle'), c.messages);
router.post('/reply', requireAnyPermission('facebook.conversation', 'facebook.handle'), c.reply);

// Kịch bản trả lời tự động: Fanpage Staff chỉ được xem; Manager/Admin/Owner được thêm/sửa/xóa
router.get('/auto-replies', requireAnyPermission('facebook.script.view', 'facebook.script.manage', 'facebook.handle'), c.listRules);
router.post('/auto-replies', requirePermission('facebook.script.manage'), c.createRule);
router.patch('/auto-replies/:id', requirePermission('facebook.script.manage'), c.updateRule);
router.delete('/auto-replies/:id', requirePermission('facebook.script.manage'), c.deleteRule);

module.exports = router;
