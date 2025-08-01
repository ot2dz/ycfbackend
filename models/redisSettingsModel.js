import mongoose from 'mongoose';

const RedisSettingsSchema = new mongoose.Schema({
  // سجل واحد فقط لإعدادات Redis (singleton)
  isDefault: { type: Boolean, default: true, required: true },

  // الإعدادات الأساسية
  isEnabled: { type: Boolean, default: true },
  
  // إحصائيات الاتصال
  stats: {
    lastConnected: { type: Date, default: null },
    connectionAttempts: { type: Number, default: 0 },
    failedConnections: { type: Number, default: 0 },
    successfulConnections: { type: Number, default: 0 }
  },
  
  // بيانات الإنشاء والتحديث
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// ضمان وجود سجل واحد فقط بقيمة isDefault = true
RedisSettingsSchema.index({ isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

// دالة للحصول على السجل الوحيد أو إنشاء سجل جديد إذا لم يوجد
RedisSettingsSchema.statics.getSingletonSettings = async function() {
  let settings = await this.findOne({ isDefault: true });
  
  if (!settings) {
    settings = await this.create({
      isDefault: true,
      isEnabled: true,
      stats: {
        lastConnected: null,
        connectionAttempts: 0,
        failedConnections: 0,
        successfulConnections: 0
      }
    });
    
    console.log('✅ تم إنشاء إعدادات Redis الافتراضية');
  }
  
  return settings;
};

// دالة لتحديث الإعدادات
RedisSettingsSchema.statics.updateSettings = async function(newSettings) {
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

// دالة لتحديث إحصائيات الاتصال
RedisSettingsSchema.statics.updateConnectionStats = async function(isSuccessful) {
  const update = {
    $inc: { 
      'stats.connectionAttempts': 1,
      'stats.successfulConnections': isSuccessful ? 1 : 0,
      'stats.failedConnections': isSuccessful ? 0 : 1 
    },
    $set: { updatedAt: new Date() }
  };
  
  if (isSuccessful) {
    update.$set['stats.lastConnected'] = new Date();
  }
  
  const settings = await this.findOneAndUpdate(
    { isDefault: true },
    update,
    { new: true, upsert: true }
  );
  
  return settings;
};

const RedisSettings = mongoose.model('RedisSettings', RedisSettingsSchema);

export default RedisSettings; 