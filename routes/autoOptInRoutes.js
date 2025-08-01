import express from 'express';
import AutoOptInSettings from '../models/autoOptInSettingsModel.js';
import MarketingTemplate from '../models/marketingTemplateModel.js';
import { processIncomingMessage } from '../services/autoOptInService.js';

const router = express.Router();

/**
 * @route   GET /api/auto-optin/settings
 * @desc    جلب إعدادات الاشتراك التلقائي
 * @access  Public
 */
router.get('/settings', async (req, res) => {
  try {
    const settings = await AutoOptInSettings.getSingletonSettings();
    
    res.status(200).json({
      success: true,
      message: 'تم استرجاع إعدادات الاشتراك التلقائي بنجاح',
      data: settings
    });
  } catch (error) {
    console.error('❌ خطأ في جلب إعدادات الاشتراك التلقائي:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب إعدادات الاشتراك التلقائي',
      error: error.message
    });
  }
});

/**
 * @route   PUT /api/auto-optin/settings
 * @desc    تحديث إعدادات الاشتراك التلقائي
 * @access  Public
 */
router.put('/settings', async (req, res) => {
  try {
    const { 
      isEnabled, 
      delaySeconds, 
      useRandomDelay, 
      randomDelayMin, 
      randomDelayMax, 
      templateId,
      confirmationMessage 
    } = req.body;
    
    // التحقق من صحة البيانات
    if (delaySeconds !== undefined && (delaySeconds < 10)) {
      return res.status(400).json({
        success: false,
        message: 'وقت التأخير يجب أن يكون 10 ثانية على الأقل'
      });
    }
    
    if (useRandomDelay !== undefined) {
      if (randomDelayMin !== undefined && (randomDelayMin < 10)) {
        return res.status(400).json({
          success: false,
          message: 'الحد الأدنى للتأخير العشوائي يجب أن يكون 10 ثانية على الأقل'
        });
      }
      
      if (randomDelayMax !== undefined && randomDelayMin !== undefined && randomDelayMax <= randomDelayMin) {
        return res.status(400).json({
          success: false,
          message: 'الحد الأقصى للتأخير العشوائي يجب أن يكون أكبر من الحد الأدنى'
        });
      }
    }
    
    // التحقق من وجود قالب إذا تم تحديد معرف
    if (templateId) {
      const templateExists = await MarketingTemplate.findById(templateId);
      if (!templateExists) {
        return res.status(404).json({
          success: false,
          message: 'لم يتم العثور على قالب التسويق المحدد'
        });
      }
    }
    
    // الحصول على الإعدادات الحالية وتحديثها
    const settings = await AutoOptInSettings.getSingletonSettings();
    
    // تحديث الحقول فقط إذا تم تمريرها
    if (isEnabled !== undefined) settings.isEnabled = isEnabled;
    if (delaySeconds !== undefined) settings.delaySeconds = delaySeconds;
    if (useRandomDelay !== undefined) settings.useRandomDelay = useRandomDelay;
    if (randomDelayMin !== undefined) settings.randomDelayMin = randomDelayMin;
    if (randomDelayMax !== undefined) settings.randomDelayMax = randomDelayMax;
    if (templateId !== undefined) settings.templateId = templateId;
    if (confirmationMessage !== undefined) settings.confirmationMessage = confirmationMessage;
    
    // حفظ التغييرات
    await settings.save();
    
    res.status(200).json({
      success: true,
      message: 'تم تحديث إعدادات الاشتراك التلقائي بنجاح',
      data: settings
    });
  } catch (error) {
    console.error('❌ خطأ في تحديث إعدادات الاشتراك التلقائي:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء تحديث إعدادات الاشتراك التلقائي',
      error: error.message
    });
  }
});

/**
 * @route   POST /api/auto-optin/process-message
 * @desc    معالجة رسالة واردة وجدولة طلب اشتراك تلقائي إذا كان مناسباً
 * @access  Public
 */
router.post('/process-message', async (req, res) => {
  try {
    const { psid, message } = req.body;
    
    if (!psid) {
      return res.status(400).json({
        success: false,
        message: 'يجب توفير معرف المستخدم (PSID)'
      });
    }
    
    await processIncomingMessage({ id: psid, message });
    
    res.status(200).json({
      success: true,
      message: 'تمت معالجة الرسالة بنجاح وجدولة طلب الاشتراك إذا كان مناسباً'
    });
  } catch (error) {
    console.error('❌ خطأ في معالجة الرسالة:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء معالجة الرسالة',
      error: error.message
    });
  }
});

export default router; 