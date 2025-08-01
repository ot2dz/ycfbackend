import Post from '../models/postModel.js';
import * as dotenv from 'dotenv';
dotenv.config();
import Customer from '../models/customerModel.js';
import facebookService from '../services/facebookService.js';
import keywordService from '../services/keywordService.js';
import fieldKeywordService from '../services/fieldKeywordService.js';
import autoOptInService from '../services/autoOptInService.js';
import AutoOptInSettings from '../models/autoOptInSettingsModel.js';
import { handleOptInConversion } from '../services/autoReminderService.js';
import CustomField from '../models/customFieldModel.js';

const PAGE_ID = process.env.PAGE_ID;

// تنسيق عرض التاريخ
const formatDate = (date) => {
  return new Date(date).toLocaleString('ar-SA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
};

const verifyWebhook = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode && token === process.env.FB_VERIFY_TOKEN) {
    console.log('✅ تم التحقق من Webhook بنجاح!');
    res.status(200).send(challenge);
  } else {
    console.log('❌ فشل التحقق من Webhook!');
    res.sendStatus(403);
  }
};

// معالجة الموافقة على الرسائل التسويقية
const handleMarketingOptin = async (messagingEvent) => {
  try {
    const psid = messagingEvent.sender.id;
    const optin = messagingEvent.optin;

    console.log('\n==== ✅ تم استلام موافقة تسويقية جديدة ====');
    console.log(`📱 معرف المستخدم: ${psid}`);
    console.log(`🔑 توكن الإشعارات: ${optin.notification_messages_token}`);
    console.log(`📅 تاريخ الانتهاء: ${formatDate(optin.token_expiry_timestamp)}`);

    // التحقق من نوع الموافقة وصلاحية التوكن
    const isValidToken = optin.type === 'notification_messages' && 
                        optin.notification_messages_token && 
                        optin.token_expiry_timestamp;

    if (isValidToken) {
      // تحديث/إنشاء سجل العميل في قاعدة البيانات
      const customerData = {
        marketing_opt_in_status: 'OPTED_IN',
        notification_token: optin.notification_messages_token,
        token_expiry: new Date(optin.token_expiry_timestamp),
        timezone: optin.notification_messages_timezone,
        last_token_update: new Date(),
        title: optin.title || 'التحديثات والعروض الترويجية',
        updated_time: new Date(),
        last_activity: new Date()
      };

      // محاولة تحديث العميل
      try {
        const updatedCustomer = await Customer.findOneAndUpdate(
          { psid },
          { $set: customerData },
          { new: true, upsert: true }
        );

        // التحقق من نجاح الحفظ
        const verifyCustomer = await Customer.findOne({ psid });
        
        if (!verifyCustomer) {
          throw new Error('فشل في العثور على العميل بعد التحديث');
        }

        // التحقق من صحة التوكن
        const isTokenValid = verifyCustomer.validateMarketingToken();
        
        console.log('✅ تم تحديث بيانات العميل بنجاح');
        console.log(`🔄 حالة الاشتراك: ${verifyCustomer.marketing_opt_in_status}`);
        console.log(`✓ صلاحية التوكن: ${isTokenValid ? 'صالح' : 'غير صالح'}`);

        // معالجة التحويل بواسطة خدمة الرسائل التذكيرية التلقائية
        try {
          console.log(`🔄 تسجيل تحويل الرسالة التذكيرية...`);
          await handleOptInConversion(psid);
        } catch (reminderError) {
          console.error('❌ خطأ في معالجة تحويل الرسالة التذكيرية:', reminderError);
        }

        // إرسال رسالة تأكيد للعميل بعد الموافقة على التسويق
        // جلب معلومات الملف الشخصي للمستخدم
        let customerName = 'عزيزي العميل';
        try {
          console.log(`🔍 جلب اسم العميل...`);
          const profileResponse = await facebookService.getUserProfile(psid);
          
          if (profileResponse.success) {
            customerName = profileResponse.name || 'عزيزي العميل';
            console.log(`✅ اسم العميل: ${customerName}`);
          }
        } catch (profileError) {
          console.error('❌ تعذر جلب اسم العميل');
        }
        
        // إرسال رسالة التأكيد المخصصة للعميل
        try {
          console.log(`📤 إرسال رسالة التأكيد...`);
          const confirmationResult = await autoOptInService.sendConfirmationMessage(psid, customerName);
          
          if (confirmationResult) {
            console.log(`✅ تم إرسال رسالة التأكيد بنجاح`);
          } else {
            console.log(`❌ فشل إرسال الرسالة المخصصة، محاولة إرسال رسالة بسيطة...`);
            await facebookService.sendTextMessage(
              psid, 
              `شكراً ${customerName}! تم تفعيل اشتراكك في الرسائل التسويقية.`
            );
          }
        } catch (confirmError) {
          console.error('❌ فشل إرسال رسالة التأكيد');
          
          try {
            await facebookService.sendTextMessage(psid, "شكراً لاشتراكك معنا!");
          } catch (finalError) {
            console.error('❌ تعذر إرسال أي رسالة تأكيد');
          }
        }

      } catch (dbError) {
        console.error('❌ خطأ في قاعدة البيانات:', dbError.message);
        throw dbError;
      }

    } else {
      console.log('⚠️ توكن غير صالح');
      console.log(`❌ تم تحديث حالة العميل إلى غير موافق`);
      
      await Customer.findOneAndUpdate(
        { psid },
        { 
          $set: { 
            marketing_opt_in_status: 'NOT_OPTED_IN',
            notification_token: null,
            last_token_update: new Date(),
            token_expiry: null,
            opt_out_reason: 'INVALID_TOKEN',
            updated_time: new Date()
          }
        },
        { new: true, upsert: true }
      );
    }
    console.log('==== انتهت معالجة الموافقة التسويقية ====\n');
  } catch (error) {
    console.error('❌ خطأ في معالجة موافقة التسويق:', error.message);
    console.error(error.stack);
    
    // إزالة الرد التلقائي للمستخدم في حالة حدوث خطأ
    // لا نرسل أي رسالة للمستخدم في هذه الحالة
  }
};

