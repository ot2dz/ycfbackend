import AutoOptInSettings from '../models/autoOptInSettingsModel.js';
import MarketingTemplate from '../models/marketingTemplateModel.js';
import Customer from '../models/customerModel.js';
import facebookService from './facebookService.js';
import * as dotenv from 'dotenv';
import axios from 'axios';
import { scheduleOptInReminder } from './autoReminderService.js';

dotenv.config();

const PAGE_ACCESS_TOKEN = process.env.FB_PAGE_ACCESS_TOKEN;

/**
 * معالجة الرسالة الواردة وتحديد ما إذا كان يجب جدولة طلب التسجيل التلقائي
 * @param {Object} sender - كائن يحتوي على معلومات المرسل مثل id
 * @param {Object} message - كائن الرسالة (اختياري)
 * @returns {Promise<void>}
 */
const processIncomingMessage = async (sender, message = null) => {
  try {
    // التحقق من صحة معرف المستخدم
    if (!sender || !sender.id || typeof sender.id !== 'string') {
      console.error('❌ خطأ في processIncomingMessage: معرف المستخدم (sender.id) غير صالح', sender);
      return;
    }

    const psid = sender.id;
    console.log(`\n==== 🔄 معالجة رسالة واردة من ${psid} ====`);

    // التحقق من أن المستخدم ليس الصفحة نفسها
    const PAGE_ID = process.env.PAGE_ID;
    if (psid === PAGE_ID) {
      console.error(`⛔ محاولة معالجة رسالة واردة من الصفحة نفسها (PAGE_ID: ${PAGE_ID}). تم تجاهل العملية.`);
      return;
    }

    // البحث أولاً عن العميل
    let customer;
    try {
      customer = await Customer.findOne({ psid });
    } catch (findError) {
      logCustomerError('البحث عن العميل', psid, findError);
      return;
    }
    
    if (!customer) {
      console.log(`⚠️ لم يتم العثور على العميل ${psid} - إنشاء سجل جديد`);
      // محاولة الحصول على معلومات الملف الشخصي من فيسبوك
      let customerName = 'عميل جديد';
      try {
        const profileResponse = await facebookService.getUserProfile(psid);
        if (profileResponse.success && profileResponse.name) {
          customerName = profileResponse.name;
          console.log(`✅ تم جلب اسم العميل من فيسبوك: ${customerName}`);
        }
      } catch (profileError) {
        console.error('❌ خطأ في جلب معلومات الملف الشخصي:', profileError);
      }
      
      // إنشاء سجل جديد للعميل
      try {
        customer = await Customer.create({
          psid,
          name: customerName,
          created_at: new Date(),
          updated_time: new Date(),
          last_interaction: new Date(),
          marketing_opt_in_status: 'NOT_OPTED_IN'
        });
        
        console.log(`✅ تم إنشاء سجل جديد للعميل ${psid}`);
      } catch (createError) {
        logCustomerError('إنشاء العميل', psid, createError);
        return;
      }
    } else {
      try {
        // تحديث آخر تفاعل للعميل الموجود
        customer.last_interaction = new Date();
        customer.updated_time = new Date();
        if (message && message.text) {
          customer.last_message = message.text;
        }
        await customer.save();
      } catch (updateError) {
        logCustomerError('تحديث العميل', psid, updateError);
        // نستمر في تنفيذ الدالة حتى لو فشل التحديث
      }
    }
    
    // جلب إعدادات الإرسال التلقائي
    const settings = await AutoOptInSettings.getSingletonSettings();
    
    // إذا كانت الميزة معطلة، لا نفعل شيئًا
    if (!settings.isEnabled) {
      console.log('⏸️ ميزة الإرسال التلقائي للموافقات التسويقية معطلة');
      return;
    }
    
    // التحقق من حالة العميل
    if (!customer) {
      console.log(`❓ لم يتم العثور على سجل للعميل بـ PSID: ${psid}`);
      return;
    }
    
    // التحقق مما إذا كان العميل مؤهلاً لطلب الموافقة
    // لا نرسل الطلب إذا كان العميل موافق بالفعل أو لديه طلب معلق
    if (customer.marketing_opt_in_status === 'OPTED_IN' || customer.marketing_opt_in_status === 'PENDING') {
      console.log(`ℹ️ العميل ${psid} حالة الموافقة: ${customer.marketing_opt_in_status} - لا يحتاج للطلب التلقائي`);
      return;
    }
    
    // احتساب وقت التأخير
    let delayMilliseconds = settings.delaySeconds * 1000;
    
    // إضافة تأخير عشوائي إذا كان مفعلاً
    if (settings.useRandomDelay) {
      const randomDelay = Math.floor(
        Math.random() * (settings.randomDelayMax - settings.randomDelayMin + 1) + settings.randomDelayMin
      );
      delayMilliseconds += randomDelay * 1000;
    }
    
    console.log(`⏰ جدولة طلب موافقة للعميل ${psid} بعد ${delayMilliseconds / 1000} ثانية`);
    
    // جدولة إرسال طلب الموافقة
    setTimeout(async () => {
      try {
        // البحث عن القالب الافتراضي
        const template = await MarketingTemplate.findOne({ is_default: true });
        
        if (!template) {
          console.log('⚠️ لم يتم العثور على قالب افتراضي للموافقة التسويقية');
          return;
        }
        
        // إرسال طلب الموافقة
        await sendOptInRequest(psid, template);
        
      } catch (error) {
        console.error(`❌ خطأ في إرسال طلب الموافقة التلقائية للعميل ${psid}:`, error);
      }
    }, delayMilliseconds);
    
  } catch (error) {
    console.error('❌ خطأ في معالجة الرسالة الواردة للإرسال التلقائي:', error);
  }
};

