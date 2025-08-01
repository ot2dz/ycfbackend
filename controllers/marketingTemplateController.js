import MarketingTemplate from '../models/marketingTemplateModel.js';

// Get all marketing templates
export const getAllTemplates = async (req, res) => {
  try {
    const templates = await MarketingTemplate.find().sort({ created_at: -1 });
    
    res.status(200).json({
      success: true,
      templates
    });
  } catch (error) {
    console.error("Error fetching marketing templates:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء استرجاع قوالب التسويق"
    });
  }
};

// Get a single marketing template
export const getTemplateById = async (req, res) => {
  try {
    const template = await MarketingTemplate.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({
        success: false,
        message: "لم يتم العثور على القالب المطلوب"
      });
    }
    
    res.status(200).json({
      success: true,
      template
    });
  } catch (error) {
    console.error("Error fetching marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء استرجاع القالب"
    });
  }
};

// Create a new marketing template
export const createTemplate = async (req, res) => {
  try {
    const { title, description, image_url, is_default } = req.body;
    
    if (!title) {
      return res.status(400).json({
        success: false,
        message: "عنوان القالب مطلوب"
      });
    }
    
    // Create the template
    const newTemplate = new MarketingTemplate({
      title,
      description,
      image_url,
      is_default: !!is_default
    });
    
    await newTemplate.save();
    
    res.status(201).json({
      success: true,
      message: "تم إنشاء القالب بنجاح",
      template: newTemplate
    });
  } catch (error) {
    console.error("Error creating marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء إنشاء القالب"
    });
  }
};

// Update an existing marketing template
export const updateTemplate = async (req, res) => {
  try {
    const { title, description, image_url, is_default } = req.body;
    
    if (!title) {
      return res.status(400).json({
        success: false,
        message: "عنوان القالب مطلوب"
      });
    }
    
    const templateToUpdate = await MarketingTemplate.findById(req.params.id);
    
    if (!templateToUpdate) {
      return res.status(404).json({
        success: false,
        message: "لم يتم العثور على القالب المطلوب"
      });
    }
    
    // Update template fields
    templateToUpdate.title = title;
    templateToUpdate.description = description;
    templateToUpdate.image_url = image_url;
    templateToUpdate.is_default = !!is_default;
    
    await templateToUpdate.save();
    
    res.status(200).json({
      success: true,
      message: "تم تحديث القالب بنجاح",
      template: templateToUpdate
    });
  } catch (error) {
    console.error("Error updating marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء تحديث القالب"
    });
  }
};

// Delete a marketing template
export const deleteTemplate = async (req, res) => {
  try {
    const template = await MarketingTemplate.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({
        success: false,
        message: "لم يتم العثور على القالب المطلوب"
      });
    }
    
    // Don't allow deleting the default template
    if (template.is_default) {
      return res.status(400).json({
        success: false,
        message: "لا يمكن حذف القالب الافتراضي. قم بتعيين قالب آخر كافتراضي أولاً."
      });
    }
    
    await MarketingTemplate.findByIdAndDelete(req.params.id);
    
    res.status(200).json({
      success: true,
      message: "تم حذف القالب بنجاح"
    });
  } catch (error) {
    console.error("Error deleting marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء حذف القالب"
    });
  }
};

// Set a template as default
export const setDefaultTemplate = async (req, res) => {
  try {
    const template = await MarketingTemplate.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({
        success: false,
        message: "لم يتم العثور على القالب المطلوب"
      });
    }
    
    // Reset all templates to not default
    await MarketingTemplate.updateMany({}, { is_default: false });
    
    // Set this template as default
    template.is_default = true;
    await template.save();
    
    res.status(200).json({
      success: true,
      message: "تم تعيين القالب كافتراضي بنجاح",
      template
    });
  } catch (error) {
    console.error("Error setting default marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء تعيين القالب كافتراضي"
    });
  }
};

// Get the default template
export const getDefaultTemplate = async (req, res) => {
  try {
    const defaultTemplate = await MarketingTemplate.findOne({ is_default: true });
    
    if (!defaultTemplate) {
      return res.status(404).json({
        success: false,
        message: "لا يوجد قالب افتراضي"
      });
    }
    
    res.status(200).json({
      success: true,
      template: defaultTemplate
    });
  } catch (error) {
    console.error("Error fetching default marketing template:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء استرجاع القالب الافتراضي"
    });
  }
}; 