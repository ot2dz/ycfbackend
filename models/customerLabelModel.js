import mongoose from 'mongoose';

// Esquema para almacenar las relaciones entre clientes y etiquetas de Facebook
const CustomerLabelSchema = new mongoose.Schema({
  // معرف المستخدم في فيسبوك (PSID)
  psid: { 
    type: String, 
    required: true,
    index: true
  },
  
  // معرف التصنيف في فيسبوك
  labelId: { 
    type: String, 
    required: true 
  },
  
  // اسم التصنيف للعرض
  labelName: { 
    type: String, 
    required: true 
  },
  
  // تاريخ إضافة التصنيف
  createdAt: { 
    type: Date, 
    default: Date.now 
  }
});

// إنشاء فهرس مركب للتأكد من عدم وجود تكرار في العلاقة بين المستخدم والتصنيف
CustomerLabelSchema.index({ psid: 1, labelId: 1 }, { unique: true });

// دالة للحصول على تصنيفات عميل محدد
CustomerLabelSchema.statics.getCustomerLabels = async function(psid) {
  return this.find({ psid }).select('labelId labelName');
};

// دالة للحصول على تصنيفات جميع العملاء
CustomerLabelSchema.statics.getAllCustomerLabels = async function() {
  return this.find().select('psid labelId labelName');
};

// دالة لإضافة تصنيف لعميل
CustomerLabelSchema.statics.addLabelToCustomer = async function(psid, labelId, labelName) {
  return this.findOneAndUpdate(
    { psid, labelId },
    { psid, labelId, labelName, createdAt: new Date() },
    { upsert: true, new: true }
  );
};

// دالة لإزالة تصنيف من عميل
CustomerLabelSchema.statics.removeLabelFromCustomer = async function(psid, labelId) {
  return this.findOneAndDelete({ psid, labelId });
};

// دالة لتحديث تصنيفات العميل لتتطابق مع القائمة المحددة
CustomerLabelSchema.statics.syncCustomerLabels = async function(psid, labels) {
  // حذف كل التصنيفات الحالية للعميل
  await this.deleteMany({ psid });
  
  // إضافة التصنيفات الجديدة
  if (labels && Array.isArray(labels) && labels.length > 0) {
    const operations = labels.map(label => ({
      psid,
      labelId: label.id,
      labelName: label.page_label_name || 'تصنيف بدون اسم',
      createdAt: new Date()
    }));
    
    return this.insertMany(operations);
  }
  
  return [];
};

export default mongoose.model('CustomerLabel', CustomerLabelSchema); 