import express from 'express';
import RedisSettings from '../models/redisSettingsModel.js';
import QueueService from '../services/queueService.js';

const router = express.Router();

/**
 * @route   GET /api/redis/settings
 * @desc    جلب إعدادات Redis
 * @access  Public
 */
router.get('/settings', async (req, res) => {
  try {
    const settings = await RedisSettings.getSingletonSettings();
    
    res.status(200).json({
      success: true,
      message: 'تم استرجاع إعدادات Redis بنجاح',
      data: settings
    });
  } catch (error) {
    console.error('❌ خطأ في جلب إعدادات Redis:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب إعدادات Redis',
      error: error.message
    });
  }
});

/**
 * @route   PUT /api/redis/settings
 * @desc    تحديث إعدادات Redis
 * @access  Public
 */
router.put('/settings', async (req, res) => {
  try {
    const { isEnabled } = req.body;
    
    if (isEnabled === undefined) {
      return res.status(400).json({
        success: false,
        message: 'يجب توفير قيمة isEnabled'
      });
    }
    
    // الحصول على الإعدادات الحالية وتحديثها
    const settings = await RedisSettings.getSingletonSettings();
    
    // التحقق مما إذا كان هناك تغيير في الحالة
    const stateChanged = settings.isEnabled !== isEnabled;
    
    // تحديث الحالة
    settings.isEnabled = isEnabled;
    await settings.save();
    
    // إذا تم تغيير الحالة، قم بإعادة تهيئة خدمة القائمة
    if (stateChanged) {
      if (isEnabled) {
        // محاولة إعادة الاتصال بـ Redis
        await QueueService.reconnect();
      } else {
        // إيقاف الاتصال بـ Redis
        await QueueService.disconnect();
      }
    }
    
    res.status(200).json({
      success: true,
      message: `تم ${isEnabled ? 'تفعيل' : 'تعطيل'} خدمة Redis بنجاح`,
      data: settings
    });
  } catch (error) {
    console.error('❌ خطأ في تحديث إعدادات Redis:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء تحديث إعدادات Redis',
      error: error.message
    });
  }
});

/**
 * @route   GET /api/redis/status
 * @desc    الحصول على حالة Redis
 * @access  Public
 */
router.get('/status', async (req, res) => {
  try {
    const settings = await RedisSettings.getSingletonSettings();
    const queueStatus = await QueueService.getQueueStatus();
    
    res.status(200).json({
      success: true,
      message: 'تم استرجاع حالة Redis بنجاح',
      data: {
        isEnabled: settings.isEnabled,
        stats: settings.stats,
        queue: queueStatus
      }
    });
  } catch (error) {
    console.error('❌ خطأ في جلب حالة Redis:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب حالة Redis',
      error: error.message
    });
  }
});

export default router; 