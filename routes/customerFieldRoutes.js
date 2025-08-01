import express from 'express';
import asyncHandler from 'express-async-handler';
import Customer from '../models/customerModel.js';
import CustomField from '../models/customFieldModel.js';

const router = express.Router();

/**
 * @route   GET /api/customers/:psid/custom-fields
 * @desc    جلب قيم الحقول المخصصة للعميل
 * @access  Private
 */
router.get('/:psid/custom-fields', asyncHandler(async (req, res) => {
  const { psid } = req.params;
  console.log(`📝 محاولة جلب الحقول المخصصة للعميل ${psid}`);

  try {
    // التحقق من وجود العميل
    const customer = await Customer.findOne({ psid });
    if (!customer) {
      console.log(`❌ العميل ${psid} غير موجود في قاعدة البيانات`);
      res.status(404);
      throw new Error('العميل غير موجود');
    }

    console.log(`✅ تم العثور على العميل ${psid}`);
    console.log('📊 الحقول المخصصة:', customer.fieldAnswers || []);

    // إرجاع الحقول المخصصة للعميل
    res.json({
      success: true,
      data: customer.fieldAnswers || []
    });
  } catch (error) {
    console.error(`❌ خطأ في جلب الحقول المخصصة للعميل ${psid}:`, error);
    throw error;
  }
}));

/**
 * @route   POST /api/customers/:psid/custom-fields
 * @desc    حفظ قيمة حقل مخصص للعميل
 * @access  Private
 */
router.post('/:psid/custom-fields', asyncHandler(async (req, res) => {
  const { psid } = req.params;
  const { fieldId, value } = req.body;
  console.log(`📝 محاولة حفظ قيمة حقل مخصص للعميل ${psid}`, { fieldId, value });

  try {
    // التحقق من المدخلات
    if (!fieldId || value === undefined) {
      console.log('❌ البيانات المدخلة غير مكتملة');
      res.status(400);
      throw new Error('معرف الحقل وقيمته مطلوبان');
    }

    // التحقق من وجود العميل
    const customer = await Customer.findOne({ psid });
    if (!customer) {
      console.log(`❌ العميل ${psid} غير موجود في قاعدة البيانات`);
      res.status(404);
      throw new Error('العميل غير موجود');
    }

    // التحقق من وجود الحقل المخصص
    const customField = await CustomField.findById(fieldId);
    if (!customField) {
      console.log(`❌ الحقل المخصص ${fieldId} غير موجود`);
      res.status(404);
      throw new Error('الحقل المخصص غير موجود');
    }

    console.log(`✅ تم العثور على الحقل المخصص: ${customField.name}`);

    // التحقق من صحة القيمة
    const validation = customField.validateValue(value);
    if (!validation.isValid) {
      console.log('❌ القيمة المدخلة غير صالحة:', validation.error);
      res.status(400);
      throw new Error(validation.error || 'قيمة غير صالحة للحقل');
    }

    // البحث عن الحقل إما بواسطة questionId أو variable
    const fieldAnswerIndex = customer.fieldAnswers.findIndex(
      answer => 
        (answer.questionId && answer.questionId.toString() === fieldId) || 
        (answer.variable === customField.variable)
    );

    if (fieldAnswerIndex > -1) {
      // تحديث قيمة موجودة
      console.log('📝 تحديث قيمة حقل موجود');
      customer.fieldAnswers[fieldAnswerIndex].answer = value;
      customer.fieldAnswers[fieldAnswerIndex].answeredAt = new Date();
      // تحديث questionId و variable للتأكد من صحة البيانات
      customer.fieldAnswers[fieldAnswerIndex].questionId = fieldId;
      customer.fieldAnswers[fieldAnswerIndex].variable = customField.variable;
    } else {
      // إضافة قيمة جديدة
      console.log('📝 إضافة قيمة حقل جديد');
      customer.fieldAnswers.push({
        questionId: fieldId,
        variable: customField.variable,
        answer: value,
        answeredAt: new Date()
      });
    }

    // حفظ التغييرات
    await customer.save();
    console.log('✅ تم حفظ التغييرات بنجاح');

    // زيادة عداد استخدام الحقل
    await customField.incrementUsage();
    console.log(`📊 تم زيادة عداد استخدام الحقل ${customField.name}`);

    res.json({
      success: true,
      message: 'تم حفظ قيمة الحقل بنجاح',
      data: customer.fieldAnswers
    });
  } catch (error) {
    console.error(`❌ خطأ في حفظ قيمة الحقل المخصص للعميل ${psid}:`, error);
    throw error;
  }
}));

export default router; 