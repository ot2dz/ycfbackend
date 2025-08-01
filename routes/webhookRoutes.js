import express from 'express';
import webhookController from '../controllers/webhookController.js';
import Comment from '../models/commentModel.js';
import Customer from '../models/customerModel.js';

const router = express.Router();

// ✅ نقطة نهاية لاسترجاع التعليقات من قاعدة البيانات
router.get('/comments', async (req, res) => {
    try {
        const comments = await Comment.find().sort({ createdAt: -1 });
        res.status(200).json(comments);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لاسترجاع العملاء الموافقين على الرسائل التسويقية
router.get('/opted-in-customers', async (req, res) => {
    try {
        const customers = await Customer.find({ 
            marketing_opt_in_status: 'OPTED_IN',
            notification_token: { $exists: true, $ne: null }
        });
        res.status(200).json({
            success: true,
            count: customers.length,
            customers
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية للتحقق من webhook (مطلوب من فيسبوك)
router.get('/', webhookController.verifyWebhook);

// ✅ نقطة نهاية لاستقبال الأحداث من فيسبوك (تعليقات، رسائل، موافقات تسويقية)
router.post('/', webhookController.handleWebhook);

export default router;
