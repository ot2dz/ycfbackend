import express from 'express';
import Keyword from '../models/keywordModel.js';
import authMiddleware from '../middleware/authMiddleware.js';
import keywordService from '../services/keywordService.js';

const router = express.Router();

// ✅ الحصول على قائمة الكلمات المفتاحية
router.get('/', authMiddleware, async (req, res) => {
    try {
        const keywords = await Keyword.find().sort({ createdAt: -1 });
        res.json(keywords);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// ✅ إضافة كلمة مفتاحية جديدة
router.post('/', authMiddleware, async (req, res) => {
    try {
        // استخراج البيانات من الطلب مع تجاهل حقل language
        const { keyword, matchType, response, isActive } = req.body;
        
        // إنشاء كائن الكلمة المفتاحية مع تعيين قيمة ثابتة للغة
        const keywordData = {
            keyword,
            matchType,
            response,
            isActive,
            langCode: 'ar' // تعيين قيمة ثابتة للغة
        };
        
        const keywordDoc = new Keyword(keywordData);
        const savedKeyword = await keywordDoc.save();
        res.status(201).json(savedKeyword);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// ✅ تحديث كلمة مفتاحية محددة
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        // استخراج البيانات من الطلب مع تجاهل حقل language
        const { keyword, matchType, response, isActive } = req.body;
        
        // تحديث الكلمة المفتاحية مع الحفاظ على نفس قيمة اللغة
        const updatedKeyword = await Keyword.findByIdAndUpdate(
            req.params.id,
            {
                keyword,
                matchType,
                response,
                isActive,
                lastModified: new Date()
            },
            { new: true }
        );
        
        if (!updatedKeyword) {
            return res.status(404).json({ message: 'الكلمة المفتاحية غير موجودة' });
        }
        
        res.json(updatedKeyword);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// ✅ حذف كلمة مفتاحية محددة
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        const keyword = await Keyword.findByIdAndDelete(req.params.id);
        
        if (!keyword) {
            return res.status(404).json({ message: 'الكلمة المفتاحية غير موجودة' });
        }
        
        res.json({ message: 'تم حذف الكلمة المفتاحية بنجاح' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// ✅ تبديل حالة التفعيل للكلمة المفتاحية
router.patch('/:id/toggle', authMiddleware, async (req, res) => {
    try {
        const keyword = await Keyword.findById(req.params.id);
        
        if (!keyword) {
            return res.status(404).json({ message: 'الكلمة المفتاحية غير موجودة' });
        }
        
        keyword.isActive = !keyword.isActive;
        keyword.lastModified = new Date();
        
        await keyword.save();
        res.json(keyword);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// ✅ الحصول على إحصائيات قائمة انتظار الرسائل
router.get('/queue/status', authMiddleware, async (req, res) => {
    try {
        const queueStatus = await keywordService.getQueueStatus();
        res.json(queueStatus);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// ✅ مسح الرسائل الفاشلة في قائمة الانتظار
router.post('/queue/clear-failed', authMiddleware, async (req, res) => {
    try {
        const result = await keywordService.clearFailedJobs();
        res.json({ message: 'تم مسح الرسائل الفاشلة بنجاح', count: result });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

export default router; 