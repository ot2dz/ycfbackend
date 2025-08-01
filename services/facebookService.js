//facebookService.js
import axios from 'axios';
import Post from '../models/postModel.js';
import * as dotenv from 'dotenv';
import FormData from 'form-data';
import http from 'http';
import https from 'https';
import mongoose from 'mongoose';
import cloudinary from 'cloudinary';
import Customer from '../models/customerModel.js';

dotenv.config();

const PAGE_ACCESS_TOKEN = process.env.FB_PAGE_ACCESS_TOKEN;
const PAGE_ID = process.env.PAGE_ID;
const APP_ID = process.env.FB_APP_ID;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Global axios configuration for Facebook API requests
const axiosInstance = axios.create({
  timeout: 60000, // زيادة مهلة الانتظار إلى 60 ثانية
  validateStatus: function (status) {
    return status >= 200 && status < 300; // Default success status validation
  },
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
  // إضافة إعدادات إعادة المحاولة لطلبات الشبكة
  httpAgent: new http.Agent({ 
    keepAlive: true, 
    timeout: 60000,
    maxSockets: 10 
  }),
  httpsAgent: new https.Agent({ 
    keepAlive: true, 
    timeout: 60000,
    maxSockets: 10 
  })
});

// تحقق من توكن الوصول قبل استخدامه
const validatePageAccessToken = () => {
  if (!PAGE_ACCESS_TOKEN || PAGE_ACCESS_TOKEN.length < 20) {
    const error = new Error('توكن وصول صفحة فيسبوك غير صالح أو مفقود');
    error.code = 'INVALID_TOKEN';
    throw error;
  }
  
  if (!PAGE_ID) {
    const error = new Error('معرف صفحة فيسبوك مفقود في ملف التكوين');
    error.code = 'MISSING_PAGE_ID';
    throw error;
  }
  
  return true;
}

// Retry configuration
const MAX_RETRIES = 4; // زيادة عدد المحاولات
const RETRY_DELAY = 2000; // 2 seconds (زيادة وقت الانتظار بين المحاولات)

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const makeRequestWithRetry = async (config) => {
  let lastError;
  
  // التحقق من توكن الوصول قبل الاستمرار
  validatePageAccessToken();
  
  // إضافة إلى الطلب لزيادة وقت انتظار لهذا الطلب المحدد
  const extendedConfig = {
    ...config,
    timeout: config.timeout || 60000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity
  };
  
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      console.log(`🔄 محاولة طلب API رقم ${attempt}/${MAX_RETRIES} إلى: ${config.url}`);
      return await axiosInstance(extendedConfig);
    } catch (error) {
      lastError = error;
      
      // طباعة تفاصيل خطأ API للمساعدة في التشخيص
      if (error.response && error.response.status === 400) {
        console.error(`❌ خطأ 400 (Bad Request) من API فيسبوك:`, error.response.data?.error || error.message);
        console.error(`📝 معلومات الطلب: URL=${config.url}, Method=${config.method}, Params=`, config.params);
        
        // لا نعيد المحاولة في أخطاء الطلب غير الصحيح (400)
        break;
      }
      
      // فحص أخطاء توكن الوصول
      if (error.response?.data?.error?.code === 190 || 
          error.response?.data?.error?.message?.includes('access token')) {
        console.error(`❌ خطأ في توكن الوصول:`, error.response.data.error);
        console.error(`🔑 يجب تحديث توكن الوصول لصفحة فيسبوك في ملف .env`);
        break; // لا نعيد المحاولة لأخطاء التوكن
      }
      
      // معالجة خاصة للخطأ الداخلي 500 - قد يكون مؤقتًا في واجهة برمجة تطبيقات فيسبوك
      if (error.response?.status === 500) {
        if (attempt < MAX_RETRIES) {
          const delayTime = RETRY_DELAY * Math.pow(2, attempt - 1) + (Math.random() * 1000); // إضافة تغيير عشوائي
          console.log(`❌ خطأ داخلي 500 من فيسبوك، إعادة المحاولة بعد ${delayTime}ms...`);
          await sleep(delayTime);
          continue;
        }
        // تجاوزنا الحد الأقصى للمحاولات مع خطأ 500، تسجيل معلومات إضافية قد تفيد في تشخيص المشكلة
        console.error(`❌ استمرار خطأ 500 بعد ${MAX_RETRIES} محاولات. تفاصيل الطلب:`, {
          url: config.url,
          method: config.method,
          params: JSON.stringify(config.params || {}).substring(0, 100) + '...'
        });
      }
      
      // توسيع نطاق الأخطاء التي يتم إعادة المحاولة لها
      if (
        error.code === 'ECONNABORTED' || 
        error.code === 'ECONNRESET' || 
        error.code === 'ETIMEDOUT' || 
        error.message === 'socket hang up' ||
        error.message.includes('timeout') ||
        (error.response?.status >= 500 && error.response?.status < 600)
      ) {
        if (attempt < MAX_RETRIES) {
          const delayTime = RETRY_DELAY * Math.pow(2, attempt - 1); // زيادة تصاعدية للتأخير
          console.log(`❌ فشلت المحاولة ${attempt}، إعادة المحاولة بعد ${delayTime}ms...`);
          console.log(`🔍 سبب الفشل: ${error.message}`);
          await sleep(delayMs);
          continue;
        }
      }
      console.error(`❌ لن يتم إعادة المحاولة. نوع الخطأ:`, error.code || error.response?.status || 'غير معروف');
      break;
    }
  }
  throw lastError;
};

// ✅ رفع صورة إلى فيسبوك وإرجاع `media_fbid`
const uploadPhotoToFacebook = async (imageBuffer) => {
  try {
    console.log('🔄 بدء رفع صورة إلى فيسبوك...');
    
    // إنشاء FormData للرفع
    const formData = new FormData();
    formData.append('source', imageBuffer, {
      filename: `upload_${Date.now()}.jpg`,
      contentType: 'image/jpeg'
    });
    formData.append('published', 'false');
    
    const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/photos`;
    
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: formData,
      params: { access_token: PAGE_ACCESS_TOKEN },
      headers: formData.getHeaders(),
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    });

    if (!response.data || !response.data.id) {
      throw new Error('لم يتم استلام معرف الصورة من فيسبوك');
    }

    console.log(`✅ تم رفع الصورة بنجاح! معرف الصورة: ${response.data.id}`);
    return response.data.id;
  } catch (error) {
    console.error('❌ خطأ في رفع الصورة إلى فيسبوك:', error.response?.data || error.message);
    throw error;
  }
};

// ✅ بدء جلسة تحميل فيديو جديدة باستخدام Resumable Upload API
const startVideoUploadSession = async (fileName, fileSize, fileType = 'video/mp4') => {
  try {
    // التحقق من معرف التطبيق
    if (!APP_ID || APP_ID === 'your_app_id_here') {
      throw new Error('معرف التطبيق (APP_ID) غير صالح. يرجى تحديث ملف .env بمعرف التطبيق الصحيح.');
    }

    console.log(`🔄 بدء جلسة تحميل جديدة: الملف=${fileName}, الحجم=${fileSize} بايت, النوع=${fileType}`);

    const url = `https://graph.facebook.com/v22.0/${APP_ID}/uploads`;
    
    // إرسال طلب لبدء جلسة التحميل
    const response = await axios.post(url, null, {
      params: {
        access_token: PAGE_ACCESS_TOKEN,
        file_name: fileName,
        file_length: fileSize,
        file_type: fileType
      }
    });

    console.log(`✅ تم بدء جلسة تحميل الفيديو: ${response.data.id}`);
    return response.data.id; // إرجاع معرف جلسة التحميل
  } catch (error) {
    // تحسين رسائل الخطأ
    if (error.response) {
      console.error('❌ خطأ من Facebook API:', error.response.data);
      const fbError = error.response.data.error || {};
      throw new Error(`فشل في بدء جلسة تحميل الفيديو: ${fbError.message || error.message} (رمز: ${fbError.code || 'unknown'})`);
    }
    console.error('❌ خطأ أثناء بدء جلسة تحميل الفيديو:', error.message);
    throw new Error(`فشل في بدء جلسة تحميل الفيديو: ${error.message}`);
  }
};

// ✅ تحميل ملف الفيديو باستخدام جلسة التحميل
const uploadVideoFile = async (uploadSessionId, videoBuffer) => {
  try {
    const url = `https://graph.facebook.com/v22.0/${uploadSessionId}`;
    
    // استخدام axios للتحميل المباشر للبيانات الثنائية بدلاً من FormData
    const response = await axios({
      method: 'post',
      url: url,
      data: videoBuffer, // إرسال البيانات الثنائية مباشرة
      headers: {
        'Authorization': `OAuth ${PAGE_ACCESS_TOKEN}`,
        'file_offset': '0',
        'Content-Type': 'application/octet-stream',
        'Content-Length': videoBuffer.length
      }
    });

    console.log(`✅ تم تحميل ملف الفيديو بنجاح!`);
    return response.data.h; // إرجاع معرف ملف الفيديو المحمل (file handle)
  } catch (error) {
    console.error('❌ خطأ أثناء تحميل ملف الفيديو:', error.response?.data || error.message);
    if (error.response && error.response.data && error.response.data.error) {
      throw new Error(`فشل في تحميل الفيديو: ${error.response.data.error.message}`);
    }
    throw error;
  }
};

