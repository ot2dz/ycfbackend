import Customer from '../models/customerModel.js';
import AutoReminderSettings from '../models/autoReminderSettingsModel.js';
import facebookService from './facebookService.js';
import * as logger from '../utils/logger.js';

// قائمة مؤقتة للعملاء قيد الانتظار للرسائل التذكيرية
// Key: PSID, Value: { timestamp, optInRequestId }
const pendingReminders = new Map();

/**
 * معالجة طلبات الاشتراك المرسلة للعميل وإضافة تذكير إذا كان مناسباً
 * @param {string} psid معرف المستخدم
 * @param {string} optInRequestId معرف طلب الاشتراك
 */
export const scheduleOptInReminder = async (psid, optInRequestId) => {
  try {
    // التحقق من أن المستخدم ليس الصفحة نفسها
    const PAGE_ID = process.env.PAGE_ID;
    if (psid === PAGE_ID) {
      logger.warn(`⛔ محاولة جدولة تذكير للصفحة نفسها (PAGE_ID: ${PAGE_ID}). تم منع العملية.`);
      return;
    }
    
    // جلب إعدادات الرسائل التذكيرية
    const settings = await AutoReminderSettings.getSingletonSettings();
    
    // إذا كانت الميزة معطلة، لا نفعل شيئاً
    if (!settings.enabled) {
      logger.info(`التذكير التلقائي معطل. لم تتم جدولة تذكير للعميل ${psid}`);
      return;
    }
    
    // جلب معلومات العميل
    const customer = await Customer.findOne({ psid });
    if (!customer) {
      logger.warn(`لم يتم العثور على العميل ${psid} لجدولة التذكير`);
      return;
    }
    
    // إذا كان العميل قد اشترك بالفعل، لا نرسل تذكير
    if (customer.marketing_opt_in_status === 'OPTED_IN') {
      logger.info(`العميل ${psid} مشترك بالفعل. لا حاجة للتذكير`);
      return;
    }
    
    // حساب التوقيت للتذكير (بالثواني بدلاً من الدقائق)
    const delayMs = settings.delaySeconds * 1000;
    const reminderTime = new Date(Date.now() + delayMs);
    
    // إضافة العميل لقائمة الانتظار
    pendingReminders.set(psid, {
      timestamp: reminderTime.getTime(),
      optInRequestId
    });
    
    // تحديث إحصائيات الرسائل المعلقة
    await AutoReminderSettings.findOneAndUpdate(
      { isDefault: true },
      { $inc: { 'stats.pending': 1 } }
    );
    
    logger.info(`تمت جدولة تذكير للعميل ${psid} في ${reminderTime.toISOString()}`);
    
    // جدولة التذكير بعد التأخير المحدد
    setTimeout(() => sendReminderMessage(psid, optInRequestId), delayMs);
    
  } catch (error) {
    logger.error(`خطأ في جدولة التذكير للعميل ${psid}:`, error);
  }
};

/**
 * حذف عميل من قائمة انتظار الرسائل التذكيرية وتحديث الإحصائيات
 * @param {string} psid معرف المستخدم
 */
const removePendingReminder = async (psid) => {
  if (pendingReminders.has(psid)) {
    pendingReminders.delete(psid);
    
    // تحديث إحصائيات الرسائل المعلقة
    await AutoReminderSettings.findOneAndUpdate(
      { isDefault: true },
      { $inc: { 'stats.pending': -1 } }
    );
    
    logger.info(`تم حذف العميل ${psid} من قائمة انتظار الرسائل التذكيرية`);
  }
};

/**
 * إرسال رسالة تذكير للعميل
 * @param {string} psid معرف المستخدم
 * @param {string} optInRequestId معرف طلب الاشتراك
 */