// معالجة الرسائل
const handleMessage = async (messagingEvent) => {
  try {
    const psid = messagingEvent.sender.id;
    const message = messagingEvent.message;

    console.log(`\n📩 رسالة جديدة من العميل ${psid}:`, message.text);

    // إضافة تحقق لمعرفة ما إذا كان المرسل هو الصفحة نفسها
    if (psid === PAGE_ID) {
      console.log(`⚠️ تم تجاهل رسالة من الصفحة نفسها (PAGE_ID: ${PAGE_ID})`);
      return;
    }

    // إضافة تحقق لمعرفة ما إذا كانت الرسالة مرسلة من النظام نفسه
    const isSystemMessage = message.app_id && (message.app_id === process.env.FB_APP_ID);
    
    if (isSystemMessage) {
      console.log(`ℹ️ تم تجاهل رسالة من النظام نفسه للعميل ${psid} - لن يتم جدولة طلب موافقة تلقائي`);
      return;
    }

    // جلب معلومات الملف الشخصي للمستخدم من فيسبوك
    let userProfile = { name: null, profile_pic: null };
    try {
      const profileResponse = await facebookService.getUserProfile(psid);
      if (profileResponse.success) {
        userProfile = {
          name: profileResponse.name,
          profile_pic: profileResponse.profile_pic
        };
        console.log('✅ تم جلب معلومات الملف الشخصي:', userProfile);
      } else {
        console.log('⚠️ تعذر جلب معلومات الملف الشخصي');
      }
    } catch (profileError) {
      console.error('❌ خطأ في جلب معلومات الملف الشخصي:', profileError);
    }

    // البحث عن العميل أو إنشاء عميل جديد
    let customer = await Customer.findOne({ psid });
    if (!customer) {
      customer = await Customer.create({
        psid,
        name: userProfile.name || `مستخدم ${psid.substring(0, 5)}`,
        profile_pic: userProfile.profile_pic
      });
    }

    // تحديث وقت آخر نشاط
    customer.updated_time = new Date();
    await customer.save();

    // معالجة الكلمات المفتاحية للحقول
    if (message.text === "2" && customer.activeFieldKeyword) {
      // إعادة تعيين الإجابات وبدء العملية من جديد
      await Customer.findOneAndUpdate(
        { psid },
        { 
          $set: { 
            fieldAnswers: [],
            currentQuestionOrder: 1
          }
        }
      );

      // إرسال رسالة تأكيد وبدء الأسئلة من جديد
      await facebookService.sendTextMessage(psid, "تم مسح إجاباتك السابقة. سنبدأ من جديد...");
      
      const fieldKeyword = await fieldKeywordService.getFieldKeywordById(customer.activeFieldKeyword);
      const firstQuestion = fieldKeyword.questions.find(q => q.order === 1);
      if (firstQuestion) {
        await facebookService.sendTextMessage(psid, firstQuestion.text);
      }
      return;
    }

    if (customer?.activeFieldKeyword) {
      // المستخدم في محادثة نشطة، معالجة الإجابة
      const fieldKeyword = await fieldKeywordService.getFieldKeywordById(customer.activeFieldKeyword);
      const currentQuestion = fieldKeyword.questions.find(q => q.order === customer.currentQuestionOrder);
      
      if (currentQuestion) {
        // التحقق من صحة الإجابة
        try {
          await fieldKeywordService.validateAnswer(fieldKeyword._id, customer.currentQuestionOrder, message.text);
          
          // جلب الحقل المخصص بشكل كامل
          const customField = await CustomField.findById(currentQuestion.customField);
          if (!customField) {
            throw new Error('الحقل المخصص غير موجود');
          }
          
          console.log('✅ تم العثور على الحقل المخصص:', {
            name: customField.name,
            variable: customField.variable,
            id: customField._id
          });
          
          // تخزين الإجابة
          try {
            const updateResult = await Customer.findOneAndUpdate(
              { psid },
              { 
                $push: { 
                  fieldAnswers: {
                    questionId: currentQuestion._id,
                    customField: customField._id, // استخدام معرف الحقل المخصص
                    variable: customField.variable,
                    answer: message.text,
                    answeredAt: new Date()
                  }
                }
              },
              { new: true, runValidators: true }
            );

            if (!updateResult) {
              throw new Error('فشل في تحديث إجابات العميل');
            }

            console.log('✅ تم حفظ الإجابة بنجاح');
          } catch (updateError) {
            console.error('❌ خطأ في حفظ الإجابة:', updateError);
            throw new Error('فشل في حفظ الإجابة');
          }

          // التحقق مما إذا كان هناك المزيد من الأسئلة
          const nextQuestion = fieldKeyword.questions.find(q => q.order === customer.currentQuestionOrder + 1);
          
          if (nextQuestion) {
            // إرسال السؤال التالي
            await facebookService.sendTextMessage(psid, nextQuestion.text);
            
            // تحديث ترتيب السؤال الحالي
            await Customer.findOneAndUpdate(
              { psid },
              { $inc: { currentQuestionOrder: 1 } }
            );
          } else {
            // تجميع الإجابات في رسالة النجاح
            let successMessage = fieldKeyword.successMessage;
            const answers = await Customer.findOne(
              { psid },
              { fieldAnswers: 1 }
            );
            
            // استبدال المتغيرات في رسالة النجاح بالقيم
            if (answers && answers.fieldAnswers) {
              answers.fieldAnswers.forEach(answer => {
                successMessage = successMessage.replace(
                  `{${answer.variable}}`,
                  answer.answer
                );
              });
            }
            
            // إرسال رسالة النجاح المخصصة
            await facebookService.sendTextMessage(psid, successMessage);
            
            // إعادة تعيين حالة المحادثة
            await Customer.findOneAndUpdate(
              { psid },
              { 
                $unset: { 
                  activeFieldKeyword: "",
                  currentQuestionOrder: ""
                }
              }
            );
          }
          
          return; // نخرج من الدالة لأننا عالجنا الإجابة
        } catch (validationError) {
          // إرسال رسالة الخطأ وإعادة طرح السؤال
          await facebookService.sendTextMessage(psid, validationError.message);
          await facebookService.sendTextMessage(psid, currentQuestion.text);
          return;
        }
      }
    } else {
      // المستخدم ليس في محادثة نشطة، البحث عن كلمة مفتاحية جديدة
      try {
        const fieldKeyword = await fieldKeywordService.getFieldKeywordByKeyword(message.text);
        if (fieldKeyword) {
          console.log('✅ تم العثور على كلمة مفتاحية للحقول:', fieldKeyword.name);

          // التحقق من وجود إجابات سابقة
          const existingAnswers = await Customer.findOne(
            { psid },
            { fieldAnswers: 1 }
          ).populate('fieldAnswers.customField', 'name variable');

          if (existingAnswers && existingAnswers.fieldAnswers && existingAnswers.fieldAnswers.length > 0) {
            // عرض الإجابات السابقة
            let answersMessage = "لديك معلومات مسجلة مسبقاً:\n\n";
            existingAnswers.fieldAnswers.forEach(answer => {
              // التحقق من وجود customField قبل الوصول إلى خاصية name
              const fieldName = answer.customField && answer.customField.name ? answer.customField.name : answer.variable;
              answersMessage += `${fieldName}: ${answer.answer}\n`;
            });
            answersMessage += "\nإذا كنت تريد تحديث معلوماتك، أرسل الرقم 2";

            await facebookService.sendTextMessage(psid, answersMessage);
            
            // تخزين الكلمة المفتاحية النشطة للاستخدام لاحقاً
            await Customer.findOneAndUpdate(
              { psid },
              { 
                $set: { 
                  activeFieldKeyword: fieldKeyword._id
                }
              }
            );
          } else {
            // إرسال رسالة الترحيب وبدء الأسئلة
            await facebookService.sendTextMessage(psid, fieldKeyword.welcomeMessage);
            
            // إرسال السؤال الأول
            const firstQuestion = fieldKeyword.questions.find(q => q.order === 1);
            if (firstQuestion) {
              await facebookService.sendTextMessage(psid, firstQuestion.text);
            }
            
            // تخزين حالة المحادثة للمتابعة
            await Customer.findOneAndUpdate(
              { psid },
              { 
                $set: { 
                  activeFieldKeyword: fieldKeyword._id,
                  currentQuestionOrder: 1
                }
              }
            );
          }
          
          return; // نخرج من الدالة لأننا وجدنا كلمة مفتاحية للحقول
        }
      } catch (error) {
        // لا نقوم بعمل أي شيء هنا، فقط نتابع للبحث عن كلمات مفتاحية عادية
        console.log('ℹ️ لم يتم العثور على كلمة مفتاحية للحقول مطابقة للرسالة:', message.text);
      }
    }

    // إذا لم نجد كلمة مفتاحية للحقول، نتابع مع الكلمات المفتاحية العادية
    if (message.text) {
      try {
        const matchingKeywords = await keywordService.findMatchingKeywords(message.text);
        if (matchingKeywords && matchingKeywords.length > 0) {
          const keyword = matchingKeywords[0]; // نستخدم أول كلمة مفتاحية مطابقة
          await keywordService.sendKeywordResponse(psid, keyword);
        } else {
          // لم يتم العثور على أي كلمة مفتاحية مطابقة
          
          // إزالة الرد التلقائي عند عدم وجود كلمات مفتاحية مطابقة
          // لا نرسل أي رسالة للمستخدم في هذه الحالة
        }
      } catch (error) {
        // تسجيل الخطأ فقط للتشخيص دون إظهار رسالة خطأ للمستخدم
        console.log(`⚠️ خطأ في البحث عن الكلمات المفتاحية: ${error.message}`);
      }
    }

    // جلب إعدادات الإرسال التلقائي من قاعدة البيانات
    const settings = await AutoOptInSettings.getSingletonSettings();
    
    // جدولة إرسال طلب الموافقة التسويقية للعميل بعد المدة المحددة
    // نتأكد من أن الرسالة ليست من النظام نفسه لتجنب الحلقات المتكررة
    if (settings.isEnabled && !isSystemMessage) {
      console.log(`🤖 تفعيل جدولة طلب الموافقة التلقائي للعميل ${psid}`);
      // إرسال كائن المرسل والرسالة للمعالجة
      await autoOptInService.processIncomingMessage({ id: psid }, message);
    }
  } catch (error) {
    // معالجة الاستثناءات الرئيسية مع تصنيف الأخطاء للتشخيص
    if (error.message.includes('الكلمة المفتاحية غير موجودة')) {
      console.log(`ℹ️ معالجة رسالة: كلمة مفتاحية غير موجودة للنص "${message.text || 'فارغ'}"`);
    } else if (error.name === 'ValidationError') {
      console.log(`⚠️ خطأ في التحقق من صحة البيانات: ${error.message}`);
    } else if (error.name === 'MongoError' || error.name === 'MongoServerError') {
      console.log(`⚠️ خطأ في قاعدة البيانات: ${error.message}`);
    } else {
      console.error(`❌ خطأ في معالجة الرسالة: ${error.message || error}`);
      console.error(error.stack);
    }
    
    // إزالة الرد التلقائي للمستخدم في حالة حدوث خطأ
    // لا نرسل أي رسالة للمستخدم في هذه الحالة
  }
};