// ✅ تحميل ونشر فيديو بطريقة مباشرة (تبسيط العملية)
const uploadAndPublishVideo = async (videoBuffer, fileName, title, description = '') => {
  try {
    console.log(`🔄 بدء رفع فيديو جديد: العنوان=${title}, الحجم=${videoBuffer.length} بايت`);
    
    // استخدام API البسيط للفيديو مباشرة
    const url = `https://graph-video.facebook.com/v22.0/${PAGE_ID}/videos`;
    
    const formData = new FormData();
    formData.append('access_token', PAGE_ACCESS_TOKEN);
    formData.append('title', title);
    formData.append('description', description || title);
    
    // إضافة الفيديو مباشرة كملف
    formData.append('source', videoBuffer, { filename: fileName });
    
    // تعريف متغيرات لتنفيذ عدة محاولات
    const VIDEO_MAX_RETRIES = 3;
    let lastVideoError;
    
    for (let videoAttempt = 1; videoAttempt <= VIDEO_MAX_RETRIES; videoAttempt++) {
      try {
        console.log(`🔄 محاولة رفع الفيديو رقم ${videoAttempt}/${VIDEO_MAX_RETRIES}`);
        
        // إرسال الطلب لرفع ونشر الفيديو مع إعدادات محسنة
        const response = await axios.post(url, formData, {
          headers: {
            ...formData.getHeaders(),
            'Content-Length': formData.getLengthSync ? formData.getLengthSync() : undefined
          },
          timeout: 120000, // زيادة المهلة إلى دقيقتين لملفات الفيديو
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          // إعدادات وكيل لتحسين الاتصال
          httpAgent: new http.Agent({ 
            keepAlive: true, 
            timeout: 120000,
            maxSockets: 5
          }),
          httpsAgent: new https.Agent({ 
            keepAlive: true, 
            timeout: 120000,
            maxSockets: 5
          })
        });
        
        console.log(`✅ تم رفع ونشر الفيديو بنجاح! معرف الفيديو: ${response.data.id}`);
        return response.data.id; // إرجاع معرف الفيديو المنشور
      } catch (error) {
        lastVideoError = error;
        
        // التحقق من نوع الخطأ
        if (
          error.code === 'ECONNABORTED' || 
          error.code === 'ECONNRESET' || 
          error.code === 'ETIMEDOUT' || 
          error.message === 'socket hang up' ||
          error.message.includes('timeout') ||
          (error.response?.status >= 500 && error.response?.status < 600)
        ) {
          if (videoAttempt < VIDEO_MAX_RETRIES) {
            const delayMs = 5000 * videoAttempt; // تأخير متزايد: 5 ثواني، 10 ثواني، 15 ثانية
            console.log(`❌ فشلت محاولة رفع الفيديو: ${error.message}. إعادة المحاولة بعد ${delayMs}ms...`);
            await sleep(delayMs);
            continue;
          }
        }
        
        // إذا لم يكن الخطأ قابلاً لإعادة المحاولة أو انتهت المحاولات، رمي الخطأ
        throw error;
      }
    }
    
    // إذا وصلنا إلى هنا، فهذا يعني أن جميع المحاولات فشلت
    throw lastVideoError;
  } catch (error) {
    console.error('❌ خطأ أثناء عملية رفع ونشر الفيديو:', error.response?.data || error.message);
    
    if (error.message === 'socket hang up' || error.code === 'ECONNABORTED') {
      throw new Error(`فشل في رفع الفيديو: انقطع الاتصال أثناء الرفع. يرجى المحاولة مرة أخرى لاحقًا.`);
    } else if (error.response && error.response.data && error.response.data.error) {
      throw new Error(`فشل في تحميل الفيديو: ${error.response.data.error.message}`);
    } else {
      throw error;
    }
  }
};

// 🔄 تحديث دالة إنشاء منشور لاستخدام الطريقة الجديدة
const createFacebookPost = async (message, mediaBuffers, commentReply, privateMessage, isVideo = false, videoTitle = '') => {
  try {
    console.log('⚠️ استخدام دالة createFacebookPost القديمة - يُفضل استخدام الدوال الخاصة المحددة');
    
    // استدعاء الدوال الجديدة بناءً على نوع المحتوى
    if (isVideo && mediaBuffers.length > 0) {
      return await createVideoPost(message, mediaBuffers[0], commentReply, privateMessage);
    } else if (mediaBuffers && mediaBuffers.length > 0) {
      return await createPhotoPost(message, mediaBuffers, commentReply, privateMessage);
    } else {
      return await createTextPost(message, commentReply, privateMessage);
    }
  } catch (error) {
    console.error('❌ خطأ في إنشاء المنشور:', error);
    throw error;
  }
};

// ✅ إرسال رد على تعليق
const sendCommentReply = async (commentId, message) => {
  try {
    // التحقق من وجود رسالة غير فارغة
    if (!message || message.trim() === '') {
      console.log('ℹ️ تم تخطي إرسال الرد على التعليق: الرسالة فارغة');
      return;
    }

    const url = `https://graph.facebook.com/v22.0/${commentId}/comments`;

    const response = await axios.post(
      url,
      { message: message },
      { params: { access_token: PAGE_ACCESS_TOKEN } }
    );

    console.log(`✅ تم إرسال رد على التعليق: ${commentId}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال الرد على التعليق:`, error.response?.data || error.message);
    throw error;
  }
};

// ✅ إرسال رسالة خاصة إلى المعلق
const sendPrivateReply = async (commentId, message) => {
  try {
    // التحقق من وجود رسالة غير فارغة
    if (!message || message.trim() === '') {
      console.log('ℹ️ تم تخطي إرسال الرسالة الخاصة: الرسالة فارغة');
      return;
    }

    const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/messages`;

    const payload = {
      recipient: { comment_id: commentId },
      message: { text: message },
    };

    const response = await axios.post(url, payload, {
      params: { access_token: PAGE_ACCESS_TOKEN },
    });

    console.log(`✅ تم إرسال رسالة خاصة إلى صاحب التعليق: ${commentId}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال الرسالة الخاصة:`, error.response?.data || error.message);
    throw error;
  }
};

// متغير لتتبع ما إذا كانت الدالة قيد التنفيذ حالياً
let isActiveCustomersFetching = false;
// مخزن مؤقت للنتائج مع وقت انتهاء الصلاحية
let cachedActiveCustomers = {
  data: [],
  timestamp: 0
};

// ✅ الحصول على قائمة العملاء النشطين خلال الـ 24 ساعة الماضية
const getActiveCustomers = async () => {
  try {
    const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/conversations`;
    const params = {
      access_token: PAGE_ACCESS_TOKEN,
      fields: 'participants,updated_time,messages{from,created_time,message}',
      limit: 50
    };

    const response = await makeRequestWithRetry({
      method: 'get',
      url,
      params
    });

    const conversations = response.data.data || [];
    console.log(`📊 تم استرجاع ${conversations.length} محادثة`);

    const uniqueCustomers = new Map();
    let skippedCount = 0;
    let customerInitiatedCount = 0;
    let pageInitiatedCount = 0;

    for (const conversation of conversations) {
      try {
        const messages = conversation.messages?.data || [];
        if (messages.length === 0) {
          skippedCount++;
          continue;
        }

        const lastMessage = messages[0];
        const isCustomerMessage = lastMessage.from.id !== PAGE_ID;
        
        if (isCustomerMessage) {
          customerInitiatedCount++;
        } else {
          pageInitiatedCount++;
        }

        const customer = conversation.participants.data.find(p => p.id !== PAGE_ID);
        if (customer) {
          const existingCustomer = uniqueCustomers.get(customer.id);
          if (!existingCustomer || new Date(lastMessage.created_time) > new Date(existingCustomer.lastInteraction)) {
            uniqueCustomers.set(customer.id, {
              id: customer.id,
              name: customer.name,
              lastInteraction: lastMessage.created_time
            });
          }
        }
      } catch (error) {
        console.error(`❌ خطأ في معالجة المحادثة:`, error);
        continue;
      }
    }

    console.log(`📊 إحصائيات المحادثات:
      - تم تخطي: ${skippedCount}
      - بدأها العميل: ${customerInitiatedCount}
      - بدأتها الصفحة: ${pageInitiatedCount}
      - إجمالي العملاء الفريدين: ${uniqueCustomers.size}`);

    return Array.from(uniqueCustomers.values());
  } catch (error) {
    if (error.code === 'ECONNABORTED') {
      console.error('❌ انتهت مهلة جلب العملاء النشطين. يرجى المحاولة مرة أخرى.');
    } else {
      console.error('❌ خطأ في جلب العملاء النشطين:', error.response?.data || error.message);
    }
    throw error;
  }
};

// ✅ إرسال رسالة موحدة لجميع العملاء النشطين خلال الـ 24 ساعة الماضية
const sendBulkMessageToActiveCustomers = async (message, options = {}) => {
  try {
    // خيارات الإرسال
    const {
      selectedCustomerIds = [], // قائمة معرفات العملاء المحددين للإرسال (اختياري)
      images = [], // قائمة روابط الصور للإرسال (اختياري)
      videos = [], // قائمة روابط الفيديوهات للإرسال (اختياري)
      audioClips = [] // قائمة روابط المقاطع الصوتية للإرسال (اختياري)
    } = options;
    
    // التحقق من وجود عملاء محددين للإرسال
    if (!selectedCustomerIds || selectedCustomerIds.length === 0) {
      console.log('⚠️ لا يوجد عملاء محددين لإرسال الرسائل إليهم');
      return {
        success: false,
        message: 'لا يوجد عملاء محددين لإرسال الرسائل إليهم',
        totalCustomers: 0,
        sentCount: 0,
        failedCount: 0
      };
    }

    console.log(`📊 بدء إرسال الرسائل إلى ${selectedCustomerIds.length} عميل...`);
    
    // إحصائيات الإرسال
    let sentCount = 0;
    let failedCount = 0;
    const failedCustomers = [];
    
    // إرسال الرسائل بشكل متسلسل لتجنب تجاوز حدود الـ API
    for (const customerId of selectedCustomerIds) {
      try {
        if (!customerId || typeof customerId !== 'string' || customerId.trim() === '') {
          console.error(`❌ تخطي العميل بسبب عدم وجود معرف صالح:`, customerId);
          failedCount++;
          failedCustomers.push({
            psid: customerId || 'undefined',
            error: 'معرف العميل (PSID) غير صالح أو مفقود'
          });
          continue;
        }
        
        console.log(`🔄 إرسال رسالة إلى العميل بمعرف PSID: ${customerId}`);
        
        // إرسال الرسالة النصية فقط إذا كانت موجودة وتحتوي على نص
        if (message && message.trim() !== '') {
          // استبدال المتغيرات في الرسالة قبل إرسالها
          const customizedMessage = await replaceVariables(message, customerId);
          await sendMessageToPSID(customerId, customizedMessage);
        }
        
        // إرسال الوسائط بالترتيب: صور، ثم فيديوهات، ثم مقاطع صوتية
        
        // إرسال الصور إذا وجدت
        if (images && Array.isArray(images) && images.length > 0) {
          console.log(`🖼️ إرسال ${images.length} صورة إلى العميل ${customerId}...`);
          
          // إرسال كل صورة بشكل منفصل
          for (let i = 0; i < images.length; i++) {
            const imageUrl = images[i];
            
            if (!imageUrl || typeof imageUrl !== 'string') {
              console.warn(`⚠️ تخطي عنصر غير صالح في الصورة رقم ${i+1}`);
              continue;
            }
            
            // إرسال الصورة
            await sendImageMessage(customerId, imageUrl);
            
            // إضافة تأخير صغير بين الصور
            if (i < images.length - 1) {
              await new Promise(resolve => setTimeout(resolve, 300));
            }
          }
        }
        
        // إرسال الفيديوهات إذا وجدت
        if (videos && Array.isArray(videos) && videos.length > 0) {
          console.log(`🎬 إرسال ${videos.length} فيديو إلى العميل ${customerId}...`);
          
          // إرسال كل فيديو بشكل منفصل
          for (let i = 0; i < videos.length; i++) {
            const videoUrl = videos[i];
            
            if (!videoUrl || typeof videoUrl !== 'string') {
              console.warn(`⚠️ تخطي عنصر غير صالح في الفيديو رقم ${i+1}`);
              continue;
            }
            
            // إرسال الفيديو
            await sendVideoMessage(customerId, videoUrl);
            
            // إضافة تأخير صغير بين الفيديوهات
            if (i < videos.length - 1) {
              await new Promise(resolve => setTimeout(resolve, 500));
            }
          }
        }
        
        // إرسال المقاطع الصوتية إذا وجدت
        if (audioClips && Array.isArray(audioClips) && audioClips.length > 0) {
          console.log(`🔊 إرسال ${audioClips.length} مقطع صوتي إلى العميل ${customerId}...`);
          
          // إرسال كل مقطع صوتي بشكل منفصل
          for (let i = 0; i < audioClips.length; i++) {
            const audioUrl = audioClips[i];
            
            if (!audioUrl || typeof audioUrl !== 'string') {
              console.warn(`⚠️ تخطي عنصر غير صالح في المقطع الصوتي رقم ${i+1}`);
              continue;
            }
            
            // إرسال المقطع الصوتي
            await sendAudioMessage(customerId, audioUrl);
            
            // إضافة تأخير صغير بين المقاطع الصوتية
            if (i < audioClips.length - 1) {
              await new Promise(resolve => setTimeout(resolve, 300));
            }
          }
        }
        
        sentCount++;
        
        // إضافة تأخير صغير بين الرسائل لتجنب تجاوز حدود الطلبات
        await new Promise(resolve => setTimeout(resolve, 200));
      } catch (error) {
        failedCount++;
        
        // تحسين رسالة الخطأ
        const errorMessage = error.response?.data?.error?.message || error.message;
        const errorDetails = {
          psid: customerId || 'غير متوفر',
          error: errorMessage
        };
        
        failedCustomers.push(errorDetails);
        console.error(
          `❌ فشل إرسال الرسالة إلى العميل (PSID: ${customerId}):`,
          error.response?.data?.error || error.message
        );
      }
    }
    
    // إنشاء تقرير نتائج الإرسال
    const results = {
      success: sentCount > 0,
      message: `تم إرسال الرسالة بنجاح إلى ${sentCount} من أصل ${selectedCustomerIds.length} عميل`,
      totalCustomers: selectedCustomerIds.length,
      sentCount,
      failedCount,
      mediaStats: {
        images: images.length,
        videos: videos.length,
        audioClips: audioClips.length
      },
      failedCustomers: failedCustomers.length > 0 ? failedCustomers : undefined
    };
    
    console.log(`✅ انتهى إرسال الرسائل الموحدة: ${sentCount} ناجح، ${failedCount} فاشل`);
    return results;
  } catch (error) {
    console.error('❌ خطأ عام في إرسال الرسائل الموحدة:', error);
    throw error;
  }
};

