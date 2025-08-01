import Queue from 'bull';
import facebookService from './facebookService.js';
import keywordService from './keywordService.js';
import RedisSettings from '../models/redisSettingsModel.js';
import * as dotenv from 'dotenv';

dotenv.config();

// تحسين استخدام متغيرات البيئة للاتصال بـ Upstash Redis
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// خيارات متقدمة للاتصال بـ Redis
const connectionOptions = {
  redis: {
    tls: {
      rejectUnauthorized: false, // ضروري للاتصال الآمن مع Upstash
      requestCert: true
    },
    maxRetriesPerRequest: 3,
    enableReadyCheck: false,
    connectTimeout: 30000, // زيادة مدة انتظار الاتصال
    retryStrategy: (times) => {
      // استراتيجية إعادة المحاولة: 2^times * 1000 milliseconds
      return Math.min(Math.exp(times) * 1000, 30000); // الحد الأقصى 30 ثانية
    }
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1000
    },
    removeOnComplete: true,
    removeOnFail: false
  }
};

// إنشاء قائمة انتظار للرسائل مع خيارات متقدمة
let messageQueue = null;
let isConnected = false;
let isRedisEnabled = true; // قيمة افتراضية، سيتم تحديثها لاحقاً

// التحقق من الاتصال عند بدء التشغيل
(async function initializeQueueService() {
  try {
    // التحقق من إعدادات Redis أولاً
    const redisSettings = await RedisSettings.getSingletonSettings();
    isRedisEnabled = redisSettings.isEnabled;
    
    if (!isRedisEnabled) {
      console.log('⚠️ خدمة Redis معطلة حسب الإعدادات');
      return;
    }
    
    // إنشاء اتصال Redis إذا كان مفعل
    await createQueueConnection();
  } catch (error) {
    console.error('❌ خطأ في تهيئة خدمة الطابور:', error);
    console.log('🔄 جاري استخدام وضع المعالجة المباشرة...');
  }
})();

// إنشاء اتصال بـ Redis وتهيئة الطابور
async function createQueueConnection() {
  try {
    messageQueue = new Queue('facebook-messages', REDIS_URL, connectionOptions);
    
    // التحقق من الاتصال
    const client = messageQueue.client;
    await client.ping();
    console.log(`✅ تم الاتصال بنجاح بـ Upstash Redis`);
    isConnected = true;
    
    // تحديث إحصائيات الاتصال
    await RedisSettings.updateConnectionStats(true);
    
    // إعداد المعالج
    setupQueueProcessor();
    
    // إعداد مستمعي الأحداث
    setupQueueEventListeners();
    
    // طباعة حالة الطابور الأولية
    const counts = await getQueueCounts();
    
    return true;
  } catch (error) {
    console.error('❌ فشل الاتصال بـ Upstash Redis:', error);
    console.log('🔄 جاري استخدام وضع المعالجة المباشرة...');
    
    // تحديث إحصائيات الاتصال
    await RedisSettings.updateConnectionStats(false);
    
    isConnected = false;
    return false;
  }
}

