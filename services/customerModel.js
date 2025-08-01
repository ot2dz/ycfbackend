import mongoose from 'mongoose';

const CustomerSchema = new mongoose.Schema({
  // البيانات الأساسية للعميل
  psid: { type: String, required: true, unique: true }, // معرف العميل في فيسبوك (Page-Scoped ID)
  name: { type: String, required: true }, // اسم العميل
  profile_pic: { type: String, required: false }, // صورة العميل
  
  // معلومات النشاط والتفاعل
  updated_time: { type: Date, default: Date.now }, // وقت آخر تحديث/تفاعل
  last_activity: { type: Date, required: false }, // وقت آخر نشاط
  last_interaction: { type: Date }, // آخر تفاعل
  last_message: { type: String }, // آخر رسالة
  conversation_id: { type: String, required: false }, // معرف آخر محادثة

  // معلومات الحقول المخصصة
  activeFieldKeyword: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'FieldKeyword',
    required: false 
  },
  currentQuestionOrder: { 
    type: Number,
    required: false 
  },
  fieldAnswers: [{
    questionId: { 
      type: mongoose.Schema.Types.ObjectId,
      required: true 
    },
    customField: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CustomField',
      required: true
    },
    variable: {
      type: String,
      required: true
    },
    answer: { 
      type: String,
      required: true 
    },
    answeredAt: { 
      type: Date,
      default: Date.now 
    }
  }],

  // معلومات الموافقة والتسويق
  marketing_opt_in_status: { 
    type: String, 
    enum: ['OPTED_IN', 'NOT_OPTED_IN', 'PENDING', 'NOT_ELIGIBLE'], 
    default: 'NOT_OPTED_IN' 
  },
  
  // معلومات توكن التسويق
  notification_token: { 
    type: String, 
    required: false 
  },
  token_expiry: { 
    type: Date,
    required: false
  },
  last_token_update: {
    type: Date,
    required: false
  },
  timezone: {
    type: String,
    required: false
  },
  title: {
    type: String,
    default: 'التحديثات والعروض الترويجية'
  },
  opt_out_reason: {
    type: String,
    required: false
  },
  
  // حالة صلاحية الـ PSID
  is_valid_psid: {
    type: Boolean,
    default: true
  },
  invalid_psid_reason: {
    type: String,
    required: false
  },
  last_error_date: {
    type: Date,
    required: false
  },
  
  // تصنيفات العميل
  labels: [{
    labelId: { type: String, required: true },
    labelName: { type: String, required: true },
    addedAt: { type: Date, default: Date.now }
  }],
  
  // تاريخ المزامنة والإنشاء
  last_synced: { type: Date, default: Date.now }, // آخر مرة تم فيها مزامنة البيانات
  created_at: { type: Date, default: Date.now } // تاريخ إنشاء السجل
});

// إضافة فهارس مهمة
CustomerSchema.index({ updated_time: -1 });
CustomerSchema.index({ marketing_opt_in_status: 1 });
CustomerSchema.index({ notification_token: 1 });
CustomerSchema.index({ token_expiry: 1 });
CustomerSchema.index({ 'labels.labelId': 1 });

// دالة ساكنة لتحديث العملاء بناءً على البيانات المجلوبة من فيسبوك
CustomerSchema.statics.syncFromFacebookData = async function(customersArray) {
  if (!customersArray || !Array.isArray(customersArray)) {
    throw new Error('البيانات المُمررة غير صالحة');
  }

  const now = new Date();
  const bulkOps = [];

  for (const customer of customersArray) {
    if (!customer.psid && !customer.id) {
      continue;
    }

    const psid = customer.psid || customer.id;

    bulkOps.push({
      updateOne: {
        filter: { psid: psid },
        update: {
          $set: {
            name: customer.name || 'غير معروف',
            profile_pic: customer.profile_pic || null,
            updated_time: new Date(customer.updated_time || now),
            last_activity: customer.last_activity ? new Date(customer.last_activity) : now,
            conversation_id: customer.conversation_id || null,
            last_synced: now
          },
          $setOnInsert: {
            marketing_opt_in_status: 'NOT_OPTED_IN',
            created_at: now
          }
        },
        upsert: true
      }
    });
  }

  if (bulkOps.length > 0) {
    const result = await this.bulkWrite(bulkOps);
    return {
      matched: result.matchedCount,
      modified: result.modifiedCount,
      inserted: result.upsertedCount,
      total: bulkOps.length
    };
  }

  return { matched: 0, modified: 0, inserted: 0, total: 0 };
};

// دالة للحصول على العملاء النشطين خلال الـ 24 ساعة الماضية
CustomerSchema.statics.getActiveCustomers = async function() {
  const oneDayAgo = new Date();
  oneDayAgo.setDate(oneDayAgo.getDate() - 1);

  // نقوم بجلب جميع العملاء النشطين في آخر 24 ساعة بغض النظر عن حالة صلاحية PSID
  // هذا يضمن أن جميع العملاء معروضين في الواجهة
  return this.find({
    updated_time: { $gte: oneDayAgo }
  }).sort({ updated_time: -1 });
};