/**
 * دالة لإرسال طلب الموافقة التسويقية
 * @param {string} psid معرف المستخدم
 * @param {Object} template قالب طلب الموافقة
 */
const sendOptInRequest = async (psid, template) => {
  try {
    // التحقق من أن المستخدم ليس الصفحة نفسها
    const PAGE_ID = process.env.PAGE_ID;
    if (psid === PAGE_ID) {
      console.log(`⛔ محاولة إرسال طلب موافقة للصفحة نفسها (PAGE_ID: ${PAGE_ID}). تم تجاهل العملية.`);
      return;
    }
    
    // التحقق مرة أخرى من حالة العميل قبل الإرسال
    let customer;
    try {
      customer = await Customer.findOne({ psid });
    } catch (findError) {
      logCustomerError('البحث عن العميل', psid, findError);
      return;
    }
    
    if (!customer) {
      console.log(`⚠️ لم يتم العثور على العميل ${psid} - إنشاء سجل جديد قبل إرسال الطلب`);
      
      // محاولة الحصول على معلومات الملف الشخصي من فيسبوك
      let customerName = 'عميل جديد';
      try {
        const profileResponse = await facebookService.getUserProfile(psid);
        if (profileResponse.success && profileResponse.name) {
          customerName = profileResponse.name;
          console.log(`✅ تم جلب اسم العميل من فيسبوك: ${customerName}`);
        }
      } catch (profileError) {
        console.error('❌ خطأ في جلب معلومات الملف الشخصي:', profileError);
      }
      
      // إنشاء سجل جديد للعميل
      try {
        const newCustomer = await Customer.create({
          psid,
          name: customerName,
          created_at: new Date(),
          updated_time: new Date(),
          last_interaction: new Date(),
          marketing_opt_in_status: 'NOT_OPTED_IN'
        });
        
        console.log(`✅ تم إنشاء سجل جديد للعميل ${psid}`);
        
        // استمرار مع العميل الجديد
        await sendOptInRequestToCustomer(newCustomer, template);
      } catch (createError) {
        logCustomerError('إنشاء العميل', psid, createError);
      }
      return;
    }
    
    if (customer.marketing_opt_in_status === 'OPTED_IN' || customer.marketing_opt_in_status === 'PENDING') {
      console.log(`ℹ️ العميل ${psid} تغيرت حالته - لا يحتاج للطلب التلقائي`);
      return;
    }
    
    // استمرار مع العميل الموجود
    await sendOptInRequestToCustomer(customer, template);
    
  } catch (error) {
    console.error(`❌ خطأ في إرسال طلب الموافقة التسويقية:`, error.message);
    if (error.stack) {
      console.error('تتبع المكدس:', error.stack);
    }
  }
};