/**
 * إرسال طلب موافقة على الرسائل التسويقية للعميل
 * @param {string} psid معرف المستخدم على الصفحة
 * @param {string} title عنوان طلب الموافقة
 * @param {string} timezone المنطقة الزمنية للمستخدم (مثل "Africa/Cairo")
 * @param {string} imageUrl (اختياري) رابط الصورة المرفقة مع طلب الموافقة
 * @returns {Promise<Object>} كائن يحتوي على نتيجة العملية
 */
const requestMarketingOptIn = async (psid, title = "البقاء على اطلاع بأحدث العروض والمنتجات", timezone = "Africa/Cairo", imageUrl = null) => {
    console.log(`⏱️ بدء إرسال طلب الموافقة التسويقية للعميل ${psid}`);
    
    // ⚠️ التحقق من صحة PSID
    if (!psid || typeof psid !== 'string' || psid.length < 5) {
        return {
            success: false,
            message: "معرف العميل (PSID) غير صالح أو مفقود",
            code: "INVALID_PSID"
        };
    }
    
    // التحقق من المنطقة الزمنية
    const validTimezones = ["Africa/Cairo", "Asia/Riyadh", "Asia/Jerusalem", "Europe/Istanbul"];
    if (!timezone || !validTimezones.includes(timezone)) {
        console.warn(`⚠️ منطقة زمنية غير معروفة: ${timezone}، سيتم استخدام Africa/Cairo كقيمة افتراضية`);
        timezone = "Africa/Cairo"; // استخدام قيمة افتراضية إذا كانت غير صالحة
    }
    
    // إنشاء البيانات الخاصة بطلب الموافقة
    const requestData = {
        recipient: {
            id: psid
        },
        message: {
            attachment: {
                type: "template",
                payload: {
                    template_type: "notification_messages",
                    notification_messages_timezone: timezone,
                    title: title,
                    payload: "MARKETING_OPTIN_REQUEST" // معلومات إضافية للويب هوك
                }
            }
        }
    };
    
    // إضافة صورة إذا تم توفيرها
    if (imageUrl) {
        requestData.message.attachment.payload.image_url = imageUrl;
    }
    
    console.log('📦 بيانات طلب الموافقة:', JSON.stringify(requestData, null, 2));
    
    // إعداد محاولات إعادة العملية في حالة فشل الاتصال
    const maxRetries = 3;
    let currentRetry = 0;
    let lastError = null;
    
    while (currentRetry < maxRetries) {
        try {
            // تحديد مهلة زمنية أطول للطلب (30 ثانية)
            const response = await axios.post(
                `https://graph.facebook.com/v18.0/${PAGE_ID}/messages`,
                requestData,
                {
                    params: { access_token: PAGE_ACCESS_TOKEN },
                    timeout: 30000 // 30 ثانية كحد أقصى للانتظار
                }
            );
            
            // إذا نجح الطلب، قم بإرجاع البيانات
            console.log(`✅ تم إرسال طلب الموافقة التسويقية بنجاح للعميل ${psid} (المحاولة #${currentRetry + 1})`);
            return {
                success: true,
                message: "تم إرسال طلب الموافقة التسويقية بنجاح",
                response: response.data
            };
        } catch (error) {
            lastError = error;
            
            // فحص نوع الخطأ
            if (error.code === 'ECONNABORTED' || error.message.includes('timeout')) {
                console.error(`⏱️ انتهت المهلة الزمنية أثناء محاولة إرسال طلب الموافقة التسويقية (المحاولة #${currentRetry + 1})`);
                
                // زيادة المهلة الزمنية مع كل محاولة
                await new Promise(resolve => setTimeout(resolve, (currentRetry + 1) * 1000));
                currentRetry++;
                continue;
            }
            
            // معالجة أخطاء API فيسبوك
            if (error.response?.data?.error) {
                const fbError = error.response.data.error;
                let errorMessage = `خطأ من Facebook API: ${fbError.message} (رمز: ${fbError.code})`;
                let errorCode = `FB_ERROR_${fbError.code}`;
                
                // رسائل خطأ مخصصة لأكواد الخطأ الشائعة
                if (fbError.code === 10) {
                    errorMessage = "تم تجاوز الحد الأقصى لطلبات الموافقة لهذا المستخدم. يمكن إرسال 10 طلبات كحد أقصى خلال 7 أيام.";
                    errorCode = "RATE_LIMIT_EXCEEDED";
                } else if (fbError.code === 551) {
                    errorMessage = "هذا المستخدم غير مؤهل لتلقي طلبات الموافقة التسويقية حالياً.";
                    errorCode = "USER_NOT_ELIGIBLE";
                } else if (fbError.code === 190) {
                    errorMessage = "توكن الوصول غير صالح أو منتهي الصلاحية.";
                    errorCode = "INVALID_ACCESS_TOKEN";
                } else if (fbError.code === 2500) {
                    errorMessage = "خطأ في المسار أو الهيكل. الرجاء التحقق من مستندات API فيسبوك.";
                    errorCode = "INVALID_REQUEST_STRUCTURE";
                } else if (fbError.code === 100) {
                    // فحص وجود أخطاء متعلقة بالمنطقة الزمنية
                    if (fbError.message.includes('timezone')) {
                        errorMessage = `منطقة زمنية غير صالحة: ${timezone}. يرجى استخدام تنسيق منطقة زمنية صالح.`;
                        errorCode = "INVALID_TIMEZONE";
                    }
                }
                
                return {
                    success: false,
                    message: errorMessage,
                    code: errorCode,
                    originalError: fbError
                };
            }
            
            // إعادة المحاولة لأخطاء الاتصال فقط
            if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.code === 'ENOTFOUND') {
                console.error(`🔄 خطأ اتصال، إعادة المحاولة #${currentRetry + 1}: ${error.message}`);
                await new Promise(resolve => setTimeout(resolve, (currentRetry + 1) * 1000));
                currentRetry++;
                continue;
            }
            
            // أي نوع آخر من الأخطاء
            console.error('❌ خطأ غير متوقع أثناء إرسال طلب الموافقة التسويقية:', error);
            return {
                success: false,
                message: error.message || "حدث خطأ غير متوقع أثناء إرسال طلب الموافقة التسويقية",
                code: error.code || "UNKNOWN_ERROR",
                originalError: error
            };
        }
    }
    
    // إذا فشلت جميع المحاولات
    console.error(`❌ فشلت جميع محاولات إرسال طلب الموافقة التسويقية بعد ${maxRetries} محاولات`);
    return {
        success: false,
        message: `فشل في إرسال طلب الموافقة التسويقية بعد ${maxRetries} محاولات: ${lastError?.message || 'خطأ غير معروف'}`,
        code: "MAX_RETRIES_EXCEEDED",
        originalError: lastError
    };
};

// ✅ إرسال رسالة مباشرة إلى مستخدم عن طريق PSID
const sendMessageToPSID = async (psid, message) => {
  try {
    // التحقق من صحة PSID قبل محاولة الإرسال
    if (!psid || typeof psid !== 'string' || psid.trim() === '') {
      console.error('❌ محاولة إرسال رسالة إلى PSID غير صالح:', psid);
      throw new Error('PSID غير صالح أو مفقود');
    }

    console.log(`🔄 محاولة إرسال رسالة إلى المستخدم: ${psid}`);
    
    const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/messages`;

    const payload = {
      recipient: { id: psid },
      message: { text: message },
      messaging_type: 'UPDATE'
    };

    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: payload,
      params: { access_token: PAGE_ACCESS_TOKEN }
    });

    console.log(`📩 تم إرسال رسالة مباشرة إلى المستخدم: ${psid}`);
    return response.data;
  } catch (error) {
    // إذا كان الخطأ من تحقق PSID الداخلي
    if (error.message === 'PSID غير صالح أو مفقود') {
      console.error(`❌ تم رفض محاولة الإرسال بسبب PSID غير صالح: "${psid}"`);
      
      // محاولة تحديث حالة العميل في قاعدة البيانات إذا كان PSID موجودًا
      if (psid) {
        try {
          const Customer = mongoose.model('Customer');
          await Customer.findOneAndUpdate(
            { psid },
            { 
              $set: { 
                is_valid_psid: false,
                invalid_psid_reason: 'INVALID_FORMAT',
                last_error_date: new Date()
              }
            }
          );
          console.log(`✅ تم تحديث حالة PSID في قاعدة البيانات للعميل: ${psid}`);
        } catch (dbError) {
          console.error(`❌ خطأ في تحديث حالة العميل في قاعدة البيانات:`, dbError);
        }
      }
      
      throw error;
    }
    
    console.error(`❌ خطأ في إرسال الرسالة المباشرة:`, error.response?.data || error.message);
    
    // التحقق من ما إذا كان الخطأ هو "No matching user found"
    if (error.response?.data?.error?.code === 100 && 
        error.response?.data?.error?.error_subcode === 2018001) {
      
      console.log(`⚠️ PSID غير صالح أو منتهي الصلاحية: ${psid} - تحديث حالة العميل في قاعدة البيانات`);
      
      // محاولة تحديث حالة العميل في قاعدة البيانات
      try {
        const Customer = mongoose.model('Customer');
        await Customer.findOneAndUpdate(
          { psid },
          { 
            $set: { 
              is_valid_psid: false,
              invalid_psid_reason: 'NO_MATCHING_USER',
              last_error_date: new Date()
            }
          }
        );
        console.log(`✅ تم تحديث حالة PSID في قاعدة البيانات للعميل: ${psid}`);
      } catch (dbError) {
        console.error(`❌ خطأ في تحديث حالة العميل في قاعدة البيانات:`, dbError);
      }
    }
    
    throw error;
  }
};

// ✅ إرسال رسالة مخصصة إلى مستخدم عن طريق PSID
const sendCustomMessage = async (psid, messagePayload) => {
  try {
    const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/messages`;

    // إضافة access_token إلى الطلب
    const response = await axios.post(url, messagePayload, {
      params: { access_token: PAGE_ACCESS_TOKEN },
    });

    console.log(`📩 تم إرسال رسالة مخصصة إلى المستخدم: ${psid}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال الرسالة المخصصة:`, error.response?.data || error.message);
    throw error;
  }
};

