import mongoose from 'mongoose';

const AutoReminderSettingsSchema = new mongoose.Schema({
  // سجل واحد فقط لإعدادات الرسائل التذكيرية التلقائية (singleton)
  isDefault: { type: Boolean, default: true, required: true },

  // الإعدادات الأساسية
  enabled: { type: Boolean, default: false },
  delaySeconds: { type: Number, default: 300, min: 1, max: 86400 }, // تغيير من دقائق إلى ثواني: 300 ثانية = 5 دقائق، الحد الأدنى 30 ثانية، الحد الأقصى 86400 ثانية = 24 ساعة
  
  // رسالة التذكير
  message: { 
    type: String, 
    default: "مرحباً! لاحظنا أنك لم تستجب لطلب الاشتراك في رسائلنا. يرجى الموافقة للحصول على أحدث العروض والتحديثات." 
  },
  
  // الوسائط المرفقة للتذكير
  mediaType: {
    type: String,
    enum: ['none', 'image', 'video'],
    default: 'none'
  },
  
  mediaUrl: {
    type: String,
    default: ''
  },
  
  // إحصائيات العمليات
  stats: {
    sent: { type: Number, default: 0 },
    conversions: { type: Number, default: 0 },
    pending: { type: Number, default: 0 }
  },
  
  // بيانات الإنشاء والتحديث
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// ضمان وجود سجل واحد فقط بقيمة isDefault = true
AutoReminderSettingsSchema.index({ isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

// دالة للحصول على السجل الوحيد أو إنشاء سجل جديد إذا لم يوجد
AutoReminderSettingsSchema.statics.getSingletonSettings = async function() {
  let settings = await this.findOne({ isDefault: true });
  
  if (!settings) {
    settings = await this.create({
      isDefault: true,
      enabled: false,
      delaySeconds: 300, // تغيير من دقائق إلى ثواني: 300 ثانية = 5 دقائق
      message: "مرحباً! لاحظنا أنك لم تستجب لطلب الاشتراك في رسائلنا. يرجى الموافقة بالضغط على الزر فوق للحصول على أحدث العروض والتحديثات.",
      mediaType: 'none',
      mediaUrl: ''
    });
    
    console.log('✅ تم إنشاء إعدادات الرسائل التذكيرية التلقائية الافتراضية');
  }
  
  return settings;
};

// دالة لتحديث الإعدادات
AutoReminderSettingsSchema.statics.updateSettings = async function(newSettings) {
  const settings = await this.findOneAndUpdate(
    { isDefault: true },
    { 
      $set: { 
        ...newSettings, 
        updatedAt: new Date() 
      } 
    },
    { new: true, upsert: true }
  );
  
  return settings;
};

// دالة لتحديث الإحصائيات
AutoReminderSettingsSchema.statics.updateStats = async function(stats) {
  const settings = await this.findOneAndUpdate(
    { isDefault: true },
    { 
      $set: { 
        'stats.sent': stats.sent !== undefined ? stats.sent : this.stats.sent,
        'stats.conversions': stats.conversions !== undefined ? stats.conversions : this.stats.conversions,
        'stats.pending': stats.pending !== undefined ? stats.pending : this.stats.pending,
        updatedAt: new Date() 
      } 
    },
    { new: true, upsert: true }
  );
  
  return settings;
};

// دالة لزيادة عدد الرسائل المرسلة
AutoReminderSettingsSchema.statics.incrementSentCount = async function() {
  const settings = await this.findOneAndUpdate(
    { isDefault: true },
    { 
      $inc: { 'stats.sent': 1 },
      $set: { updatedAt: new Date() } 
    },
    { new: true }
  );
  
  return settings;
};

// دالة لزيادة عدد التحويلات
AutoReminderSettingsSchema.statics.incrementConversionCount = async function() {
  const settings = await this.findOneAndUpdate(
    { isDefault: true },
    { 
      $inc: { 'stats.conversions': 1 },
      $set: { updatedAt: new Date() } 
    },
    { new: true }
  );
  
  return settings;
};

const AutoReminderSettings = mongoose.model('AutoReminderSettings', AutoReminderSettingsSchema);

export default AutoReminderSettings; 