/**
 * إرسال طلب موافقة لعميل محدد
 * @param {Object} customer كائن العميل
 * @param {Object} template قالب طلب الموافقة
 */
const sendOptInRequestToCustomer = async (customer, template) => {
  try {
    console.log(`🔔 إرسال طلب موافقة تسويقية للعميل ${customer.psid} باستخدام القالب: ${template.title}`);
    
    // استخدام خدمة فيسبوك لإرسال طلب الموافقة
    const result = await facebookService.requestMarketingOptIn(customer.psid, template.title, customer.timezone || 'Africa/Cairo', template.image_url);
    
    if (result.success) {
      // تحديث حالة العميل إلى "معلق"
      customer.marketing_opt_in_status = 'PENDING';
      await customer.save();
      
      console.log(`✅ تم إرسال طلب الموافقة التسويقية بنجاح للعميل ${customer.psid}`);
      
      // جدولة رسالة تذكيرية إذا لم يستجب العميل
      scheduleOptInReminder(customer.psid, result.requestId || 'unknown');
    } else {
      console.log(`❌ فشل في إرسال طلب الموافقة التسويقية للعميل ${customer.psid}: ${result.message}`);
    }
  } catch (error) {
    console.error(`❌ خطأ في sendOptInRequestToCustomer:`, error.message);
    throw error;
  }
}

/**
 * إرسال رسالة تأكيد بعد موافقة العميل على تلقي الرسائل التسويقية
 * @param {string} psid - معرف المستخدم على الصفحة
 * @param {string} customerName - اسم العميل (اختياري)
 * @returns {Promise<boolean>} - قيمة تشير إلى نجاح أو فشل العملية
 */