export const sendReminderMessage = async (psid, optInRequestId) => {
  try {
    // التحقق من أن المستخدم ليس الصفحة نفسها
    const PAGE_ID = process.env.PAGE_ID;
    if (psid === PAGE_ID) {
      logger.warn(`⛔ محاولة إرسال تذكير للصفحة نفسها (PAGE_ID: ${PAGE_ID}). تم منع العملية.`);
      return;
    }
    
    // التحقق من أن العميل ما زال في قائمة الانتظار
    if (!pendingReminders.has(psid)) {
      logger.info(`العميل ${psid} غير موجود في قائمة الانتظار للتذكير`);
      return;
    }
    
    // جلب معلومات العميل
    const customer = await Customer.findOne({ psid });
    if (!customer) {
      logger.warn(`لم يتم العثور على العميل ${psid} لإرسال التذكير`);
      removePendingReminder(psid);
      return;
    }
    
    // إذا كان العميل قد اشترك بالفعل، لا نرسل تذكير
    if (customer.marketing_opt_in_status === 'OPTED_IN') {
      logger.info(`العميل ${customer.name || psid} أصبح مشتركاً بالفعل. تم إلغاء التذكير`);
      removePendingReminder(psid);
      return;
    }
    
    // جلب إعدادات الرسائل التذكيرية
    const settings = await AutoReminderSettings.getSingletonSettings();
    
    // إذا تم تعطيل الميزة في هذه الأثناء، لا نرسل التذكير
    if (!settings.enabled) {
      logger.info(`التذكير التلقائي معطل. تم إلغاء التذكير للعميل ${psid}`);
      removePendingReminder(psid);
      return;
    }
    
    // تجهيز الرسالة مع تخصيص اسم العميل إن وجد
    let reminderMessage = settings.message;
    if (customer.name) {
      reminderMessage = reminderMessage.replace(/{name}/g, customer.name);
    }
    
    // إرسال الرسالة التذكيرية
    try {
      // تسجيل بداية عملية الإرسال
      logger.info(`🔔 بدء إرسال رسالة تذكير للعميل ${customer.name || psid} (طلب رقم: ${optInRequestId})`);
      
      // خيارات الرسالة للتمييز عن رسائل المستخدم العادية
      const messageOptions = {
        app_id: process.env.FB_APP_ID,
        tag: 'ACCOUNT_UPDATE', // استخدام وسم مناسب للتذكيرات
        metadata: 'AUTO_REMINDER_MESSAGE'
      };
      
      // إرسال رسالة التذكير النصية
      await facebookService.sendTextMessage(psid, reminderMessage, messageOptions);
      logger.info(`تم إرسال نص الرسالة التذكيرية للعميل ${customer.name || psid}`);
      
      // ثم نرسل الوسائط إذا كانت موجودة
      if (settings.mediaType !== 'none' && settings.mediaUrl) {
        // نضع تأخير صغير بين الرسالة النصية والوسائط
        await new Promise(resolve => setTimeout(resolve, 500));
        
        if (settings.mediaType === 'image') {
          await facebookService.sendImageMessage(psid, settings.mediaUrl, null, messageOptions);
          logger.info(`تم إرسال صورة الرسالة التذكيرية للعميل ${customer.name || psid}`);
        } else if (settings.mediaType === 'video') {
          await facebookService.sendVideoMessage(psid, settings.mediaUrl, null, messageOptions);
          logger.info(`تم إرسال فيديو الرسالة التذكيرية للعميل ${customer.name || psid}`);
        }
      }
      
      // تحديث الإحصائيات
      await AutoReminderSettings.incrementSentCount();
      
      // حذف العميل من قائمة الانتظار
      removePendingReminder(psid);
      
      logger.info(`🎯 تم إكمال إرسال الرسالة التذكيرية للعميل ${customer.name || psid}`);
    } catch (sendError) {
      logger.error(`❌ خطأ في إرسال الرسالة التذكيرية للعميل ${psid}:`, sendError);
      removePendingReminder(psid);
      throw sendError;
    }
    
  } catch (error) {
    logger.error(`❌ خطأ في إرسال التذكير للعميل ${psid}:`, error);
    removePendingReminder(psid);
  }
};

/**
 * معالجة تحويل العميل إلى مشترك بعد إرسال التذكير
 * @param {string} psid معرف المستخدم
 * @param {string} optInRequestId معرف طلب الاشتراك
 * @returns {Promise<boolean>} نجاح العملية
 */
export const handleOptInConversion = async (psid, optInRequestId) => {
  try {
    // التحقق من أن العميل كان في قائمة انتظار الرسائل التذكيرية
    // ومن أن طلب الاشتراك هو نفسه الذي تم تذكيره به
    const pendingReminder = pendingReminders.get(psid);
    
    if (pendingReminder && pendingReminder.optInRequestId === optInRequestId) {
      logger.info(`تحويل ناجح للعميل ${psid} بعد إرسال التذكير`);
      
      // زيادة عدد التحويلات الناجحة
      await AutoReminderSettings.incrementConversionCount();
      
      // حذف العميل من قائمة الانتظار
      removePendingReminder(psid);
      
      return true;
    } else {
      logger.info(`العميل ${psid} اشترك ولكن ليس من خلال التذكير التلقائي`);
      return false;
    }
  } catch (error) {
    logger.error(`خطأ في معالجة اشتراك العميل ${psid} بعد التذكير:`, error);
    return false;
  }
};

/**
 * جلب إحصائيات الرسائل التذكيرية الحالية
 * @returns {Object} إحصائيات الرسائل التذكيرية
 */
export const getReminderStats = async () => {
  try {
    const settings = await AutoReminderSettings.getSingletonSettings();
    return settings.stats;
  } catch (error) {
    logger.error('خطأ في جلب إحصائيات الرسائل التذكيرية:', error);
    return { sent: 0, conversions: 0, pending: 0 };
  }
};

export default {
  scheduleOptInReminder,
  sendReminderMessage,
  handleOptInConversion,
  getReminderStats
}; 