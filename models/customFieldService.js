import CustomField from '../models/customFieldModel.js';

class CustomFieldService {
  /**
   * إنشاء حقل مخصص جديد
   * @param {Object} fieldData - بيانات الحقل المخصص المراد إنشاؤه
   * @returns {Promise<Object>} - الحقل المخصص الذي تم إنشاؤه
   * @throws {Error} - خطأ في حالة عدم توفر البيانات المطلوبة أو وجود تكرار
   */
  async createField(fieldData) {
    try {
      // التحقق من البيانات المطلوبة
      if (!fieldData.variable && fieldData.field_key) {
        fieldData.variable = fieldData.field_key;
      }

      if (!fieldData.type && fieldData.field_type) {
        fieldData.type = fieldData.field_type;
      }

      // التحقق من أن المتغير موجود ولديه قيمة
      if (!fieldData.variable) {
        throw new Error('متغير الحقل مطلوب ولا يمكن أن يكون فارغًا');
      }

      // تنظيف وتحويل المتغير إلى أحرف صغيرة
      fieldData.variable = fieldData.variable.trim().toLowerCase();

      // التحقق من وجود متغير مكرر
      const existingField = await CustomField.findOne({ variable: fieldData.variable });
      if (existingField) {
        throw new Error('يوجد حقل آخر يستخدم نفس المتغير. الرجاء اختيار متغير آخر.');
      }

      const field = new CustomField(fieldData);
      await field.validate(); // التحقق من صحة البيانات قبل الحفظ
      return await field.save();
    } catch (error) {
      // إذا كان الخطأ من Mongoose
      if (error.name === 'ValidationError') {
        const messages = Object.values(error.errors).map(err => err.message);
        throw new Error(messages.join(', '));
      }
      throw error;
    }
  }

  /**
   * الحصول على جميع الحقول المخصصة
   */
  async getAllFields(query = {}) {
    const { search, type, isRequired, isActive, sort = '-createdAt' } = query;
    
    const filter = {};
    
    // إضافة فلتر البحث النصي
    if (search) {
      filter.$text = { $search: search };
    }
    
    // إضافة فلتر النوع
    if (type) {
      filter.type = type;
    }
    
    // إضافة فلتر الإلزامي
    if (isRequired !== undefined) {
      filter.isRequired = isRequired === 'true';
    }
    
    // إضافة فلتر الحالة
    if (isActive !== undefined) {
      filter.isActive = isActive === 'true';
    }
    
    return await CustomField.find(filter).sort(sort);
  }

  /**
   * الحصول على حقل مخصص بواسطة المعرف
   */
  async getFieldById(fieldId) {
    const field = await CustomField.findById(fieldId);
    if (!field) {
      throw new Error('الحقل غير موجود');
    }
    return field;
  }

  /**
   * تحديث حقل مخصص
   */
  async updateField(fieldId, updateData) {
    try {
      // تحويل field_key/field_type إلى variable/type إذا كانت موجودة
      if (updateData.field_key) {
        updateData.variable = updateData.field_key;
        delete updateData.field_key;
      }

      if (updateData.field_type) {
        updateData.type = updateData.field_type;
        delete updateData.field_type;
      }

      // التحقق من أن المتغير ليس فارغاً إذا تم تقديمه
      if (updateData.variable !== undefined) {
        if (!updateData.variable) {
          throw new Error('متغير الحقل لا يمكن أن يكون فارغًا');
        }
        
        // تنظيف وتحويل المتغير إلى أحرف صغيرة
        updateData.variable = updateData.variable.trim().toLowerCase();

        // التحقق من عدم وجود تكرار
        const existingField = await CustomField.findOne({ 
          variable: updateData.variable,
          _id: { $ne: fieldId }
        });
        
        if (existingField) {
          throw new Error('يوجد حقل آخر يستخدم نفس المتغير. الرجاء اختيار متغير آخر.');
        }
      }

      const field = await CustomField.findByIdAndUpdate(
        fieldId,
        { $set: updateData },
        { 
          new: true,
          runValidators: true
        }
      );
      
      if (!field) {
        throw new Error('الحقل غير موجود');
      }
      
      return field;
    } catch (error) {
      if (error.code === 11000) {
        throw new Error('يوجد حقل آخر بنفس المتغير');
      }
      throw error;
    }
  }

  /**
   * تغيير حالة حقل مخصص (تفعيل/تعطيل)
   */
  async toggleFieldStatus(fieldId) {
    const field = await CustomField.findById(fieldId);
    if (!field) {
      throw new Error('الحقل غير موجود');
    }
    
    field.isActive = !field.isActive;
    return await field.save();
  }

  /**
   * حذف حقل مخصص
   */
  async deleteField(fieldId) {
    const field = await CustomField.findById(fieldId);
    if (!field) {
      throw new Error('الحقل غير موجود');
    }
    
    if (field.usageCount > 0) {
      throw new Error('لا يمكن حذف الحقل لأنه مستخدم في بيانات العملاء');
    }
    
    return await CustomField.findByIdAndDelete(fieldId);
  }

  /**
   * التحقق من صحة قيمة حقل
   */
  async validateFieldValue(fieldId, value) {
    const field = await this.getFieldById(fieldId);
    return field.validateValue(value);
  }

  /**
   * البحث في الحقول المخصصة
   */
  async searchFields(searchTerm) {
    return await CustomField.find(
      { $text: { $search: searchTerm } },
      { score: { $meta: 'textScore' } }
    ).sort({ score: { $meta: 'textScore' } });
  }
}

export default new CustomFieldService();