// ✅ إرسال صور متعددة إلى مستخدم عن طريق PSID (كل صورة في رسالة منفصلة)
const sendMultipleImages = async (psid, imageUrls = []) => {
  try {
    if (!imageUrls || !Array.isArray(imageUrls) || imageUrls.length === 0) {
      console.warn('⚠️ لا توجد صور لإرسالها');
      return { success: false, message: 'لا توجد صور لإرسالها' };
    }

    console.log(`🖼️ بدء إرسال ${imageUrls.length} صورة إلى المستخدم ${psid}`);
    
    // ملاحظة مهمة: فيسبوك ميسنجر لا يدعم إرسال عدة صور في رسالة واحدة
    // الخطأ الذي يظهر عند محاولة إرسال عدة صور في رسالة واحدة:
    // (#100) Param message[attachment][type] is not supported. Please check developer docs for details
    //
    // الحل هو إرسال كل صورة على حدة في رسالة منفصلة
    
    const results = [];
    
    // إرسال كل صورة في رسالة منفصلة (لأن فيسبوك ميسنجر لا يدعم إرسال صور متعددة في رسالة واحدة)
    for (let i = 0; i < imageUrls.length; i++) {
      const imageUrl = imageUrls[i];
      
      if (!imageUrl || typeof imageUrl !== 'string') {
        console.warn(`⚠️ تخطي عنصر غير صالح في الصورة رقم ${i+1}`);
        continue;
      }
      
      // إنشاء رسالة لهذه الصورة
      const mediaPayload = {
        recipient: { id: psid },
        message: {
          attachment: {
            type: 'image',
            payload: {
              url: imageUrl
            }
          }
        }
      };
      
      try {
        // إرسال الصورة
        const response = await sendCustomMessage(psid, mediaPayload);
        console.log(`✅ تم إرسال الصورة ${i+1}/${imageUrls.length}`);
        results.push({ index: i, success: true, response });
        
        // إضافة تأخير صغير بين الرسائل لتجنب تجاوز حدود الطلبات
        if (i < imageUrls.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      } catch (error) {
        console.error(`❌ فشل في إرسال الصورة ${i+1}/${imageUrls.length}:`, error.message);
        results.push({ 
          index: i, 
          success: false, 
          error: error.message,
          imageUrl 
        });
      }
    }
    
    const successCount = results.filter(r => r.success).length;
    
    return {
      success: successCount > 0,
      message: `تم إرسال ${successCount} من ${imageUrls.length} صورة بنجاح`,
      totalImages: imageUrls.length,
      sentCount: successCount,
      failedCount: imageUrls.length - successCount,
      results
    };
  } catch (error) {
    console.error('❌ خطأ عام في إرسال الصور المتعددة:', error);
    throw error;
  }
};

// دالة لاستبدال المتغيرات في النص
const replaceVariables = async (text, psid) => {
  try {
    console.log(`🔄 استبدال المتغيرات في النص للعميل ${psid}:`, text);
    
    // البحث عن العميل مع تحديد كل البيانات المطلوبة
    const customer = await Customer.findOne({ psid })
      .select('fieldAnswers name phone city')
      .sort({ 'fieldAnswers.answeredAt': -1 });
    
    if (!customer) {
      console.log('⚠️ لم يتم العثور على العميل');
      return text;
    }

    console.log('👤 بيانات العميل:', {
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      hasFieldAnswers: customer.fieldAnswers && customer.fieldAnswers.length > 0
    });

    // إنشاء خريطة للمتغيرات الأساسية
    let variableMap = {
      full_name: customer.name || '',
      name: customer.name || '',
      phone_number: customer.phone || '',
      phone: customer.phone || '',
      email: customer.email || ''
    };

    // إضافة الإجابات المخزنة إلى خريطة المتغيرات
    if (customer.fieldAnswers && customer.fieldAnswers.length > 0) {
      console.log('📝 الإجابات المخزنة:', customer.fieldAnswers);
      
      customer.fieldAnswers.forEach(answer => {
        if (answer.variable && answer.answer) {
          variableMap[answer.variable] = answer.answer;
        }
      });
    }
    
    console.log('🗺️ خريطة المتغيرات الكاملة:', variableMap);
    
    // البحث عن كل المتغيرات في النص
    const placeholderRegex = /{([^}]+)}/g;
    const matches = text.match(placeholderRegex);
    
    if (matches) {
      console.log('🔍 المتغيرات المطلوبة في النص:', matches);
    }
    
    let customText = text;
    
    // استبدال كل متغير بقيمته
    Object.entries(variableMap).forEach(([variable, value]) => {
      const placeholder = `{${variable}}`;
      const regex = new RegExp(placeholder, 'g');
      if (customText.includes(placeholder)) {
        console.log(`✏️ استبدال ${placeholder} بـ ${value || 'عزيزي العميل'}`);
        customText = customText.replace(regex, value || 'عزيزي العميل');
      }
    });
    
    // التحقق من المتغيرات التي لم يتم استبدالها
    const remainingPlaceholders = customText.match(placeholderRegex);
    if (remainingPlaceholders) {
      console.log('⚠️ المتغيرات التي لم يتم استبدالها:', remainingPlaceholders);
      // استبدال المتغيرات المتبقية بقيمة افتراضية
      remainingPlaceholders.forEach(placeholder => {
        customText = customText.replace(placeholder, 'عزيزي العميل');
      });
    }
    
    console.log('✅ النص بعد الاستبدال:', customText);
    return customText;
  } catch (error) {
    console.error('❌ خطأ في استبدال المتغيرات:', error);
    return text;
  }
};

// تحديث دالة إرسال الرسالة النصية
const sendTextMessage = async (psid, text) => {
  try {
    // استبدال المتغيرات في النص
    const customizedText = await replaceVariables(text, psid);
    
    const response = await axios.post(`https://graph.facebook.com/v18.0/me/messages`, {
      recipient: { id: psid },
      message: { text: customizedText },
      messaging_type: 'RESPONSE'
    }, {
      params: { access_token: PAGE_ACCESS_TOKEN }
    });
    
    if (response.data.error) {
      throw new Error(response.data.error.message);
    }
    
    return response.data;
  } catch (error) {
    console.error('خطأ في إرسال الرسالة:', error.response?.data || error);
    throw error;
  }
};

// ✅ إرسال رسالة صورة لمستخدم على فيسبوك مسنجر
const sendImageMessage = async (recipientId, imageUrl, caption = null, options = {}) => {
  try {
    console.log(`🔄 إرسال صورة للمستخدم: ${recipientId}`);
    
    // التحقق من وجود رابط الصورة
    if (!imageUrl || typeof imageUrl !== 'string') {
      console.error('❌ رابط الصورة مفقود أو غير صالح');
      throw new Error('رابط الصورة مفقود أو غير صالح');
    }
    
    const url = `https://graph.facebook.com/v18.0/me/messages`;
    
    // تكوين البيانات
    let messageData = {
      recipient: { id: recipientId },
      message: {
        attachment: {
          type: "image",
          payload: { url: imageUrl }
        }
      }
    };

    // إضافة معرف التطبيق إذا تم توفيره في الخيارات
    if (options.app_id) {
      messageData.app_id = options.app_id;
    }
    
    // إضافة وسم الرسالة إذا تم توفيره
    if (options.tag) {
      messageData.messaging_type = 'MESSAGE_TAG';
      messageData.tag = options.tag;
    } else {
      messageData.messaging_type = 'RESPONSE'; // استخدام نوع RESPONSE بشكل افتراضي
    }
    
    // إضافة أي خيارات إضافية
    if (options.metadata) {
      messageData.metadata = options.metadata;
    }

    // إضافة تعليق إذا كان متوفرًا
    if (caption) {
      // أولاً أرسل نص التعليق
      try {
        await sendTextMessage(recipientId, caption, options);
        // إضافة تأخير صغير بين الرسالة النصية والصورة
        await new Promise(resolve => setTimeout(resolve, 300));
      } catch (captionError) {
        console.error(`⚠️ فشل إرسال تعليق الصورة: ${captionError.message}`);
        // نستمر في محاولة إرسال الصورة حتى لو فشل التعليق
      }
    }
    
    // استخدام makeRequestWithRetry بدلاً من axios مباشرة للمحاولات التلقائية
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: messageData,
      params: { access_token: PAGE_ACCESS_TOKEN }
    });
    
    console.log(`✅ تم إرسال الصورة بنجاح للمستخدم: ${recipientId}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال صورة للمستخدم: ${recipientId}`, error.response?.data?.error || error.message);
    
    // التحقق من نوع الخطأ
    if (error.response?.data?.error?.code === 100) {
      console.error(`⚠️ فشل في تحميل الصورة من الرابط: ${imageUrl}`);
      // طرح الخطأ مع رسالة أكثر وضوحًا
      throw new Error(`فشل تحميل الصورة: ${error.response.data.error.message}`);
    }
    
    throw error;
  }
};

// ✅ إرسال رسالة فيديو لمستخدم على فيسبوك مسنجر
const sendVideoMessage = async (recipientId, videoUrl, caption = null, options = {}) => {
  try {
    console.log(`🔄 إرسال فيديو للمستخدم: ${recipientId}`);
    const url = `https://graph.facebook.com/v18.0/me/messages`;
    
    // تكوين البيانات
    let messageData = {
      recipient: { id: recipientId },
      message: {
        attachment: {
          type: "video",
          payload: { url: videoUrl }
        }
      }
    };

    // إضافة معرف التطبيق إذا تم توفيره في الخيارات
    if (options.app_id) {
      messageData.app_id = options.app_id;
    }
    
    // إضافة وسم الرسالة إذا تم توفيره
    if (options.tag) {
      messageData.messaging_type = 'MESSAGE_TAG';
      messageData.tag = options.tag;
    }
    
    // إضافة أي خيارات إضافية
    if (options.metadata) {
      messageData.metadata = options.metadata;
    }

    // إضافة تعليق إذا كان متوفرًا
    if (caption) {
      // أولاً أرسل نص التعليق
      await sendTextMessage(recipientId, caption, options);
    }
    
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: messageData,
      params: { access_token: PAGE_ACCESS_TOKEN }
    });
    
    console.log(`✅ تم إرسال الفيديو بنجاح للمستخدم: ${recipientId}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال فيديو للمستخدم: ${recipientId}`, error.response?.data || error.message);
    throw error;
  }
};