/**
 * معالجة أحداث الردود السريعة والأزرار (postback)
 */
const handlePostback = async (messagingEvent) => {
  try {
    const psid = messagingEvent.sender.id;
    const postback = messagingEvent.postback;

    // تحسين سجلات التشخيص
    console.log('\n==================== 🔄 استلام postback ====================');
    console.log(`📱 من المستخدم PSID: ${psid}`);
    console.log('📦 محتويات الـ postback:', JSON.stringify(postback, null, 2));
    
    // التحقق من نوع الـ postback
    if (postback && postback.payload) {
      // قائمة موسعة من القيم المقبولة للموافقة على التسويق
      const marketingOptInPayloads = [
        'GET_MARKETING_UPDATES',
        'get_updates',
        'OPT_IN',
        'opt_in',
        'OPTIN',
        'optin',
        'YES',
        'yes',
        'SUBSCRIBE',
        'subscribe'
      ];
      
      const marketingOptInTitles = [
        'Get Update',
        'Get Updates',
        'Subscribe',
        'Opt In',
        'Yes',
        'موافق',
        'اشتراك',
        'نعم'
      ];
      
      const isOptInPayload = marketingOptInPayloads.includes(postback.payload);
      const isOptInTitle = postback.title && marketingOptInTitles.includes(postback.title);
      
      // فحص موسع للتأكد من أن هذا هو postback للاشتراك
      if (isOptInPayload || isOptInTitle) {
        console.log(`\n✅ العميل ${psid} وافق على تلقي الرسائل التسويقية`);
        console.log(`📝 نوع الموافقة: ${isOptInPayload ? 'عبر payload' : 'عبر العنوان'}`);
        console.log(`📝 قيمة المستلمة: ${isOptInPayload ? postback.payload : postback.title}`);
        
        // تحديث حالة العميل في قاعدة البيانات
        const updatedCustomer = await Customer.findOneAndUpdate(
          { psid },
          { 
            $set: { 
              marketing_consent: true,
              marketing_opt_in_status: 'OPTED_IN', // تحديث حالة الاشتراك
              notification_token: 'MANUAL_OPT_IN', // إشارة إلى أن الاشتراك كان يدويًا
              marketing_consent_date: new Date(),
              last_interaction: new Date(),
              updated_time: new Date()
            }
          },
          { new: true, upsert: true }
        );
        
        console.log(`✅ تم تحديث حالة العميل في قاعدة البيانات:`);
        console.log(`📊 الحالة الجديدة: ${updatedCustomer.marketing_opt_in_status}`);
        
        // جلب معلومات الملف الشخصي للمستخدم
        let customerName = 'عزيزي العميل';
        try {
          console.log(`🔍 جلب معلومات الملف الشخصي للمستخدم ${psid}...`);
          const profileResponse = await facebookService.getUserProfile(psid);
          
          if (profileResponse.success) {
            customerName = profileResponse.name || 'عزيزي العميل';
            console.log(`✅ تم جلب اسم العميل: ${customerName}`);
          } else {
            console.log(`⚠️ تعذر جلب اسم العميل: ${profileResponse.error || 'سبب غير معروف'}`);
          }
        } catch (error) {
          console.error('❌ خطأ في جلب معلومات الملف الشخصي:', error);
        }
        
        // إرسال رسالة التأكيد المخصصة للعميل
        try {
          console.log(`📨 جاري إرسال رسالة التأكيد المخصصة للعميل ${psid} باسم ${customerName}...`);
          const confirmationResult = await autoOptInService.sendConfirmationMessage(psid, customerName);
          
          if (confirmationResult) {
            console.log(`✅ تم إرسال رسالة التأكيد المخصصة بنجاح للعميل ${psid}`);
          } else {
            console.log(`❌ فشل في إرسال رسالة التأكيد المخصصة للعميل ${psid}`);
            
            // محاولة بديلة - إرسال رسالة نصية بسيطة
            console.log(`🔄 محاولة بديلة: إرسال رسالة نصية بسيطة...`);
            await facebookService.sendTextMessage(
              psid, 
              `شكراً ${customerName}! تم تفعيل اشتراكك في الرسائل التسويقية.`
            );
          }
        } catch (confirmError) {
          console.error('❌ خطأ غير متوقع في إرسال رسالة التأكيد:', confirmError);
          
          // محاولة أخيرة باستخدام إرسال بسيط
          try {
            console.log(`🔄 محاولة أخيرة: إرسال رسالة بسيطة...`);
            await facebookService.sendTextMessage(psid, "شكراً لاشتراكك معنا!");
          } catch (finalError) {
            console.error('❌ فشل في جميع محاولات إرسال رسالة التأكيد:', finalError);
          }
        }
        
        console.log('==============================================================\n');
      } else {
        console.log(`ℹ️ تم استلام postback آخر غير متعلق بالاشتراك: ${postback.payload || postback.title}`);
      }
    }
  } catch (error) {
    console.error('❌ خطأ في معالجة الـ postback:', error);
  }
};

