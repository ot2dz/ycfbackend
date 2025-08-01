import FieldKeyword from '../models/fieldKeywordModel.js';
import CustomField from '../models/customFieldModel.js';

class FieldKeywordService {
  /**
   * إنشاء كلمة مفتاحية جديدة للحقول
   */
  async createFieldKeyword(data) {
    try {
      // التحقق من وجود الحقول المخصصة
      for (const question of data.questions) {
        const field = await CustomField.findById(question.customField);
        if (!field) {
          throw new Error(`الحقل المخصص غير موجود: ${question.customField}`);
        }
      }

      const fieldKeyword = new FieldKeyword(data);
      await fieldKeyword.validate();
      return await fieldKeyword.save();
    } catch (error) {
      if (error.code === 11000) {
        throw new Error('الكلمة المفتاحية مستخدمة بالفعل');
      }
      throw error;
    }
  }

  /**
   * الحصول على جميع الكلمات المفتاحية للحقول
   */
  async getAllFieldKeywords(query = {}) {
    const { search, isActive, sort = '-createdAt' } = query;
    
    const filter = {};
    
    if (search) {
      filter.$text = { $search: search };
    }
    
    if (isActive !== undefined) {
      filter.isActive = isActive === 'true';
    }
    
    return await FieldKeyword.find(filter)
      .populate('questions.customField', 'name type')
      .sort(sort);
  }

  /**
   * الحصول على كلمة مفتاحية بواسطة المعرف
   */
  async getFieldKeywordById(id) {
    const fieldKeyword = await FieldKeyword.findById(id)
      .populate('questions.customField', 'name type variable');
      
    if (!fieldKeyword) {
      throw new Error('الكلمة المفتاحية غير موجودة');
    }
    
    return fieldKeyword;
  }

  /**
   * الحصول على كلمة مفتاحية بواسطة الكلمة المفتاحية
   */
  async getFieldKeywordByKeyword(keyword) {
    const fieldKeyword = await FieldKeyword.findOne({ 
      keyword: keyword,
      isActive: true 
    }).populate('questions.customField', 'name type variable validateValue');
    
    if (!fieldKeyword) {
      throw new Error('الكلمة المفتاحية غير موجودة');
    }
    
    return fieldKeyword;
  }

  /**
   * تحديث كلمة مفتاحية
   */
  async updateFieldKeyword(id, data) {
    try {
      // التحقق من وجود الحقول المخصصة
      if (data.questions) {
        for (const question of data.questions) {
          const field = await CustomField.findById(question.customField);
          if (!field) {
            throw new Error(`الحقل المخصص غير موجود: ${question.customField}`);
          }
        }
      }

      const fieldKeyword = await FieldKeyword.findByIdAndUpdate(
        id,
        { $set: data },
        { 
          new: true,
          runValidators: true 
        }
      ).populate('questions.customField');

      if (!fieldKeyword) {
        throw new Error('الكلمة المفتاحية غير موجودة');
      }

      return fieldKeyword;
    } catch (error) {
      if (error.code === 11000) {
        throw new Error('الكلمة المفتاحية مستخدمة بالفعل');
      }
      throw error;
    }
  }

  /**
   * تغيير حالة كلمة مفتاحية
   */
  async toggleFieldKeywordStatus(id) {
    const fieldKeyword = await FieldKeyword.findById(id);
    if (!fieldKeyword) {
      throw new Error('الكلمة المفتاحية غير موجودة');
    }

    fieldKeyword.isActive = !fieldKeyword.isActive;
    return await fieldKeyword.save();
  }

  /**
   * حذف كلمة مفتاحية
   */
  async deleteFieldKeyword(id) {
    const fieldKeyword = await FieldKeyword.findById(id);
    if (!fieldKeyword) {
      throw new Error('الكلمة المفتاحية غير موجودة');
    }

    if (fieldKeyword.usageCount > 0) {
      throw new Error('لا يمكن حذف الكلمة المفتاحية لأنها مستخدمة');
    }

    return await FieldKeyword.findByIdAndDelete(id);
  }

  /**
   * التحقق من صحة إجابة لسؤال
   */
  async validateAnswer(fieldKeywordId, questionOrder, answer) {
    const fieldKeyword = await FieldKeyword.findById(fieldKeywordId)
      .populate('questions.customField', 'name type variable validateValue');
    
    if (!fieldKeyword) {
      throw new Error('الكلمة المفتاحية غير موجودة');
    }

    const question = fieldKeyword.questions.find(q => q.order === questionOrder);
    if (!question) {
      throw new Error('السؤال غير موجود');
    }

    // التحقق من صحة الإجابة باستخدام نوع الحقل المخصص
    const customField = question.customField;
    if (!customField) {
      throw new Error('الحقل المخصص غير موجود');
    }

    try {
      // التحقق من صحة القيمة حسب نوع الحقل
      switch (customField.type) {
        case 'email':
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer)) {
            throw new Error('البريد الإلكتروني غير صالح');
          }
          break;
        case 'phone':
          if (!/^\+?[\d\s-]{8,}$/.test(answer)) {
            throw new Error('رقم الهاتف غير صالح');
          }
          break;
        case 'number':
          if (isNaN(answer)) {
            throw new Error('يجب إدخال رقم صحيح');
          }
          break;
        case 'date':
          if (isNaN(Date.parse(answer))) {
            throw new Error('التاريخ غير صالح');
          }
          break;
        case 'select':
          if (customField.options && !customField.options.includes(answer)) {
            throw new Error('الرجاء اختيار قيمة من القائمة');
          }
          break;
      }
      return true;
    } catch (error) {
      throw new Error(question.errorMessage || error.message);
    }
  }
}

export default new FieldKeywordService(); 