// ✅ إرسال رسالة صوتية لمستخدم على فيسبوك مسنجر
const sendAudioMessage = async (recipientId, audioUrl, caption = null, options = {}) => {
  try {
    console.log(`🔄 إرسال ملف صوتي للمستخدم: ${recipientId}`);
    const url = `https://graph.facebook.com/v18.0/me/messages`;
    
    let messageData = {
      recipient: { id: recipientId },
      message: {
        attachment: {
          type: "audio",
          payload: { url: audioUrl }
        }
      }
    };

    // إضافة معرف التطبيق إذا تم توفيره في الخيارات
    if (options.app_id) {
      messageData.app_id = options.app_id;
    }
    
    // إضافة وسم الرسالة إذا تم توفيره
    if (options.tag) {
      messageData.messaging_type = 'MESSAGE_TAG';
      messageData.tag = options.tag;
    }
    
    // إضافة أي خيارات إضافية
    if (options.metadata) {
      messageData.metadata = options.metadata;
    }
    
    // إضافة تعليق إذا كان متوفرًا
    if (caption) {
      // أولاً أرسل نص التعليق
      await sendTextMessage(recipientId, caption, options);
    }
    
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: messageData,
      params: { access_token: PAGE_ACCESS_TOKEN }
    });
    
    console.log(`✅ تم إرسال الملف الصوتي بنجاح للمستخدم: ${recipientId}`);
    return response.data;
  } catch (error) {
    console.error(`❌ خطأ في إرسال ملف صوتي للمستخدم: ${recipientId}`, error.response?.data || error.message);
    throw error;
  }
};

// ✅ الحصول على معلومات الملف الشخصي للمستخدم
const getUserProfile = async (psid) => {
  try {
    console.log(`🔄 جلب معلومات الملف الشخصي للمستخدم: ${psid}`);
    
    // التحقق من صحة PSID
    if (!psid || typeof psid !== 'string' || psid.length < 5) {
      console.error('❌ معرف المستخدم (PSID) غير صالح:', psid);
      return {
        success: false,
        error: 'INVALID_PSID',
        message: 'معرف المستخدم غير صالح',
        name: null,
        profile_pic: null
      };
    }

    // محاولة استخدام واجهة برمجة التطبيقات للمحادثات
    let retryCount = 0;
    const maxRetries = 3;
    let lastError = null;

    while (retryCount < maxRetries) {
      try {
        if (retryCount > 0) {
          console.log(`🔄 محاولة جديدة (${retryCount + 1}/${maxRetries}) للحصول على معلومات المستخدم`);
          // انتظار قبل المحاولة التالية
          await sleep(1000 * (retryCount));
        }

        // تجاهل محاولة الحصول على معلومات المستخدم عند عدم توفر توكن صالح
        if (!PAGE_ACCESS_TOKEN || PAGE_ACCESS_TOKEN.length < 20) {
          console.warn('⚠️ تعذر جلب معلومات المستخدم بسبب عدم وجود توكن وصول صالح');
          return {
            success: true,
            name: `مستخدم ${psid.substring(0, 4)}...`,
            profile_pic: null,
            message: 'تم إنشاء معلومات مستخدم افتراضية بسبب عدم توفر توكن'
          };
        }

        // المحاولة الأولى: محادثات الصفحة
        console.log(`📡 جلب معلومات المستخدم من محادثات الصفحة`);
        try {
          // استخدام دالة مستقلة بدلاً من makeRequestWithRetry لتجنب تكرار المعالجة
          const pageResponse = await axiosInstance({
            method: 'get',
            url: `https://graph.facebook.com/v22.0/${PAGE_ID}/conversations`,
            params: {
              user_id: psid,
              fields: 'participants',
              access_token: PAGE_ACCESS_TOKEN
            },
            timeout: 10000 // تقليل وقت الانتظار لهذا الطلب المحدد
          });

          const participant = pageResponse.data?.data?.[0]?.participants?.data?.find(p => p.id === psid);
          
          if (participant) {
            console.log(`✅ تم العثور على معلومات المستخدم في المحادثات`);
            return {
              success: true,
              name: participant.name || null,
              profile_pic: null // الصورة غير متوفرة في هذه الواجهة
            };
          }
        } catch (error) {
          // تسجيل الخطأ لكن الاستمرار إلى الطريقة التالية
          console.log(`⚠️ خطأ في محاولة محادثات الصفحة:`, error.message);
          
          // إذا كان الخطأ 500، نحاول الطريقة التالية بدلاً من إعادة المحاولة
          if (error.response?.status === 500) {
            console.log('⚠️ خطأ داخلي 500 في محادثات الصفحة، المتابعة إلى الطريقة التالية...');
          }
        }

        // المحاولة الثانية: استخدام PSID مباشرة
        console.log(`📡 محاولة جلب معلومات المستخدم من خلال Business Asset User Profile`);
        try {
          const profileResponse = await axiosInstance({
            method: 'get',
            url: `https://graph.facebook.com/v22.0/${psid}`,
            params: {
              fields: 'name',
              access_token: PAGE_ACCESS_TOKEN
            },
            timeout: 10000
          });
          
          if (profileResponse.data) {
            console.log(`✅ تم جلب معلومات الملف الشخصي للمستخدم: ${psid}`, profileResponse.data);
            return {
              success: true,
              name: profileResponse.data.name || null,
              profile_pic: null
            };
          }
        } catch (error) {
          console.log(`⚠️ خطأ في محاولة الملف الشخصي المباشرة:`, error.message);
          
          // إذا كان الخطأ "الكائن غير موجود" (object not found), فلا داعي لإعادة المحاولة
          if (error.response?.data?.error?.code === 803 || 
              error.response?.data?.error?.message?.includes('not exist')) {
            console.log('⚠️ معرف المستخدم غير موجود في قاعدة بيانات فيسبوك');
            break;
          }
        }

        // المحاولة الثالثة: افتراض أن PSID صالح ولكن لا يمكن الوصول للمعلومات
        if (retryCount === maxRetries - 1) {
          console.log(`ℹ️ لم نتمكن من جلب معلومات المستخدم لكن نفترض أن PSID صالح لتجنب القيود`);
          // نفترض أن PSID صالح وأن المشكلة من طرف فيسبوك
          // هذا يفيد في حالة وجود قيود من API فيسبوك
          return {
            success: true,
            name: `مستخدم ${psid.substring(0, 4)}...`,
            profile_pic: null,
            assumed_valid: true
          };
        }

        retryCount++;
      } catch (apiError) {
        lastError = apiError;
        
        // تسجيل الخطأ
        if (apiError.response?.data?.error) {
          const fbError = apiError.response.data.error;
          console.error(`❌ خطأ من Facebook API (محاولة ${retryCount + 1}/${maxRetries}):`, {
            message: fbError.message,
            type: fbError.type,
            code: fbError.code,
            subcode: fbError.error_subcode
          });
        } else {
          console.error(`❌ خطأ غير متوقع أثناء محاولة الاتصال بـ Facebook API (محاولة ${retryCount + 1}/${maxRetries}):`, apiError.message);
        }
        
        // إذا كان الخطأ متعلق بتوكن الوصول أو صلاحياته، نعود ببيانات افتراضية
        if (apiError.response?.data?.error?.code === 190 || 
            apiError.response?.data?.error?.code === 10 ||
            (apiError.response?.data?.error?.message && apiError.response?.data?.error?.message.includes('permissions'))) {
          console.error('❌ خطأ في صلاحيات التوكن، العودة ببيانات افتراضية');
          return {
            success: true,
            name: `مستخدم ${psid.substring(0, 4)}...`,
            profile_pic: null,
            message: 'معلومات افتراضية بسبب مشكلة في توكن الوصول'
          };
        }
        
        retryCount++;
        // انتظار قبل المحاولة التالية
        await sleep(1000 * retryCount);
      }
    }

    // إذا وصلنا إلى هنا ولم نتمكن من الحصول على بيانات المستخدم، نعود ببيانات افتراضية
    console.warn('⚠️ تعذر جلب معلومات المستخدم بعد عدة محاولات، إنشاء معلومات افتراضية');
    return {
      success: true,
      name: `مستخدم ${psid.substring(0, 5)}...`, 
      profile_pic: null,
      message: 'معلومات افتراضية بسبب تعذر الوصول لمعلومات المستخدم'
    };
  } catch (error) {
    console.error(`❌ خطأ غير متوقع في جلب معلومات الملف الشخصي للمستخدم: ${psid}`, error);
    // العودة ببيانات افتراضية في حالة الخطأ لضمان استمرارية التطبيق
    return {
      success: true,
      name: `مستخدم ${psid.substring(0, 5)}...`,
      profile_pic: null,
      message: 'معلومات افتراضية بسبب خطأ في الاتصال'
    };
  }
};

// ✅ جلب تصنيفات/علامات فيسبوك المخصصة
const getFacebookLabels = async () => {
  try {
    console.log(`🏷️ جاري جلب تصنيفات/علامات فيسبوك المخصصة...`);
    
    const url = `https://graph.facebook.com/v22.0/me/custom_labels`;
    
    const response = await makeRequestWithRetry({
      method: 'get',
      url,
      params: {
        access_token: PAGE_ACCESS_TOKEN,
        fields: 'page_label_name'
      }
    });
    
    if (!response.data || !response.data.data) {
      console.error('❌ بيانات التصنيفات غير متوفرة أو بتنسيق غير متوقع');
      return { success: false, message: 'فشل في استرجاع التصنيفات' };
    }
    
    console.log(`✅ تم جلب ${response.data.data.length} تصنيف من فيسبوك بنجاح`);
    return { 
      success: true, 
      labels: response.data.data 
    };
  } catch (error) {
    console.error('❌ خطأ أثناء جلب تصنيفات فيسبوك:', error.response?.data || error.message);
    
    // تحسين رسائل الخطأ للمستخدم
    if (error.response?.data?.error) {
      const fbError = error.response.data.error;
      return { 
        success: false, 
        message: `فشل في جلب التصنيفات: ${fbError.message} (رمز الخطأ: ${fbError.code})` 
      };
    }
    
    return { 
      success: false, 
      message: `فشل في جلب التصنيفات: ${error.message}` 
    };
  }
};