// معالجة تغييرات تصنيفات المستخدمين (إضافة أو إزالة)
const handleLabelChange = async (changeEvent) => {
  try {
    // التحقق من البيانات المطلوبة
    const value = changeEvent.value;
    if (!value || !value.user || !value.user.id || !value.label || !value.action) {
      console.log(`⚠️ بيانات تغيير التصنيف غير مكتملة:`, value);
      return;
    }

    const userPsid = value.user.id;
    const labelId = value.label.id;
    const labelName = value.label.page_label_name || 'تصنيف بدون اسم';
    const action = value.action; // 'add' أو 'remove'

    console.log(`\n==== 🏷️ تغيير تصنيف العميل ====`);
    console.log(`👤 معرف العميل (PSID): ${userPsid}`);
    console.log(`🏷️ التصنيف: ${labelName} (${labelId})`);
    console.log(`🔄 الإجراء: ${action === 'add' ? 'إضافة' : 'إزالة'}`);

    // استيراد نموذج CustomerLabel
    const CustomerLabel = (await import('../models/customerLabelModel.js')).default;
    
    // استيراد نموذج العميل
    const Customer = (await import('../models/customerModel.js')).default;
    
    // التحقق من وجود العميل أولاً، وإنشاء سجل جديد إذا لزم الأمر
    let customer = await Customer.findOne({ psid: userPsid });
    
    if (!customer && action === 'add') {
      console.log(`⚠️ العميل (${userPsid}) غير موجود في قاعدة البيانات. سيتم إنشاء سجل له.`);
      
      try {
        // محاولة جلب معلومات العميل من فيسبوك
        const facebookService = (await import('../services/facebookService.js')).default;
        const userProfile = await facebookService.getUserProfile(userPsid);
        
        if (userProfile.success) {
          // إنشاء سجل جديد باستخدام المعلومات من فيسبوك
          customer = await Customer.create({
            psid: userPsid,
            name: userProfile.name || 'عميل بدون اسم',
            profile_pic: userProfile.profile_pic,
            created_at: new Date(),
            updated_time: new Date(),
            labels: []
          });
          
          console.log(`✅ تم إنشاء سجل جديد للعميل (${userPsid}) باسم "${customer.name}"`);
        } else {
          // إنشاء سجل بمعلومات أساسية فقط
          customer = await Customer.create({
            psid: userPsid,
            name: 'عميل بدون اسم',
            created_at: new Date(),
            updated_time: new Date(),
            labels: []
          });
          
          console.log(`⚠️ تم إنشاء سجل أساسي للعميل (${userPsid}) بدون معلومات إضافية`);
        }
      } catch (createError) {
        console.error(`❌ فشل في إنشاء سجل للعميل (${userPsid}):`, createError);
        
        // الاستمرار في محاولة إضافة التصنيف حتى لو فشل إنشاء سجل العميل
        console.log(`🔄 سنحاول إضافة التصنيف في نموذج CustomerLabel على الرغم من ذلك.`);
      }
    } else if (!customer && action === 'remove') {
      console.log(`⚠️ محاولة إزالة تصنيف من عميل غير موجود (${userPsid}) - ليس هناك حاجة للإجراء`);
    }

    if (action === 'add') {
      try {
        // إضافة التصنيف للعميل في نموذج CustomerLabel
        await CustomerLabel.addLabelToCustomer(userPsid, labelId, labelName);
        console.log(`✓ تم إضافة التصنيف في نموذج CustomerLabel`);
      } catch (labelError) {
        console.error(`❌ فشل في إضافة التصنيف في نموذج CustomerLabel:`, labelError);
      }
      
      try {
        // إضافة التصنيف للعميل في نموذج Customer
        await Customer.addLabelToCustomer(userPsid, labelId, labelName);
        console.log(`✓ تم إضافة التصنيف في نموذج Customer`);
      } catch (customerError) {
        console.error(`❌ فشل في إضافة التصنيف في نموذج Customer:`, customerError);
      }
      
      console.log(`✅ اكتملت عملية إضافة التصنيف "${labelName}" للعميل ${userPsid}`);
    } else if (action === 'remove') {
      try {
        // إزالة التصنيف من العميل في نموذج CustomerLabel
        await CustomerLabel.removeLabelFromCustomer(userPsid, labelId);
        console.log(`✓ تم إزالة التصنيف من نموذج CustomerLabel`);
      } catch (labelError) {
        console.error(`❌ فشل في إزالة التصنيف من نموذج CustomerLabel:`, labelError);
      }
      
      try {
        // إزالة التصنيف من العميل في نموذج Customer
        await Customer.removeLabelFromCustomer(userPsid, labelId);
        console.log(`✓ تم إزالة التصنيف من نموذج Customer`);
      } catch (customerError) {
        console.error(`❌ فشل في إزالة التصنيف من نموذج Customer:`, customerError);
      }
      
      console.log(`✅ اكتملت عملية إزالة التصنيف "${labelName}" من العميل ${userPsid}`);
    } else {
      console.warn(`⚠️ إجراء غير معروف: ${action}`);
    }

    console.log(`==== انتهت معالجة تغيير التصنيف ====\n`);
  } catch (error) {
    console.error(`❌ خطأ في معالجة تغيير التصنيف:`, error);
  }
};

