import express from 'express';
import multer from 'multer';
import AutoReminderSettings from '../models/autoReminderSettingsModel.js';
import autoReminderService from '../services/autoReminderService.js';
import { upload, processImage } from '../middleware/cloudinaryUploadMiddleware.js';
import cloudinary from '../config/cloudinary.js';
import * as logger from '../utils/logger.js';
import facebookService from '../services/facebookService.js';

const router = express.Router();

/**
 * @route   GET /api/facebook/auto-reminder-settings
 * @desc    جلب إعدادات الرسائل التذكيرية التلقائية
 * @access  Public
 */
router.get('/auto-reminder-settings', async (req, res) => {
  try {
    const settings = await AutoReminderSettings.getSingletonSettings();
    const stats = await autoReminderService.getReminderStats();
    
    res.status(200).json({
      success: true,
      settings: {
        enabled: settings.enabled,
        delaySeconds: settings.delaySeconds,
        message: settings.message,
        mediaType: settings.mediaType,
        mediaUrl: settings.mediaUrl
      },
      stats
    });
  } catch (error) {
    logger.error('❌ خطأ في جلب إعدادات الرسائل التذكيرية التلقائية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب إعدادات الرسائل التذكيرية التلقائية',
      error: error.message
    });
  }
});

/**
 * @route   POST /api/facebook/auto-reminder-settings
 * @desc    تحديث إعدادات الرسائل التذكيرية التلقائية
 * @access  Public
 */
router.post('/auto-reminder-settings', async (req, res) => {
  try {
    const { enabled, delaySeconds, message, mediaType, mediaUrl } = req.body;
    
    // التحقق من صحة البيانات
    if (delaySeconds !== undefined && (delaySeconds < 30 || delaySeconds > 86400)) {
      return res.status(400).json({
        success: false,
        message: 'يجب أن تكون فترة التأخير بين 30 ثانية و 24 ساعة (86400 ثانية)'
      });
    }
    
    if (message !== undefined && message.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'يجب إدخال نص الرسالة التذكيرية'
      });
    }
    
    if (mediaType && !['none', 'image', 'video'].includes(mediaType)) {
      return res.status(400).json({
        success: false,
        message: 'نوع الوسائط غير صالح. يجب أن يكون none أو image أو video'
      });
    }
    
    if (mediaType && mediaType !== 'none' && (!mediaUrl || mediaUrl.trim() === '')) {
      return res.status(400).json({
        success: false,
        message: 'يجب توفير رابط للوسائط المرفقة'
      });
    }
    
    // تحديث الإعدادات
    const settings = await AutoReminderSettings.getSingletonSettings();
    
    if (enabled !== undefined) settings.enabled = enabled;
    if (delaySeconds !== undefined) settings.delaySeconds = delaySeconds;
    if (message !== undefined) settings.message = message;
    if (mediaType !== undefined) settings.mediaType = mediaType;
    if (mediaUrl !== undefined) settings.mediaUrl = mediaUrl;
    
    settings.updatedAt = new Date();
    await settings.save();
    
    // جلب الإحصائيات المحدثة
    const stats = await autoReminderService.getReminderStats();
    
    res.status(200).json({
      success: true,
      message: 'تم تحديث إعدادات الرسائل التذكيرية التلقائية بنجاح',
      settings: {
        enabled: settings.enabled,
        delaySeconds: settings.delaySeconds,
        message: settings.message,
        mediaType: settings.mediaType,
        mediaUrl: settings.mediaUrl
      },
      stats
    });
  } catch (error) {
    logger.error('❌ خطأ في تحديث إعدادات الرسائل التذكيرية التلقائية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء تحديث إعدادات الرسائل التذكيرية التلقائية',
      error: error.message
    });
  }
});

/**
 * @route   POST /api/facebook/toggle-auto-reminder
 * @desc    تفعيل/تعطيل ميزة الرسائل التذكيرية التلقائية
 * @access  Public
 */
router.post('/toggle-auto-reminder', async (req, res) => {
  try {
    const { enabled } = req.body;
    
    if (enabled === undefined) {
      return res.status(400).json({
        success: false,
        message: 'يجب تحديد حالة التفعيل (enabled)'
      });
    }
    
    const settings = await AutoReminderSettings.getSingletonSettings();
    settings.enabled = enabled;
    settings.updatedAt = new Date();
    await settings.save();
    
    logger.info(`تم ${enabled ? 'تفعيل' : 'تعطيل'} ميزة الرسائل التذكيرية التلقائية`);
    
    res.status(200).json({
      success: true,
      message: `تم ${enabled ? 'تفعيل' : 'تعطيل'} ميزة الرسائل التذكيرية التلقائية بنجاح`,
      enabled
    });
  } catch (error) {
    logger.error('❌ خطأ في تفعيل/تعطيل ميزة الرسائل التذكيرية التلقائية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء تفعيل/تعطيل ميزة الرسائل التذكيرية التلقائية',
      error: error.message
    });
  }
});

/**
 * @route   POST /api/facebook/auto-reminder-media
 * @desc    رفع وسائط للرسائل التذكيرية التلقائية
 * @access  Public
 */