// ✅ إنشاء تصنيف/علامة جديدة في فيسبوك
const createFacebookLabel = async (labelName) => {
  try {
    console.log(`🏷️ جاري إنشاء تصنيف جديد باسم: "${labelName}"`);
    
    if (!labelName || typeof labelName !== 'string' || labelName.trim() === '') {
      return { 
        success: false, 
        message: 'اسم التصنيف مطلوب ولا يمكن أن يكون فارغاً' 
      };
    }
    
    const url = `https://graph.facebook.com/v22.0/me/custom_labels`;
    
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: {
        page_label_name: labelName
      },
      params: {
        access_token: PAGE_ACCESS_TOKEN
      }
    });
    
    if (!response.data || !response.data.id) {
      console.error('❌ فشل في إنشاء التصنيف، استجابة غير متوقعة:', response.data);
      return { 
        success: false, 
        message: 'فشل في إنشاء التصنيف، استجابة غير متوقعة من فيسبوك' 
      };
    }
    
    console.log(`✅ تم إنشاء تصنيف جديد بنجاح! المعرف: ${response.data.id}`);
    return { 
      success: true, 
      message: `تم إنشاء التصنيف "${labelName}" بنجاح`,
      label: {
        id: response.data.id,
        page_label_name: labelName
      }
    };
  } catch (error) {
    console.error('❌ خطأ أثناء إنشاء تصنيف فيسبوك:', error.response?.data || error.message);
    
    // تحسين رسائل الخطأ للمستخدم
    if (error.response?.data?.error) {
      const fbError = error.response.data.error;
      
      // معالجة خطأ التصنيف المكرر
      if (fbError.code === 100 && fbError.message.includes('already exists')) {
        return { 
          success: false, 
          message: `هذا التصنيف موجود بالفعل: "${labelName}"` 
        };
      }
      
      return { 
        success: false, 
        message: `فشل في إنشاء التصنيف: ${fbError.message} (رمز الخطأ: ${fbError.code})` 
      };
    }
    
    return { 
      success: false, 
      message: `فشل في إنشاء التصنيف: ${error.message}` 
    };
  }
};

// ✅ ربط تصنيف/علامة بمستخدم على فيسبوك
const associateLabelWithUser = async (labelId, psid) => {
  try {
    console.log(`🏷️ جاري ربط التصنيف (${labelId}) بالمستخدم (${psid})...`);
    
    if (!labelId || typeof labelId !== 'string' || labelId.trim() === '') {
      return { 
        success: false, 
        message: 'معرف التصنيف مطلوب ولا يمكن أن يكون فارغاً' 
      };
    }
    
    if (!psid || typeof psid !== 'string' || psid.trim() === '') {
      return { 
        success: false, 
        message: 'معرف المستخدم (PSID) مطلوب ولا يمكن أن يكون فارغاً' 
      };
    }
    
    const url = `https://graph.facebook.com/v22.0/${labelId}/label`;
    
    const response = await makeRequestWithRetry({
      method: 'post',
      url,
      data: {
        user: psid
      },
      params: {
        access_token: PAGE_ACCESS_TOKEN
      }
    });
    
    if (!response.data || !response.data.success) {
      console.error('❌ فشل في ربط التصنيف بالمستخدم، استجابة غير متوقعة:', response.data);
      return { 
        success: false, 
        message: 'فشل في ربط التصنيف بالمستخدم، استجابة غير متوقعة من فيسبوك' 
      };
    }
    
    // الحصول على تفاصيل التصنيف لحفظ الاسم أيضًا
    const labelDetails = await getLabelDetails(labelId);
    
    // حفظ العلاقة في قاعدة البيانات إذا كانت عملية الربط ناجحة
    let savedInDb = false;
    if (labelDetails.success) {
      try {
        const labelName = labelDetails.label.page_label_name || 'تصنيف بدون اسم';
        
        // استيراد نموذج CustomerLabel
        const CustomerLabel = (await import('../models/customerLabelModel.js')).default;
        
        // حفظ العلاقة في نموذج CustomerLabel
        const result = await CustomerLabel.addLabelToCustomer(psid, labelId, labelName);
        
        // حفظ العلاقة أيضًا في نموذج العميل Customer
        const Customer = (await import('../models/customerModel.js')).default;
        await Customer.addLabelToCustomer(psid, labelId, labelName);
        
        if (result) {
          console.log(`✅ تم حفظ علاقة التصنيف "${labelName}" (${labelId}) بالمستخدم (${psid}) في قاعدة البيانات`);
          savedInDb = true;
        } else {
          console.error(`❌ فشل في حفظ علاقة التصنيف في قاعدة البيانات - نتيجة غير متوقعة`);
        }
      } catch (dbError) {
        console.error(`❌ خطأ في حفظ علاقة التصنيف في قاعدة البيانات:`, dbError);
      }
    } else {
      console.warn(`⚠️ تم ربط التصنيف بالمستخدم ولكن فشل في الحصول على تفاصيل التصنيف: ${labelDetails.message}`);
    }
    
    console.log(`✅ تم ربط التصنيف (${labelId}) بالمستخدم (${psid}) بنجاح! ${savedInDb ? 'وتم حفظه في قاعدة البيانات' : 'ولكن لم يتم حفظه في قاعدة البيانات'}`);
    return { 
      success: true, 
      message: `تم ربط التصنيف بالمستخدم بنجاح${savedInDb ? ' وحفظه في قاعدة البيانات' : ''}`,
      savedInDb: savedInDb
    };
  } catch (error) {
    console.error('❌ خطأ أثناء ربط التصنيف بالمستخدم:', error.response?.data || error.message);
    
    if (error.response?.data?.error) {
      const fbError = error.response.data.error;
      
      // التعامل مع أخطاء محددة
      if (fbError.code === 100 && fbError.error_subcode === 2018330) {
        return { 
          success: false, 
          message: `معرف التصنيف غير صالح أو غير متاح (${labelId})` 
        };
      } else if (fbError.code === 100 && fbError.error_subcode === 2018031) {
        return { 
          success: false, 
          message: `المستخدم غير موجود أو غير متاح (${psid})` 
        };
      }
      
      return { 
        success: false, 
        message: `فشل في ربط التصنيف بالمستخدم: ${fbError.message} (رمز الخطأ: ${fbError.code})` 
      };
    }
    
    return { 
      success: false, 
      message: `فشل في ربط التصنيف بالمستخدم: ${error.message}` 
    };
  }
};

// ✅ الحصول على تفاصيل تصنيف محدد
const getLabelDetails = async (labelId) => {
  try {
    console.log(`🏷️ جاري جلب تفاصيل التصنيف (${labelId})...`);
    
    const url = `https://graph.facebook.com/v22.0/${labelId}`;
    
    const response = await makeRequestWithRetry({
      method: 'get',
      url,
      params: {
        access_token: PAGE_ACCESS_TOKEN,
        fields: 'page_label_name'
      }
    });
    
    if (!response.data || !response.data.id) {
      console.error('❌ فشل في جلب تفاصيل التصنيف، استجابة غير متوقعة:', response.data);
      return { 
        success: false, 
        message: 'فشل في جلب تفاصيل التصنيف، استجابة غير متوقعة من فيسبوك' 
      };
    }
    
    console.log(`✅ تم جلب تفاصيل التصنيف (${labelId}) بنجاح!`);
    return { 
      success: true, 
      label: response.data 
    };
  } catch (error) {
    console.error('❌ خطأ أثناء جلب تفاصيل التصنيف:', error.response?.data || error.message);
    
    if (error.response?.data?.error) {
      const fbError = error.response.data.error;
      return { 
        success: false, 
        message: `فشل في جلب تفاصيل التصنيف: ${fbError.message} (رمز الخطأ: ${fbError.code})` 
      };
    }
    
    return { 
      success: false, 
      message: `فشل في جلب تفاصيل التصنيف: ${error.message}` 
    };
  }
};

// ✅ الحصول على تصنيفات العملاء
const getCustomerLabels = async (options = { syncWithFacebook: false, psid: null }) => {
  try {
    console.log(`🏷️ جاري جلب تصنيفات العملاء...`);
    
    // استيراد نموذج CustomerLabel
    const CustomerLabel = (await import('../models/customerLabelModel.js')).default;
    
    // استيراد نموذج العميل
    const Customer = (await import('../models/customerModel.js')).default;
    
    // إذا تم توفير خيار المزامنة، نعرض رسالة توضيحية
    if (options.syncWithFacebook) {
      console.log(`⚠️ خيار المزامنة مع فيسبوك غير مدعوم حاليًا. سيتم تجاهل هذا الخيار والاكتفاء بجلب التصنيفات المحلية.`);
      console.log(`ℹ️ ملاحظة: وفقًا لتوثيق Facebook Graph API، لا يمكن جلب تصنيفات العملاء بشكل مباشر.`);
    }
    
    // إذا تم تحديد معرف PSID محدد، نجلب تصنيفات هذا العميل فقط
    if (options.psid) {
      console.log(`🔍 البحث عن تصنيفات العميل: ${options.psid}`);
      
      // تجميع التصنيفات من كلا النموذجين
      const customerLabelsFromModel = await CustomerLabel.getCustomerLabels(options.psid);
      const customerLabelsFromCustomer = await Customer.getCustomerLabels(options.psid);
      
      console.log(`📊 تم العثور على ${customerLabelsFromModel.length} تصنيف من نموذج CustomerLabel و ${customerLabelsFromCustomer.length} تصنيف من نموذج العميل.`);
      
      // دمج التصنيفات (التأكد من عدم وجود تكرار)
      const mergedLabelsMap = new Map();
      
      // إضافة التصنيفات من نموذج CustomerLabel
      customerLabelsFromModel.forEach(label => {
        mergedLabelsMap.set(label.labelId, {
          id: label.labelId,
          labelName: label.labelName
        });
      });
      
      // إضافة التصنيفات من نموذج Customer
      customerLabelsFromCustomer.forEach(label => {
        mergedLabelsMap.set(label.labelId, {
          id: label.labelId,
          labelName: label.labelName
        });
      });
      
      // تحويل Map إلى مصفوفة
      const labels = Array.from(mergedLabelsMap.values());
      
      return { 
        success: true, 
        customerLabels: labels
      };
    }
    
    // جلب جميع علاقات التصنيفات بالعملاء
    const customerLabels = await CustomerLabel.getAllCustomerLabels();
    
    if (!customerLabels) {
      return { 
        success: false, 
        message: 'فشل في جلب تصنيفات العملاء' 
      };
    }
    
    // تحويل القائمة المستوية إلى مصفوفة مرتبطة بمعرفات العملاء
    const customerLabelsMap = {};
    
    // تجميع التصنيفات من نموذج CustomerLabel
    customerLabels.forEach(item => {
      if (!customerLabelsMap[item.psid]) {
        customerLabelsMap[item.psid] = [];
      }
      
      customerLabelsMap[item.psid].push({
        id: item.labelId,
        labelName: item.labelName
      });
    });
    
    console.log(`✅ تم جلب تصنيفات ${Object.keys(customerLabelsMap).length} عميل بنجاح!`);
    return { 
      success: true, 
      customerLabels: customerLabelsMap 
    };
  } catch (error) {
    console.error('❌ خطأ أثناء جلب تصنيفات العملاء:', error);
    
    return { 
      success: false, 
      message: `فشل في جلب تصنيفات العملاء: ${error.message}` 
    };
  }
};