// معالجة كل الأحداث الواردة من Webhook
const handleWebhook = async (req, res) => {
  try {
    const body = req.body;

    if (body.object === 'page') {
      for (const entry of body.entry) {
        // معالجة الرسائل والموافقات التسويقية
        if (entry.messaging) {
          for (const messagingEvent of entry.messaging) {
            if (messagingEvent.optin) {
              await handleMarketingOptin(messagingEvent);
            } else if (messagingEvent.message) {
              await handleMessage(messagingEvent);
            } else if (messagingEvent.postback) {
              await handlePostback(messagingEvent);
            }
          }
        }

        // معالجة التعليقات والتغييرات الأخرى
        if (entry.changes && Array.isArray(entry.changes)) {
          for (const change of entry.changes) {
            // معالجة تغييرات تصنيفات المستخدمين (inbox_labels) - من webhook v12.0 وما فوق
            if (change.field === 'inbox_labels') {
              await handleLabelChange(change);
            }
            // معالجة التعليقات
            else if (change.field === 'feed') {
              const value = change.value;

              if (value.item === 'comment' && value.verb === 'add' && value.from.id !== PAGE_ID) {
                try {
                  const post = await Post.findOne({ postId: value.post_id });
                  if (!post) {
                    console.log(`⚠️ تعليق على منشور غير مسجل: ${value.post_id}`);
                    continue;
                  }

                  console.log('\n==== 📩 تعليق جديد ====');
                  console.log(`👤 المستخدم: ${value.from.name}`);

                  // إرسال الرد على التعليق إذا كان موجوداً
                  if (post.commentReply && post.commentReply.trim() !== '') {
                    try {
                      await facebookService.sendCommentReply(value.comment_id, post.commentReply);
                      console.log(`✅ تم إرسال الرد على التعليق بنجاح`);
                    } catch (commentError) {
                      console.error(`❌ خطأ في إرسال الرد على التعليق:`, commentError.response?.data || commentError.message);
                    }
                  } else {
                    console.log(`ℹ️ لا يوجد رد تلقائي مضبوط لهذا المنشور`);
                  }

                  // إرسال الرسالة الخاصة إذا كانت موجودة
                  if (post.privateMessage && post.privateMessage.trim() !== '') {
                    try {
                      await facebookService.sendPrivateReply(value.comment_id, post.privateMessage);
                      console.log(`✅ تم إرسال الرسالة الخاصة بنجاح`);
                    } catch (privateError) {
                      console.error(`❌ خطأ في إرسال الرسالة الخاصة:`, privateError.response?.data || privateError.message);
                      
                      // محاولة إرسال رسالة مباشرة إذا فشل إرسال الرسالة الخاصة
                      if (value.from && value.from.id) {
                        try {
                          console.log(`🔄 محاولة بديلة: إرسال رسالة مباشرة للمستخدم...`);
                          await facebookService.sendTextMessage(value.from.id, post.privateMessage);
                          console.log(`✅ تم إرسال الرسالة المباشرة بنجاح`);
                        } catch (directMessageError) {
                          console.error(`❌ خطأ في إرسال الرسالة المباشرة:`, directMessageError.response?.data || directMessageError.message);
                        }
                      }
                    }
                  } else {
                    console.log(`ℹ️ لا توجد رسالة خاصة مضبوطة لهذا المنشور`);
                  }
                  
                  console.log('==== انتهت معالجة التعليق ====\n');
                } catch (error) {
                  console.error(`❌ خطأ في معالجة التعليق:`, error);
                }
              }
            }
          }
        }
      }
    }

    // الرد بحالة 200 على كل الأحداث
    res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('❌ خطأ في معالجة Webhook:', error.message);
    res.sendStatus(500);
  }
};

export default {
  verifyWebhook,
  handleWebhook
};