// دالة للحصول على العملاء الموافقين على الرسائل التسويقية
CustomerSchema.statics.getOptedInCustomers = async function() {
  return this.find({
    marketing_opt_in_status: 'OPTED_IN',
    notification_token: { $exists: true, $ne: null },
    token_expiry: { $gt: new Date() } // التحقق من أن التوكن لم ينتهِ بعد
  }).sort({ updated_time: -1 });
};

// دالة للتحقق من صحة توكن التسويق
CustomerSchema.methods.validateMarketingToken = function() {
  if (!this.notification_token) return false;
  if (!this.token_expiry) return false;
  if (new Date() > this.token_expiry) return false;
  return true;
};

// دالة لإضافة تصنيف للعميل
CustomerSchema.statics.addLabelToCustomer = async function(psid, labelId, labelName) {
  try {
    console.log(`🏷️ إضافة تصنيف "${labelName}" (${labelId}) للعميل (${psid}) في نموذج العميل...`);
    
    // التحقق من وجود العميل وإنشائه إذا لم يكن موجوداً
    const result = await this.findOneAndUpdate(
      { psid },
      { 
        $addToSet: { 
          labels: { 
            labelId, 
            labelName, 
            addedAt: new Date() 
          } 
        },
        $setOnInsert: {
          name: 'عميل بدون اسم',
          created_at: new Date()
        }
      },
      { upsert: true, new: true }
    );
    
    console.log(`✅ تم تحديث تصنيفات العميل في نموذج العميل`);
    return result;
  } catch (error) {
    console.error(`❌ خطأ في إضافة تصنيف للعميل في نموذج العميل:`, error);
    return null;
  }
};

// دالة لإزالة تصنيف من العميل
CustomerSchema.statics.removeLabelFromCustomer = async function(psid, labelId) {
  try {
    console.log(`🏷️ إزالة تصنيف (${labelId}) من العميل (${psid}) في نموذج العميل...`);
    
    const result = await this.findOneAndUpdate(
      { psid },
      { $pull: { labels: { labelId } } },
      { new: true }
    );
    
    console.log(`✅ تم إزالة التصنيف من العميل في نموذج العميل`);
    return result;
  } catch (error) {
    console.error(`❌ خطأ في إزالة تصنيف من العميل في نموذج العميل:`, error);
    return null;
  }
};

// دالة لمزامنة تصنيفات العميل مع القائمة المحددة
CustomerSchema.statics.syncCustomerLabels = async function(psid, labels) {
  try {
    console.log(`🔄 مزامنة تصنيفات العميل (${psid}) في نموذج العميل...`);
    
    // تحويل مصفوفة التصنيفات إلى الصيغة المطلوبة
    const formattedLabels = labels.map(label => ({
      labelId: label.id,
      labelName: label.page_label_name || 'تصنيف بدون اسم',
      addedAt: new Date()
    }));
    
    // تحديث العميل بالتصنيفات الجديدة
    const result = await this.findOneAndUpdate(
      { psid },
      { $set: { labels: formattedLabels } },
      { new: true, upsert: true }
    );
    
    console.log(`✅ تمت مزامنة تصنيفات العميل في نموذج العميل`);
    return result;
  } catch (error) {
    console.error(`❌ خطأ في مزامنة تصنيفات العميل في نموذج العميل:`, error);
    return null;
  }
};

// دالة للحصول على تصنيفات عميل محدد
CustomerSchema.statics.getCustomerLabels = async function(psid) {
  try {
    const customer = await this.findOne({ psid }).select('labels');
    return customer?.labels || [];
  } catch (error) {
    console.error(`❌ خطأ في الحصول على تصنيفات العميل من نموذج العميل:`, error);
    return [];
  }
};

// دالة لإعادة تعيين حالة صلاحية PSID للعملاء
CustomerSchema.statics.resetPsidValidity = async function(customerIds = null) {
  try {
    console.log('🔄 إعادة تعيين حالة صلاحية PSID للعملاء...');
    
    // البحث على أساس معرفات محددة أو جميع العملاء الذين تم تصنيفهم كغير صالحين سابقاً
    const query = customerIds 
      ? { psid: { $in: customerIds } } 
      : { is_valid_psid: false };
    
    const result = await this.updateMany(
      query,
      { 
        $set: { 
          is_valid_psid: true 
        },
        $unset: {
          invalid_psid_reason: "",
          last_error_date: ""
        }
      }
    );
    
    console.log(`✅ تم إعادة تعيين حالة صلاحية PSID لـ ${result.modifiedCount} عميل`);
    return result;
  } catch (error) {
    console.error('❌ خطأ في إعادة تعيين حالة صلاحية PSID:', error);
    throw error;
  }
};

// دالة للحصول على قيمة متغير معين
CustomerSchema.methods.getVariableValue = function(variableName) {
  const answer = this.fieldAnswers.find(a => a.variable === variableName);
  return answer ? answer.answer : null;
};

// دالة لاستبدال المتغيرات في نص
CustomerSchema.methods.replaceVariablesInText = function(text) {
  if (!text) return text;
  
  let replacedText = text;
  this.fieldAnswers.forEach(answer => {
    const placeholder = `{${answer.variable}}`;
    replacedText = replacedText.replace(new RegExp(placeholder, 'g'), answer.answer);
  });
  
  return replacedText;
};

export default mongoose.model('Customer', CustomerSchema); 