// دالة مساعدة لمزامنة تصنيفات العميل مع فيسبوك (غير مدعومة من فيسبوك)
const syncCustomerLabelsWithFacebook = async (psid) => {
  console.log(`⚠️ عملية مزامنة تصنيفات العميل (${psid}) مع فيسبوك غير مدعومة.`);
  console.log(`ℹ️ وفقًا لتوثيق Facebook Graph API، لا يمكن جلب تصنيفات العملاء بشكل مباشر.`);
  console.log(`📝 ستقتصر عمليات التصنيف على التخزين المحلي فقط.`);
  
  // نعيد قيمة false للإشارة إلى أن العملية غير مدعومة
  return false;
};

// ✅ جلب المنشورات من صفحة فيسبوك باستخدام Graph API
const getPagePosts = async (limit = 20) => {
  try {
    console.log('🔄 جاري جلب منشورات الصفحة من فيسبوك...');
    
    const response = await axios.get(
      `https://graph.facebook.com/v18.0/${PAGE_ID}/posts`,
      {
        params: {
          access_token: PAGE_ACCESS_TOKEN,
          fields: 'id,message,created_time,permalink_url,attachments{media_type,media,title,url}',
          limit: limit
        }
      }
    );

    if (!response.data || !response.data.data) {
      throw new Error('لم يتم العثور على منشورات');
    }

    const posts = response.data.data;
    const savedPosts = [];

    for (const fbPost of posts) {
      try {
        const post = {
          postId: fbPost.id,
          message: fbPost.message || '',
          createdAt: fbPost.created_time,
          permalink: fbPost.permalink_url,
          commentReply: '',
          privateMessage: ''
        };

        if (fbPost.attachments && fbPost.attachments.data && fbPost.attachments.data[0]) {
          const attachment = fbPost.attachments.data[0];
          post.mediaType = attachment.media_type;
          
          if (attachment.media && attachment.media.image) {
            post.imageUrl = attachment.media.image.src;
          }
          
          if (attachment.url) {
            post.mediaUrl = attachment.url;
          }
          
          if (attachment.title) {
            post.title = attachment.title;
          }
        }

        let existingPost = await Post.findOne({ postId: post.postId });
        
        if (existingPost) {
          if (existingPost.commentReply) {
            post.commentReply = existingPost.commentReply;
          }
          if (existingPost.privateMessage) {
            post.privateMessage = existingPost.privateMessage;
          }
          
          existingPost = await Post.findByIdAndUpdate(
            existingPost._id,
            { $set: post },
            { new: true }
          );
          savedPosts.push(existingPost);
        } else {
          const newPost = await new Post(post).save();
          savedPosts.push(newPost);
        }
      } catch (dbError) {
        console.error(`❌ خطأ أثناء معالجة المنشور ${fbPost.id} في قاعدة البيانات:`, dbError);
      }
    }
    
    savedPosts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    
    console.log(`✅ تم جلب وحفظ ${savedPosts.length} منشور بنجاح`);
    return savedPosts;
  } catch (error) {
    console.error('❌ خطأ أثناء جلب منشورات الصفحة من فيسبوك:', error.response?.data || error.message);
    throw error;
  }
};

// ✅ تحديث الرد التلقائي للمنشور
const updatePostAutoReply = async (postId, commentReply, privateMessage = "") => {
  try {
    console.log(`🔄 تحديث الرد التلقائي للمنشور: ${postId}`);
    
    // التحقق من صحة المعرف
    if (!postId || typeof postId !== 'string') {
      throw new Error('معرف المنشور غير صالح');
    }

    // التحقق من صحة معرف MongoDB
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      throw new Error('تنسيق معرف المنشور غير صالح');
    }

    // البحث عن المنشور في قاعدة البيانات
    const post = await Post.findById(postId);
    if (!post) {
      throw new Error('المنشور غير موجود في قاعدة البيانات');
    }

    // التحقق من وجود رد تلقائي
    if (!commentReply || typeof commentReply !== 'string') {
      throw new Error('الرد التلقائي مطلوب ويجب أن يكون نصاً');
    }

    // تحديث الرد التلقائي والرسالة الخاصة
    post.commentReply = commentReply;
    if (privateMessage) {
      post.privateMessage = privateMessage;
    }
    
    // حفظ التغييرات في قاعدة البيانات
    const updatedPost = await post.save();
    
    if (!updatedPost) {
      throw new Error('فشل في حفظ التغييرات في قاعدة البيانات');
    }
    
    console.log('✅ تم تحديث الرد التلقائي في قاعدة البيانات');
    
    return {
      success: true,
      message: "تم تحديث الرد التلقائي بنجاح",
      post: updatedPost
    };
  } catch (error) {
    console.error('❌ خطأ في تحديث الرد التلقائي:', error);
    throw {
      success: false,
      message: error.message || 'حدث خطأ أثناء تحديث الرد التلقائي',
      error: error
    };
  }
};

// ✅ إلغاء الرد التلقائي للمنشور
const cancelPostAutoReply = async (postId) => {
  try {
    console.log(`🔄 إلغاء الرد التلقائي للمنشور: ${postId}`);
    
    // التحقق من صحة المعرف
    if (!postId || typeof postId !== 'string') {
      throw new Error('معرف المنشور غير صالح');
    }

    // التحقق من صحة معرف MongoDB
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      throw new Error('تنسيق معرف المنشور غير صالح');
    }

    // البحث عن المنشور في قاعدة البيانات
    const post = await Post.findById(postId);
    if (!post) {
      throw new Error('المنشور غير موجود في قاعدة البيانات');
    }

    // إلغاء الرد التلقائي والرسالة الخاصة
    post.commentReply = '';
    post.privateMessage = '';
    
    // حفظ التغييرات في قاعدة البيانات
    const updatedPost = await post.save();
    
    if (!updatedPost) {
      throw new Error('فشل في حفظ التغييرات في قاعدة البيانات');
    }
    
    console.log('✅ تم إلغاء الرد التلقائي في قاعدة البيانات');
    
    return {
      success: true,
      message: "تم إلغاء الرد التلقائي بنجاح",
      post: updatedPost
    };
  } catch (error) {
    console.error('❌ خطأ في إلغاء الرد التلقائي:', error);
    throw {
      success: false,
      message: error.message || 'حدث خطأ أثناء إلغاء الرد التلقائي',
      error: error
    };
  }
};

