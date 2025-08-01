import mongoose from 'mongoose';

const customFieldSchema = new mongoose.Schema({
  name: { 
    type: String, 
    required: [true, 'اسم الحقل مطلوب'],
    trim: true,
    maxlength: [50, 'اسم الحقل يجب أن لا يتجاوز 50 حرف']
  },
  
  variable: {
    type: String,
    required: [true, 'متغير الحقل مطلوب'],
    trim: true,
    unique: true, // المتغير يجب أن يكون فريداً
    match: [/^[a-z0-9_]+$/, 'متغير الحقل يجب أن يحتوي على أحرف صغيرة وأرقام وشرطة سفلية فقط']
  },
  
  type: { 
    type: String, 
    required: [true, 'نوع الحقل مطلوب'],
    enum: {
      values: ['text', 'number', 'email', 'phone', 'date', 'select'],
      message: 'نوع الحقل غير صالح'
    }
  },
  
  description: { 
    type: String,
    trim: true,
    maxlength: [200, 'الوصف يجب أن لا يتجاوز 200 حرف']
  },
  
  isRequired: {
    type: Boolean,
    default: false
  },
  
  options: [{
    type: String,
    trim: true
  }],
  
  // حقول إضافية للتتبع والإحصائيات
  usageCount: {
    type: Number,
    default: 0
  },
  
  isActive: {
    type: Boolean,
    default: true
  },
  
  createdAt: {
    type: Date,
    default: Date.now
  },
  
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Middleware قبل الحفظ
customFieldSchema.pre('save', function(next) {
  // تحديث وقت التعديل
  this.updatedAt = new Date();
  
  // التحقق من وجود خيارات للقائمة المنسدلة
  if (this.type === 'select' && (!this.options || this.options.length === 0)) {
    next(new Error('يجب إضافة خيارات للقائمة المنسدلة'));
    return;
  }
  
  // حذف الخيارات إذا كان نوع الحقل ليس قائمة منسدلة
  if (this.type !== 'select') {
    this.options = [];
  }
  
  next();
});

// Middleware قبل التحديث
customFieldSchema.pre('findOneAndUpdate', function(next) {
  // تحديث وقت التعديل
  this._update.$set = this._update.$set || {};
  this._update.$set.updatedAt = new Date();
  
  // التحقق من وجود خيارات للقائمة المنسدلة
  if (this._update.$set.type === 'select' && 
      (!this._update.$set.options || this._update.$set.options.length === 0)) {
    next(new Error('يجب إضافة خيارات للقائمة المنسدلة'));
    return;
  }
  
  // حذف الخيارات إذا كان نوع الحقل ليس قائمة منسدلة
  if (this._update.$set.type && this._update.$set.type !== 'select') {
    this._update.$set.options = [];
  }
  
  next();
});

// دالة للتحقق من صحة قيمة الحقل
customFieldSchema.methods.validateValue = function(value) {
  if (this.isRequired && (value === undefined || value === null || value === '')) {
    return { isValid: false, error: 'هذا الحقل إلزامي' };
  }
  
  // إذا كانت القيمة فارغة وليست إلزامية
  if (!value && !this.isRequired) {
    return { isValid: true };
  }
  
  switch (this.type) {
    case 'text':
      return { isValid: typeof value === 'string' };
      
    case 'number':
      return { 
        isValid: !isNaN(value),
        error: !isNaN(value) ? null : 'يجب إدخال رقم صحيح'
      };
      
    case 'email':
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      return { 
        isValid: emailRegex.test(value),
        error: emailRegex.test(value) ? null : 'البريد الإلكتروني غير صالح'
      };
      
    case 'phone':
      const phoneRegex = /^\+?[\d\s-]{8,}$/;
      return { 
        isValid: phoneRegex.test(value),
        error: phoneRegex.test(value) ? null : 'رقم الهاتف غير صالح'
      };
      
    case 'date':
      const dateValue = new Date(value);
      return { 
        isValid: !isNaN(dateValue.getTime()),
        error: !isNaN(dateValue.getTime()) ? null : 'التاريخ غير صالح'
      };
      
    case 'select':
      return { 
        isValid: this.options.includes(value),
        error: this.options.includes(value) ? null : 'الخيار غير موجود في القائمة'
      };
      
    default:
      return { isValid: true };
  }
};

// دالة لزيادة عداد الاستخدام
customFieldSchema.methods.incrementUsage = async function() {
  this.usageCount += 1;
  await this.save();
};

// إنشاء فهرس للبحث النصي
customFieldSchema.index({ name: 'text', description: 'text' });

// إنشاء النموذج
const CustomField = mongoose.model('CustomField', customFieldSchema);

export default CustomField;