const sendConfirmationMessage = async (psid, customerName = null) => {
  try {
    console.log('\n==== 📤 بدء إرسال رسالة التأكيد ====');
    // التحقق من صحة معرف المستخدم
    if (!psid || typeof psid !== 'string') {
      console.error('❌ خطأ في sendConfirmationMessage: معرف المستخدم (psid) غير صالح', psid);
      return false;
    }

    // التحقق من أن المستخدم ليس الصفحة نفسها
    const PAGE_ID = process.env.PAGE_ID;
    if (psid === PAGE_ID) {
      console.error(`⛔ محاولة إرسال رسالة تأكيد للصفحة نفسها (PAGE_ID: ${PAGE_ID}). تم تجاهل العملية.`);
      return false;
    }

    // جلب إعدادات التسجيل التلقائي للحصول على رسالة التأكيد
    const settings = await AutoOptInSettings.getSingletonSettings();

    // استخدام الرسالة المخصصة من الإعدادات أو الرسالة الافتراضية
    let confirmationMessageTemplate = settings.confirmationMessage || 'شكراً {name}! لقد تم تفعيل اشتراكك في الرسائل التسويقية.';

    // جلب معلومات العميل إذا لم يتم تمرير الاسم
    if (!customerName || customerName === '') {
      try {
        const customerData = await Customer.findOne({ psid });
        
        if (customerData && customerData.name) {
          customerName = customerData.name;
        } else {
          // محاولة جلب اسم المستخدم من الملف الشخصي على فيسبوك
          const profileResponse = await facebookService.getUserProfile(psid);
          
          if (profileResponse.success && profileResponse.name) {
            customerName = profileResponse.name;
          } else {
            customerName = 'عزيزي العميل';
            console.log(`⚠️ تعذر جلب اسم العميل، استخدام الاسم الافتراضي: ${customerName}`);
          }
        }
      } catch (error) {
        console.error('❌ خطأ في جلب معلومات العميل:', error);
        customerName = 'عزيزي العميل';
      }
    }

    // استبدال علامة {name} باسم العميل
    const personalizedMessage = confirmationMessageTemplate.replace(/{name}/g, customerName);

    // محاولة أولى - استخدام Facebook SDK لإرسال الرسالة
    try {
      console.log(`📤 إرسال رسالة التأكيد إلى ${psid}...`);
      const result = await facebookService.sendTextMessage(psid, personalizedMessage);
      
      if (result) {
        console.log(`✅ تم إرسال رسالة التأكيد بنجاح إلى ${psid}`);
        console.log('==== ✅ اكتمال إرسال رسالة التأكيد ====\n');
        return true;
      } else {
        throw new Error('فشل إرسال الرسالة النصية: لم يتم استلام رد صالح');
      }
    } catch (initialError) {
      console.error('❌ فشلت المحاولة الأولى لإرسال رسالة التأكيد:', initialError);
      
      // محاولة ثانية - استخدام طريقة بديلة لإرسال الرسالة
      try {
        console.log(`🔄 محاولة بديلة لإرسال رسالة التأكيد...`);
        
        // استخدام الطلب المباشر لـ Facebook Graph API
        const url = `https://graph.facebook.com/v18.0/me/messages`;
        const requestData = {
          recipient: { id: psid },
          message: { text: personalizedMessage },
          messaging_type: 'RESPONSE'
        };
        
        const headers = {
          'Content-Type': 'application/json'
        };

        // استخدام المكتبة المستخدمة لإرسال الطلبات في المشروع
        const response = await axios.post(
          `${url}?access_token=${PAGE_ACCESS_TOKEN}`,
          requestData,
          { headers }
        );
        
        if (response.status === 200) {
          console.log(`✅ المحاولة البديلة: تم إرسال رسالة التأكيد بنجاح إلى ${psid}`);
          console.log('==== ✅ اكتمال إرسال رسالة التأكيد ====\n');
          return true;
        } else {
          console.error(`❌ المحاولة البديلة: فشل إرسال الرسالة، الحالة: ${response.status}`);
          return false;
        }
      } catch (fallbackError) {
        console.error('❌ فشلت المحاولة البديلة لإرسال رسالة التأكيد:', fallbackError);
        console.log('==== ❌ فشل إرسال رسالة التأكيد ====\n');
        return false;
      }
    }
  } catch (error) {
    console.error('❌ خطأ غير متوقع في sendConfirmationMessage:', error);
    console.log('==== ❌ فشل إرسال رسالة التأكيد ====\n');
    return false;
  }
};

/**
 * دالة مساعدة للتعامل مع أخطاء إنشاء العملاء
 * @param {string} operation اسم العملية
 * @param {string} psid معرف المستخدم
 * @param {Error} error كائن الخطأ
 */
const logCustomerError = (operation, psid, error) => {
  console.error(`❌ خطأ في ${operation} للعميل ${psid}:`);
  console.error('رسالة الخطأ:', error.message);
  
  if (error.name) {
    console.error('نوع الخطأ:', error.name);
  }
  
  if (error.code) {
    console.error('رمز الخطأ:', error.code);
  }
  
  if (error.keyPattern) {
    console.error('نمط المفتاح المكرر:', JSON.stringify(error.keyPattern));
  }
  
  if (error.stack) {
    console.error('تتبع المكدس:', error.stack);
  }
};

// Export funciones individuales y objeto por defecto
export { processIncomingMessage, sendOptInRequest, sendOptInRequestToCustomer, sendConfirmationMessage, logCustomerError };
export default { processIncomingMessage, sendOptInRequest, sendOptInRequestToCustomer, sendConfirmationMessage, logCustomerError }; 