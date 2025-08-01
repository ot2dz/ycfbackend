import mongoose from 'mongoose';

const questionSchema = new mongoose.Schema({
  order: {
    type: Number,
    required: true
  },
  text: {
    type: String,
    required: [true, 'نص السؤال مطلوب'],
    trim: true
  },
  customField: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'CustomField',
    required: [true, 'الحقل المخصص مطلوب']
  },
  errorMessage: {
    type: String,
    trim: true,
    default: 'الرجاء إدخال قيمة صحيحة'
  }
});

const fieldKeywordSchema = new mongoose.Schema({
  keyword: {
    type: String,
    required: [true, 'الكلمة المفتاحية مطلوبة'],
    unique: true,
    trim: true
  },
  name: {
    type: String,
    required: [true, 'اسم النموذج مطلوب'],
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  welcomeMessage: {
    type: String,
    required: [true, 'رسالة الترحيب مطلوبة'],
    trim: true
  },
  successMessage: {
    type: String,
    required: [true, 'رسالة النجاح مطلوبة'],
    trim: true
  },
  questions: [questionSchema],
  isActive: {
    type: Boolean,
    default: true
  },
  usageCount: {
    type: Number,
    default: 0
  },
  lastUsed: {
    type: Date
  }
}, {
  timestamps: true
});

// إضافة فهرس للبحث النصي
fieldKeywordSchema.index({ 
  keyword: 'text',
  name: 'text',
  description: 'text'
});

// التحقق من ترتيب الأسئلة قبل الحفظ
fieldKeywordSchema.pre('save', function(next) {
  // التأكد من أن الأسئلة مرتبة بشكل صحيح
  if (this.questions.length > 0) {
    const orders = this.questions.map(q => q.order);
    const uniqueOrders = new Set(orders);
    
    // التحقق من عدم تكرار الترتيب
    if (orders.length !== uniqueOrders.size) {
      next(new Error('يجب أن يكون لكل سؤال ترتيب فريد'));
      return;
    }
    
    // التحقق من تسلسل الترتيب
    const maxOrder = Math.max(...orders);
    const minOrder = Math.min(...orders);
    if (maxOrder !== this.questions.length || minOrder !== 1) {
      next(new Error('يجب أن تكون الأسئلة مرتبة بشكل متسلسل بدءاً من 1'));
      return;
    }
  }
  
  next();
});

// دالة مساعدة للحصول على السؤال التالي
fieldKeywordSchema.methods.getNextQuestion = function(currentOrder) {
  if (!currentOrder) return this.questions.find(q => q.order === 1);
  return this.questions.find(q => q.order === currentOrder + 1);
};

// دالة مساعدة لزيادة عداد الاستخدام
fieldKeywordSchema.methods.incrementUsage = async function() {
  this.usageCount += 1;
  this.lastUsed = new Date();
  await this.save();
};

// دالة للتحقق من اكتمال جميع الأسئلة
fieldKeywordSchema.methods.isComplete = function(currentOrder) {
  return currentOrder >= this.questions.length;
};

const FieldKeyword = mongoose.model('FieldKeyword', fieldKeywordSchema);

export default FieldKeyword; 