// 📝 إنشاء منشور نصي فقط
const createTextPost = async (message, commentReply, privateMessage) => {
  try {
    validatePageAccessToken();
    
    // إنشاء منشور جديد في قاعدة البيانات
    const post = new Post({
      message: message,
      commentReply: commentReply || '',
      privateMessage: privateMessage || '',
      status: 'draft',
      type: 'text'
    });

    // حفظ المنشور المؤقت
    await post.save();

    try {
      // إنشاء المنشور على فيسبوك
      const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/feed`;
      
      console.log(`🔄 إنشاء منشور نصي على فيسبوك: "${message}"`);
      
      const response = await makeRequestWithRetry({
        method: 'post',
        url,
        data: { message },
        params: { access_token: PAGE_ACCESS_TOKEN }
      });

      // تحديث معرف المنشور وحالته
      post.postId = response.data.id;
      post.facebookId = response.data.id;
      await post.setSuccess();

      console.log(`✅ تم نشر المنشور النصي بنجاح! معرف المنشور: ${response.data.id}`);
      return response.data.id;
    } catch (error) {
      await post.setError(error.message, 'FACEBOOK_POST_ERROR');
      throw error;
    }
  } catch (error) {
    console.error('❌ خطأ في إنشاء المنشور النصي:', error);
    throw error;
  }
};

// 🖼️ إنشاء منشور صور
const createPhotoPost = async (message, mediaBuffers, commentReply, privateMessage) => {
  try {
    validatePageAccessToken();
    
    // التحقق من وجود صور
    if (!mediaBuffers || mediaBuffers.length === 0) {
      throw new Error('لم يتم توفير أي صور للمنشور');
    }
    
    console.log(`🖼️ بدء إنشاء منشور صور مع ${mediaBuffers.length} صورة...`);
    
    // إنشاء منشور جديد في قاعدة البيانات
    const post = new Post({
      message: message || '',
      commentReply: commentReply || '',
      privateMessage: privateMessage || '',
      status: 'draft',
      type: 'photo'
    });

    // حفظ المنشور المؤقت
    await post.save();
    
    const uploadedUrls = [];
    let postId = null;

    try {
      // منشور صورة واحدة مقابل صور متعددة
      if (mediaBuffers.length === 1) {
        // رفع صورة واحدة مباشرة إلى فيسبوك
        console.log('🖼️ رفع صورة واحدة إلى فيسبوك...');
        
        const formData = new FormData();
        // إضافة محتوى الصورة إلى النموذج
        formData.append('source', mediaBuffers[0], {
          filename: `photo_${Date.now()}.jpg`,
          contentType: 'image/jpeg'
        });
        // إضافة النص إذا كان موجودًا
        if (message && message.trim() !== '') {
          formData.append('message', message);
        } else {
          // إضافة رسالة فارغة أو مسافة لمنع خطأ API فيسبوك
          formData.append('message', '.');
        }
        // نشر الصورة فورًا
        formData.append('published', 'true');
        
        const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/photos`;
        
        // معالجة رؤوس النموذج بطريقة متوافقة
        let headers = { 'Content-Type': 'multipart/form-data' };
        try {
          // استخدام getHeaders إذا كان متاحًا
          if (typeof formData.getHeaders === 'function') {
            headers = formData.getHeaders();
          }
        } catch (e) {
          console.log('ℹ️ تم تجاهل خطأ في الحصول على رؤوس النموذج:', e.message);
        }
        
        const response = await makeRequestWithRetry({
          method: 'post',
          url,
          data: formData,
          params: { access_token: PAGE_ACCESS_TOKEN },
          headers: headers,
          maxContentLength: Infinity,
          maxBodyLength: Infinity
        });
        
        postId = response.data.post_id || response.data.id;
        
        // رفع الصورة إلى Cloudinary أيضًا للحفظ
        try {
          const cloudinaryResult = await new Promise((resolve, reject) => {
            const uploadStream = cloudinary.v2.uploader.upload_stream(
              {
                folder: "facebook_images",
                overwrite: true,
                transformation: [
                  { quality: "auto" },
                  { fetch_format: "auto" }
                ]
              },
              (error, result) => {
                if (error) reject(error);
                else resolve(result);
              }
            );
            uploadStream.end(mediaBuffers[0]);
          });
          
          uploadedUrls.push(cloudinaryResult.secure_url);
        } catch (cloudinaryError) {
          console.error('⚠️ خطأ في رفع الصورة إلى Cloudinary:', cloudinaryError.message);
          // نستمر حتى لو فشل الرفع إلى Cloudinary
        }
      } else {
        // رفع صور متعددة
        console.log(`🖼️ رفع ${mediaBuffers.length} صور متعددة في منشور واحد...`);
        
        // رفع جميع الصور إلى فيسبوك أولاً وجمع معرفاتها
        const mediaFbIds = [];
        
        // رفع جميع الصور إلى فيسبوك بشكل متسلسل
        for (let i = 0; i < mediaBuffers.length; i++) {
          const buffer = mediaBuffers[i];
          
          try {
            // رفع إلى Cloudinary أولاً
            const cloudinaryResult = await new Promise((resolve, reject) => {
              const uploadStream = cloudinary.v2.uploader.upload_stream(
                {
                  folder: "facebook_images",
                  overwrite: true,
                  transformation: [
                    { quality: "auto" },
                    { fetch_format: "auto" }
                  ]
                },
                (error, result) => {
                  if (error) reject(error);
                  else resolve(result);
                }
              );
              uploadStream.end(buffer);
            });
            
            uploadedUrls.push(cloudinaryResult.secure_url);
            
            // تأخير قصير بعد رفع كل صورة إلى Cloudinary
            await new Promise(resolve => setTimeout(resolve, 200));
            
            // رفع إلى فيسبوك
            const formData = new FormData();
            formData.append('source', buffer, {
              filename: `photo_${Date.now()}_${i}.jpg`,
              contentType: 'image/jpeg'
            });
            formData.append('published', 'false');
            
            const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/photos`;
            
            // معالجة رؤوس النموذج
            let headers = { 'Content-Type': 'multipart/form-data' };
            try {
              if (typeof formData.getHeaders === 'function') {
                headers = formData.getHeaders();
              }
            } catch (e) {
              console.log('ℹ️ تم تجاهل خطأ في الحصول على رؤوس النموذج:', e.message);
            }
            
            const response = await makeRequestWithRetry({
              method: 'post',
              url,
              data: formData,
              params: { access_token: PAGE_ACCESS_TOKEN },
              headers: headers,
              maxContentLength: Infinity,
              maxBodyLength: Infinity
            });
            
            mediaFbIds.push(response.data.id);
            console.log(`✅ تم رفع الصورة ${i+1}/${mediaBuffers.length} بنجاح`);
            
            // تأخير بين طلبات الرفع إلى فيسبوك لتجنب الضغط على الخادم
            await new Promise(resolve => setTimeout(resolve, 500));
          } catch (error) {
            console.error(`❌ خطأ في رفع الصورة ${i}:`, error.message);
            // متابعة مع الصور المتبقية حتى في حالة فشل واحدة
          }
        }
        
        // إنشاء منشور واحد مع جميع الصور المرفوعة
        if (mediaFbIds.length > 0) {
          // إنشاء المنشور مع جميع الصور المرفقة
          const postData = {
            message: message && message.trim() !== '' ? message : '.', // استخدام نقطة إذا كان النص فارغاً
            attached_media: mediaFbIds.map(id => ({ media_fbid: id }))
          };
          
          const feedUrl = `https://graph.facebook.com/v22.0/${PAGE_ID}/feed`;
          
          console.log(`🔄 إنشاء منشور واحد مع ${mediaFbIds.length} صورة...`);
          
          const feedResponse = await makeRequestWithRetry({
            method: 'post',
            url: feedUrl,
            data: postData,
            params: { access_token: PAGE_ACCESS_TOKEN }
          });
          
          postId = feedResponse.data.id;
          
          console.log(`✅ تم نشر المنشور بنجاح مع جميع الصور! معرف المنشور: ${postId}`);
        } else {
          throw new Error('فشل في رفع أي صورة');
        }
        
        // تنظيف الذاكرة بعد الانتهاء
        if (global.gc) {
          try {
            global.gc();
            console.log(`🧹 تم تنظيف الذاكرة بعد معالجة جميع الصور`);
          } catch (e) {
            // تجاهل أي خطأ في تنظيف الذاكرة
          }
        }
      }
      
      // تحديث معلومات الوسائط في المنشور
      try {
        await post.updateMediaInfo(uploadedUrls, mediaBuffers.length > 1 ? 'multiple' : 'image');
      } catch (updateError) {
        console.error('⚠️ خطأ في تحديث معلومات الوسائط:', updateError.message);
        // نستمر حتى لو فشل تحديث معلومات الوسائط
      }
      
      // تحديث معرف المنشور وحالته
      if (postId) {
        post.postId = postId;
        post.facebookId = postId;
        await post.setSuccess();
      } else {
        throw new Error('لم يتم الحصول على معرف المنشور من فيسبوك');
      }
      
      console.log(`✅ تم إكمال عملية نشر الصور بنجاح! معرف المنشور: ${postId}`);
      return postId;
    } catch (error) {
      await post.setError(error.message, 'PHOTO_UPLOAD_ERROR');
      throw error;
    }
  } catch (error) {
    console.error('❌ خطأ في إنشاء منشور الصور:', error);
    throw error;
  }
};

// 🎥 إنشاء منشور فيديو
const createVideoPost = async (message, videoBuffer, commentReply, privateMessage) => {
  try {
    validatePageAccessToken();
    
    // التحقق من وجود فيديو
    if (!videoBuffer) {
      throw new Error('لم يتم توفير أي فيديو للمنشور');
    }
    
    // إنشاء منشور جديد في قاعدة البيانات
    const post = new Post({
      message: message || '',
      commentReply: commentReply || '',
      privateMessage: privateMessage || '',
      status: 'draft',
      type: 'video',
      isVideo: true
    });

    // حفظ المنشور المؤقت
    await post.save();

    try {
      console.log('🎥 بدء عملية رفع ونشر الفيديو...');
      
      // رفع الفيديو إلى Cloudinary أولاً
      const uploadResult = await new Promise((resolve, reject) => {
        const uploadStream = cloudinary.v2.uploader.upload_stream(
          {
            resource_type: "video",
            folder: "facebook_videos",
            overwrite: true,
            format: "mp4",
            transformation: [
              { quality: "auto" },
              { fetch_format: "auto" }
            ]
          },
          (error, result) => {
            if (error) {
              console.error('❌ خطأ في رفع الفيديو إلى Cloudinary:', error);
              reject(error);
            } else {
              console.log('✅ تم رفع الفيديو إلى Cloudinary:', result.secure_url);
              resolve(result);
            }
          }
        );

        // كتابة البيانات إلى التدفق
        uploadStream.end(videoBuffer);
      });

      // تحديث معلومات الوسائط في المنشور
      await post.updateMediaInfo([uploadResult.secure_url], 'video');

      // رفع الفيديو إلى فيسبوك
      const formData = new FormData();
      formData.append('source', videoBuffer, {
        filename: `video_${Date.now()}.mp4`,
        contentType: 'video/mp4'
      });
      
      // إضافة النص إذا وجد
      if (message) {
        formData.append('description', message);
      } else {
        // تجنب الأخطاء بإضافة وصف فارغ
        formData.append('description', '');
      }
      
      // إضافة عنوان افتراضي
      formData.append('title', message || 'فيديو جديد');
      
      const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/videos`;
      
      // معالجة رؤوس النموذج بطريقة متوافقة
      let headers = { 'Content-Type': 'multipart/form-data' };
      try {
        // استخدام getHeaders إذا كان متاحًا
        if (typeof formData.getHeaders === 'function') {
          headers = formData.getHeaders();
        }
      } catch (e) {
        console.log('ℹ️ تم تجاهل خطأ في الحصول على رؤوس النموذج:', e.message);
      }
      
      // تنفيذ عدة محاولات للرفع
      let response;
      let lastError;
      const MAX_VIDEO_RETRIES = 3;
      
      for (let attempt = 1; attempt <= MAX_VIDEO_RETRIES; attempt++) {
        try {
          console.log(`🔄 محاولة رفع الفيديو ${attempt}/${MAX_VIDEO_RETRIES}...`);
          
          response = await makeRequestWithRetry({
            method: 'post',
            url,
            data: formData,
            params: { access_token: PAGE_ACCESS_TOKEN },
            headers: headers,
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            timeout: 120000 // زيادة مهلة الانتظار إلى دقيقتين لملفات الفيديو
          });
          
          break; // إذا نجح، نخرج من الحلقة
        } catch (error) {
          lastError = error;
          
          // التحقق من نوع الخطأ
          if (
            error.code === 'ECONNABORTED' || 
            error.code === 'ECONNRESET' || 
            error.code === 'ETIMEDOUT' || 
            error.message === 'socket hang up' ||
            error.message.includes('timeout') ||
            (error.response?.status >= 500 && error.response?.status < 600)
          ) {
            if (attempt < MAX_VIDEO_RETRIES) {
              const delayMs = 5000 * attempt; // تأخير متزايد: 5 ثواني، 10 ثواني، 15 ثانية
              console.log(`❌ فشلت محاولة رفع الفيديو: ${error.message}. إعادة المحاولة بعد ${delayMs}ms...`);
              await sleep(delayMs);
              continue;
            }
          }
          
          // لرمي الخطأ في نهاية الحلقة
          break;
        }
      }
      
      if (!response) {
        if (lastError) {
          console.error('❌ فشلت جميع محاولات رفع الفيديو:', lastError.message);
          throw lastError;
        } else {
          throw new Error('فشل في رفع الفيديو بعد عدة محاولات');
        }
      }

      // تحديث معرف المنشور وحالته
      post.postId = response.data.id;
      post.facebookId = response.data.id;
      await post.setSuccess();

      console.log(`✅ تم نشر المنشور مع الفيديو بنجاح! معرف المنشور: ${response.data.id}`);
      return response.data.id;
    } catch (error) {
      await post.setError(error.message, 'VIDEO_UPLOAD_ERROR');
      
      console.error('❌ خطأ في رفع الفيديو:', error.response?.data || error.message);
      if (error.message === 'socket hang up' || error.code === 'ECONNABORTED') {
        throw new Error(`فشل في رفع الفيديو: انقطع الاتصال أثناء الرفع. يرجى المحاولة مرة أخرى لاحقًا.`);
      } else if (error.response && error.response.data && error.response.data.error) {
        throw new Error(`فشل في تحميل الفيديو: ${error.response.data.error.message}`);
      } else {
        throw error;
      }
    }
  } catch (error) {
    console.error('❌ خطأ في إنشاء منشور الفيديو:', error);
    throw error;
  }
};

export default {
  createFacebookPost,
  sendCommentReply,
  sendPrivateReply,
  getActiveCustomers,
  createTextPost,      // إضافة الدالة الجديدة
  createPhotoPost,     // إضافة الدالة الجديدة
  createVideoPost,     // إضافة الدالة الجديدة
  sendBulkMessageToActiveCustomers,
  requestMarketingOptIn,
  sendMessageToPSID,
  sendCustomMessage,
  sendMultipleImages,
  sendTextMessage,
  sendImageMessage,
  sendVideoMessage,
  sendAudioMessage,
  getUserProfile,
  getFacebookLabels,
  createFacebookLabel,
  associateLabelWithUser,
  getLabelDetails,
  getCustomerLabels,
  syncCustomerLabelsWithFacebook,
  getPagePosts,
  updatePostAutoReply,
  cancelPostAutoReply // إضافة الدالة الجديدة للتصدير
};