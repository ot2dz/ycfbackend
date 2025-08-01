import mongoose from 'mongoose';

const AutoOptinSettingsSchema = new mongoose.Schema({
  // سجل واحد فقط لإعدادات الإرسال التلقائي (singleton)
  isDefault: { type: Boolean, default: true, required: true },

  // الإعدادات الأساسية
  isEnabled: { type: Boolean, default: true },
  delaySeconds: { type: Number, default: 10, min: 10 },
  
  // دعم التأخير العشوائي
  useRandomDelay: { type: Boolean, default: false },
  randomDelayMin: { type: Number, default: 30, min: 10 },
  randomDelayMax: { type: Number, default: 120, min: 30 },
  
  // القالب المرتبط
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketingTemplate' },
  
  // رسالة التأكيد بعد الاشتراك
  confirmationMessage: { 
    type: String, 
    default: "شكراً لك {name}! سيتم إرسال كل ما هو جديد إليك عبر المسنجر أولاً بأول." 
  },
  
  // بيانات الإنشاء والتحديث
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// ضمان وجود سجل واحد فقط بقيمة isDefault = true
AutoOptinSettingsSchema.index({ isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

// دالة للحصول على السجل الوحيد أو إنشاء سجل جديد إذا لم يوجد
AutoOptinSettingsSchema.statics.getSingletonSettings = async function() {
  let settings = await this.findOne({ isDefault: true });
  
  if (!settings) {
    settings = await this.create({
      isDefault: true,
      isEnabled: true,
      delaySeconds: 10,
      useRandomDelay: false,
      randomDelayMin: 30,
      randomDelayMax: 120,
      confirmationMessage: "شكراً لك {name}! سيتم إرسال كل ما هو جديد إليك عبر المسنجر أولاً بأول."
    });
    
    console.log('✅ تم إنشاء إعدادات الإرسال التلقائي الافتراضية');
  }
  
  return settings;
};

// دالة لتحديث الإعدادات
AutoOptinSettingsSchema.statics.updateSettings = async function(newSettings) {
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

const AutoOptinSettings = mongoose.model('AutoOptinSettings', AutoOptinSettingsSchema);

export default AutoOptinSettings; 