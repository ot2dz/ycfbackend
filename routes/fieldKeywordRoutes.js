import express from 'express';
import fieldKeywordService from '../services/fieldKeywordService.js';
import authMiddleware from '../middleware/authMiddleware.js';
import asyncHandler from 'express-async-handler';

const router = express.Router();

/**
 * @route   POST /api/field-keywords
 * @desc    إنشاء كلمة مفتاحية جديدة للحقول
 * @access  Private
 */
router.post('/', authMiddleware, asyncHandler(async (req, res) => {
  const fieldKeyword = await fieldKeywordService.createFieldKeyword(req.body);
  res.status(201).json({
    success: true,
    data: fieldKeyword
  });
}));

/**
 * @route   GET /api/field-keywords
 * @desc    الحصول على جميع الكلمات المفتاحية للحقول
 * @access  Private
 */
router.get('/', authMiddleware, asyncHandler(async (req, res) => {
  const fieldKeywords = await fieldKeywordService.getAllFieldKeywords(req.query);
  res.json({
    success: true,
    count: fieldKeywords.length,
    data: fieldKeywords
  });
}));

/**
 * @route   GET /api/field-keywords/:id
 * @desc    الحصول على كلمة مفتاحية بواسطة المعرف
 * @access  Private
 */
router.get('/:id', authMiddleware, asyncHandler(async (req, res) => {
  const fieldKeyword = await fieldKeywordService.getFieldKeywordById(req.params.id);
  res.json({
    success: true,
    data: fieldKeyword
  });
}));

/**
 * @route   PUT /api/field-keywords/:id
 * @desc    تحديث كلمة مفتاحية
 * @access  Private
 */
router.put('/:id', authMiddleware, asyncHandler(async (req, res) => {
  const fieldKeyword = await fieldKeywordService.updateFieldKeyword(req.params.id, req.body);
  res.json({
    success: true,
    data: fieldKeyword
  });
}));

/**
 * @route   PATCH /api/field-keywords/:id/toggle
 * @desc    تغيير حالة كلمة مفتاحية
 * @access  Private
 */
router.patch('/:id/toggle', authMiddleware, asyncHandler(async (req, res) => {
  const fieldKeyword = await fieldKeywordService.toggleFieldKeywordStatus(req.params.id);
  res.json({
    success: true,
    data: fieldKeyword
  });
}));

/**
 * @route   DELETE /api/field-keywords/:id
 * @desc    حذف كلمة مفتاحية
 * @access  Private
 */
router.delete('/:id', authMiddleware, asyncHandler(async (req, res) => {
  await fieldKeywordService.deleteFieldKeyword(req.params.id);
  res.json({
    success: true,
    message: 'تم حذف الكلمة المفتاحية بنجاح'
  });
}));

/**
 * @route   POST /api/field-keywords/:id/validate
 * @desc    التحقق من صحة إجابة لسؤال
 * @access  Private
 */
router.post('/:id/validate', authMiddleware, asyncHandler(async (req, res) => {
  const { questionOrder, answer } = req.body;
  const result = await fieldKeywordService.validateAnswer(req.params.id, questionOrder, answer);
  res.json({
    success: true,
    data: result
  });
}));

// معالجة الأخطاء
router.use((err, req, res, next) => {
  console.error(err);
  
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      message: Object.values(err.errors).map(e => e.message).join(', ')
    });
  }
  
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'حدث خطأ في الخادم'
  });
});

export default router; 