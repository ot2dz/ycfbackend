import express from 'express';
import customFieldService from '../services/customFieldService.js';
import authMiddleware from '../middleware/authMiddleware.js';
import asyncHandler from 'express-async-handler';

const router = express.Router();

/**
 * @route   POST /api/custom-fields
 * @desc    إنشاء حقل مخصص جديد
 * @access  Private
 */
router.post('/', authMiddleware, asyncHandler(async (req, res) => {
  const field = await customFieldService.createField(req.body);
  res.status(201).json({
    success: true,
    data: field
  });
}));

/**
 * @route   GET /api/custom-fields
 * @desc    الحصول على جميع الحقول المخصصة
 * @access  Private
 */
router.get('/', authMiddleware, asyncHandler(async (req, res) => {
  const fields = await customFieldService.getAllFields(req.query);
  res.json({
    success: true,
    count: fields.length,
    data: fields
  });
}));

/**
 * @route   GET /api/custom-fields/:id
 * @desc    الحصول على حقل مخصص بواسطة المعرف
 * @access  Private
 */
router.get('/:id', authMiddleware, asyncHandler(async (req, res) => {
  const field = await customFieldService.getFieldById(req.params.id);
  res.json({
    success: true,
    data: field
  });
}));

/**
 * @route   PUT /api/custom-fields/:id
 * @desc    تحديث حقل مخصص
 * @access  Private
 */
router.put('/:id', authMiddleware, asyncHandler(async (req, res) => {
  const field = await customFieldService.updateField(req.params.id, req.body);
  res.json({
    success: true,
    data: field
  });
}));

/**
 * @route   PATCH /api/custom-fields/:id/toggle
 * @desc    تغيير حالة حقل مخصص (تفعيل/تعطيل)
 * @access  Private
 */
router.patch('/:id/toggle', authMiddleware, asyncHandler(async (req, res) => {
  const field = await customFieldService.toggleFieldStatus(req.params.id);
  res.json({
    success: true,
    data: field
  });
}));

/**
 * @route   DELETE /api/custom-fields/:id
 * @desc    حذف حقل مخصص
 * @access  Private
 */
router.delete('/:id', authMiddleware, asyncHandler(async (req, res) => {
  await customFieldService.deleteField(req.params.id);
  res.json({
    success: true,
    message: 'تم حذف الحقل بنجاح'
  });
}));

/**
 * @route   POST /api/custom-fields/:id/validate
 * @desc    التحقق من صحة قيمة حقل
 * @access  Private
 */
router.post('/:id/validate', authMiddleware, asyncHandler(async (req, res) => {
  const result = await customFieldService.validateFieldValue(req.params.id, req.body.value);
  res.json({
    success: true,
    data: result
  });
}));

/**
 * @route   GET /api/custom-fields/search
 * @desc    البحث في الحقول المخصصة
 * @access  Private
 */
router.get('/search', authMiddleware, asyncHandler(async (req, res) => {
  const { q } = req.query;
  if (!q) {
    return res.status(400).json({
      success: false,
      message: 'يجب تحديد مصطلح البحث'
    });
  }
  
  const fields = await customFieldService.searchFields(q);
  res.json({
    success: true,
    count: fields.length,
    data: fields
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