router.post('/auto-reminder-media', upload.single('media'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ 
        success: false, 
        message: 'لم يتم تحديد ملف للرفع' 
      });
    }

    logger.info("🔄 بدء رفع وسائط للرسائل التذكيرية...");
    
    // تحديد نوع الوسائط
    let mediaType = 'image';
    if (req.file.mimetype.startsWith('video/')) {
      mediaType = 'video';
    }
    
    // معالجة الملف ورفعه إلى Cloudinary
    const result = await processImage(req.file);
    logger.info(`✅ تم رفع الوسائط (${mediaType}) بنجاح: ${result.url}`);
    
    // تحديث إعدادات التذكير التلقائي
    const settings = await AutoReminderSettings.getSingletonSettings();
    
    // إذا كان هناك وسائط سابقة من نوع مختلف، نقوم بحذفها
    if (settings.mediaUrl && settings.mediaUrl !== result.url) {
      try {
        const publicId = settings.mediaUrl.split('/').pop().split('.')[0];
        if (publicId) {
          await cloudinary.uploader.destroy(publicId, { resource_type: settings.mediaType === 'video' ? 'video' : 'image' });
          logger.info(`✅ تم حذف الوسائط السابقة: ${publicId}`);
        }
      } catch (deleteError) {
        logger.warn(`⚠️ لم يتم حذف الوسائط السابقة: ${deleteError.message}`);
      }
    }
    
    settings.mediaType = mediaType;
    settings.mediaUrl = result.url;
    settings.updatedAt = new Date();
    await settings.save();
    
    res.status(200).json({
      success: true,
      message: `تم رفع ${mediaType === 'image' ? 'الصورة' : 'الفيديو'} بنجاح وتحديث إعدادات التذكير`,
      mediaType,
      mediaUrl: result.url
    });
  } catch (error) {
    logger.error('❌ خطأ في رفع وسائط للرسائل التذكيرية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء رفع وسائط للرسائل التذكيرية',
      error: error.message
    });
  }
});

/**
 * @route   DELETE /api/facebook/auto-reminder-media
 * @desc    حذف الوسائط من الرسائل التذكيرية التلقائية
 * @access  Public
 */
router.delete('/auto-reminder-media', async (req, res) => {
  try {
    const settings = await AutoReminderSettings.getSingletonSettings();
    
    // إذا كانت هناك وسائط، نقوم بحذفها من Cloudinary
    if (settings.mediaUrl && settings.mediaType !== 'none') {
      try {
        const publicId = settings.mediaUrl.split('/').pop().split('.')[0];
        if (publicId) {
          await cloudinary.uploader.destroy(publicId, { resource_type: settings.mediaType === 'video' ? 'video' : 'image' });
          logger.info(`✅ تم حذف الوسائط: ${publicId}`);
        }
      } catch (deleteError) {
        logger.warn(`⚠️ لم يتم حذف الوسائط: ${deleteError.message}`);
      }
    }
    
    // إعادة تعيين إعدادات الوسائط
    settings.mediaType = 'none';
    settings.mediaUrl = '';
    settings.updatedAt = new Date();
    await settings.save();
    
    res.status(200).json({
      success: true,
      message: 'تم حذف الوسائط من إعدادات الرسائل التذكيرية بنجاح'
    });
  } catch (error) {
    logger.error('❌ خطأ في حذف وسائط الرسائل التذكيرية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء حذف وسائط الرسائل التذكيرية',
      error: error.message
    });
  }
});

/**
 * @route   GET /api/facebook/auto-reminder-stats
 * @desc    جلب إحصائيات الرسائل التذكيرية التلقائية
 * @access  Public
 */
router.get('/auto-reminder-stats', async (req, res) => {
  try {
    const stats = await autoReminderService.getReminderStats();
    
    res.status(200).json({
      success: true,
      stats
    });
  } catch (error) {
    logger.error('❌ خطأ في جلب إحصائيات الرسائل التذكيرية التلقائية:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب إحصائيات الرسائل التذكيرية التلقائية',
      error: error.message
    });
  }
});

/**
 * @route   POST /api/facebook/test-send-reminder/:psid
 * @desc    اختبار إرسال رسالة تذكير مع وسائط للعميل
 * @access  Public
 */
router.post('/test-send-reminder/:psid', async (req, res) => {
  try {
    const { psid } = req.params;
    const { message, mediaType, mediaUrl } = req.body;
    
    if (!psid) {
      return res.status(400).json({
        success: false,
        message: 'يجب تحديد معرف PSID للعميل'
      });
    }
    
    // معلومات اختبارية
    const testOptInRequestId = 'test-' + Date.now();
    
    // إرسال رسالة تذكير للعميل مع الوسائط
    try {
      // إرسال النص أولاً
      await facebookService.sendTextMessage(psid, message || 'هذه رسالة تذكير اختبارية');
      
      // إرسال الوسائط إذا كانت موجودة
      if (mediaType && mediaUrl && mediaType !== 'none') {
        // تأخير بسيط بين الرسالة النصية والوسائط
        await new Promise(resolve => setTimeout(resolve, 500));
        
        if (mediaType === 'image') {
          await facebookService.sendImageMessage(psid, mediaUrl);
        } else if (mediaType === 'video') {
          await facebookService.sendVideoMessage(psid, mediaUrl);
        }
      }
      
      res.status(200).json({
        success: true,
        message: 'تم إرسال رسالة التذكير الاختبارية بنجاح',
        details: {
          psid,
          textMessage: message || 'هذه رسالة تذكير اختبارية',
          mediaType: mediaType || 'none',
          mediaUrl: mediaUrl || ''
        }
      });
    } catch (sendError) {
      logger.error('❌ خطأ في إرسال رسالة التذكير الاختبارية:', sendError);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء إرسال رسالة التذكير الاختبارية',
        error: sendError.message
      });
    }
  } catch (error) {
    logger.error('❌ خطأ في اختبار إرسال التذكير:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء اختبار إرسال التذكير',
      error: error.message
    });
  }
});

export default router; 