// إعداد معالج الطابور
function setupQueueProcessor() {
  if (!messageQueue) return;
  
  // معالج لإرسال الرسائل
  messageQueue.process(async (job) => {
    const { recipientId, keyword, responses } = job.data;
    job.progress(10);
    
    try {
      console.log(`🔄 معالجة رسالة للمستخدم: ${recipientId} - الكلمة المفتاحية: ${keyword}`);
      
      // إرسال كل استجابة بالتتابع
      for (let i = 0; i < responses.length; i++) {
        const response = responses[i];
        
        // حساب وتحديث التقدم
        const progress = 10 + Math.floor((i / responses.length) * 90);
        job.progress(progress);
        
        // إرسال الرد (نص أو وسائط) باستخدام خدمة فيسبوك
        if (response.mediaType === 'none') {
          await facebookService.sendTextMessage(recipientId, response.text);
        } else if (response.mediaType === 'image') {
          await facebookService.sendImageMessage(recipientId, response.mediaUrl, response.text);
        } else if (response.mediaType === 'multiple_images') {
          // أولاً أرسل النص
          if (response.text) {
            await facebookService.sendTextMessage(recipientId, response.text);
          }
          
          // ثم أرسل كل صورة على حدة
          for (const url of response.mediaUrls) {
            await facebookService.sendImageMessage(recipientId, url);
            // تأخير بسيط بين إرسال الصور
            await new Promise(resolve => setTimeout(resolve, 500));
          }
        } else if (response.mediaType === 'video') {
          await facebookService.sendVideoMessage(recipientId, response.mediaUrl, response.text);
        } else if (response.mediaType === 'audio') {
          await facebookService.sendAudioMessage(recipientId, response.mediaUrl, response.text);
        }
        
        // تأخير بين الرسائل
        if (i < responses.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      
      console.log(`✅ تم إرسال جميع الردود بنجاح للمستخدم: ${recipientId}`);
      return { status: 'success', recipientId };
    } catch (error) {
      console.error(`❌ خطأ في إرسال الرسالة للمستخدم: ${recipientId}`, error);
      throw new Error(`فشل إرسال الرسالة: ${error.message}`);
    }
  });
}

// إعداد مستمعي الأحداث
function setupQueueEventListeners() {
  if (!messageQueue) return;
  
  // معالجة أخطاء الطابور
  messageQueue.on('error', (error) => {
    console.error('❌ خطأ في قائمة الانتظار:', error);
    // تسجيل الخطأ ومحاولة إعادة الاتصال
    if (error.code === 'ECONNRESET' || error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
      console.log('⚠️ فقدان الاتصال بـ Redis. سيتم محاولة إعادة الاتصال تلقائيًا...');
    }
  });

  // مستمعي الأحداث
  messageQueue.on('completed', (job) => {
    console.log(`✅ اكتملت المهمة ${job.id} للمستخدم: ${job.data.recipientId}`);
  });

  messageQueue.on('failed', (job, err) => {
    console.error(`❌ فشلت المهمة ${job.id} للمستخدم: ${job.data.recipientId}`, err);
    // يمكن إضافة منطق إعادة المحاولة هنا
  });

  messageQueue.on('stalled', (job) => {
    console.warn(`⚠️ المهمة ${job.id} متوقفة`);
  });
}

// وظيفة مساعدة للحصول على إحصائيات الطابور
async function getQueueCounts() {
  try {
    if (!messageQueue || !isConnected) {
      return {
        active: 0,
        waiting: 0,
        completed: 0,
        failed: 0,
        delayed: 0,
        total: 0,
        status: 'disconnected'
      };
    }
    
    const [active, waiting, completed, failed, delayed] = await Promise.all([
      messageQueue.getActiveCount(),
      messageQueue.getWaitingCount(),
      messageQueue.getCompletedCount(),
      messageQueue.getFailedCount(),
      messageQueue.getDelayedCount()
    ]);
    
    return {
      active,
      waiting,
      completed,
      failed,
      delayed,
      total: active + waiting + completed + failed + delayed,
      status: 'connected'
    };
  } catch (error) {
    console.error('❌ خطأ في الحصول على إحصائيات الطابور:', error);
    return { 
      error: error.message,
      status: 'error'
    };
  }
}

// إغلاق الاتصال بـ Redis
async function closeConnection() {
  if (messageQueue) {
    try {
      await messageQueue.close();
      messageQueue = null;
      isConnected = false;
      console.log('✅ تم إغلاق الاتصال بـ Redis بنجاح');
      return true;
    } catch (error) {
      console.error('❌ خطأ في إغلاق الاتصال بـ Redis:', error);
      return false;
    }
  }
  return true;
}

// إرسال الرسالة بشكل مباشر (في حالة عدم توفر Redis)
async function sendMessageDirectly(recipientId, responses) {
  try {
    for (const response of responses) {
      if (response.mediaType === 'none') {
        await facebookService.sendTextMessage(recipientId, response.text);
      } else if (response.mediaType === 'image') {
        await facebookService.sendImageMessage(recipientId, response.mediaUrl, response.text);
      } else if (response.mediaType === 'multiple_images') {
        if (response.text) {
          await facebookService.sendTextMessage(recipientId, response.text);
        }
        
        for (const url of response.mediaUrls) {
          await facebookService.sendImageMessage(recipientId, url);
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      } else if (response.mediaType === 'video') {
        await facebookService.sendVideoMessage(recipientId, response.mediaUrl, response.text);
      } else if (response.mediaType === 'audio') {
        await facebookService.sendAudioMessage(recipientId, response.mediaUrl, response.text);
      }
      // تأخير قصير بين الرسائل المباشرة
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    console.log(`✅ تم الإرسال المباشر بنجاح للمستخدم: ${recipientId}`);
    return { id: 'direct-' + Date.now(), recipientId };
  } catch (directError) {
    console.error(`❌ فشل الإرسال المباشر للمستخدم: ${recipientId}:`, directError);
    throw directError;
  }
}

// تصدير قائمة الانتظار
export default {
  // إضافة رسالة جديدة للطابور
  async addMessageToQueue(recipientId, keyword, responses) {
    try {
      // التحقق من إعدادات Redis قبل محاولة الإضافة للطابور
      const redisSettings = await RedisSettings.getSingletonSettings();
      
      // إذا كانت خدمة Redis معطلة، استخدم الإرسال المباشر
      if (!redisSettings.isEnabled || !isConnected || !messageQueue) {
        console.log(`⚠️ Redis معطل أو غير متصل. استخدام الإرسال المباشر للمستخدم: ${recipientId}`);
        return await sendMessageDirectly(recipientId, responses);
      }
      
      // إضافة الرسالة للطابور
      return await messageQueue.add({
        recipientId,
        keyword,
        responses,
        timestamp: new Date()
      });
    } catch (error) {
      console.error('❌ خطأ في إضافة رسالة للطابور:', error);
      // إرسال الرسالة مباشرة كخيار احتياطي
      console.log('⚠️ فشل إضافة الرسالة للطابور. محاولة الإرسال المباشر...');
      return await sendMessageDirectly(recipientId, responses);
    }
  },
  
  // الحصول على حالة الطابور
  async getQueueStatus() {
    const redisSettings = await RedisSettings.getSingletonSettings();
    const queueStatus = await getQueueCounts();
    
    return {
      isEnabled: redisSettings.isEnabled,
      isConnected,
      ...queueStatus
    };
  },

  // مسح المهام الفاشلة
  async clearFailedJobs() {
    try {
      if (!messageQueue || !isConnected) {
        return { 
          success: false, 
          message: 'Redis غير متصل أو معطل' 
        };
      }
      
      return await messageQueue.clean(0, 'failed');
    } catch (error) {
      console.error('❌ خطأ في مسح المهام الفاشلة:', error);
      return { error: error.message };
    }
  },
  
  // إعادة الاتصال بـ Redis
  async reconnect() {
    // إغلاق الاتصال الحالي إذا وجد
    await closeConnection();
    
    // تحديث الإعدادات للتأكد من أن Redis مفعل
    await RedisSettings.updateSettings({ isEnabled: true });
    isRedisEnabled = true;
    
    // محاولة إنشاء اتصال جديد
    return await createQueueConnection();
  },
  
  // قطع الاتصال بـ Redis
  async disconnect() {
    // تحديث الإعدادات
    await RedisSettings.updateSettings({ isEnabled: false });
    isRedisEnabled = false;
    
    // إغلاق الاتصال
    return await closeConnection();
  },
  
  // تصدير المتغيرات الداخلية (للاختبار)
  get isRedisEnabled() {
    return isRedisEnabled;
  },
  
  get isConnected() {
    return isConnected;
  },
  
  // تصدير قائمة الانتظار نفسها للإمكانيات المتقدمة
  get queue() {
    return messageQueue;
  }
}; 