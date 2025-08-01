import express from 'express';
import { upload, processImage } from '../middleware/cloudinaryUploadMiddleware.js';
import authMiddleware from '../middleware/authMiddleware.js';

const router = express.Router();

// مسار لرفع صورة واحدة
router.post('/image', authMiddleware, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ 
        success: false, 
        message: 'لم يتم تحديد أي ملف للرفع' 
      });
    }

    console.log("🔍 بدء معالجة الصورة الواحدة باستخدام Cloudinary...");
    // معالجة الصورة ورفعها إلى Cloudinary
    const processedImage = await processImage(req.file);
    console.log("✅ تم رفع الصورة إلى Cloudinary:", processedImage.url);

    res.status(200).json({
      success: true,
      message: 'تم رفع الصورة بنجاح',
      data: {
        originalName: processedImage.originalName,
        fileName: processedImage.fileName,
        url: processedImage.url,
        size: processedImage.size,
        type: processedImage.mediaType
      }
    });

  } catch (error) {
    console.error('❌ خطأ في رفع الصورة:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء رفع الصورة',
      error: error.message
    });
  }
});

// مسار لرفع عدة ملفات وسائطية (صور، فيديو، صوت)
router.post('/images', authMiddleware, upload.array('images', 40), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'لم يتم تحديد أي ملفات للرفع'
      });
    }

    console.log(`🔍 بدء معالجة ${req.files.length} ملفات وسائطية باستخدام Cloudinary...`);
    
    // حساب أنواع الملفات المرفوعة
    const fileTypeCounts = {
      image: req.files.filter(file => file.mimetype.startsWith('image/')).length,
      video: req.files.filter(file => file.mimetype.startsWith('video/')).length,
      audio: req.files.filter(file => file.mimetype.startsWith('audio/')).length
    };
    
    console.log(`📊 إحصائيات الملفات: صور: ${fileTypeCounts.image}، فيديو: ${fileTypeCounts.video}، صوت: ${fileTypeCounts.audio}`);
    
    // معالجة كل الملفات ورفعها إلى Cloudinary
    const processedFiles = await Promise.all(
      req.files.map(file => processImage(file))
    );

    console.log("✅ تم رفع الملفات إلى Cloudinary. أول رابط:", processedFiles[0]?.url);

    // إنشاء بيانات الرد
    const filesData = processedFiles.map(file => ({
      originalName: file.originalName,
      fileName: file.fileName,
      url: file.url,
      size: file.size,
      type: file.mediaType
    }));

    res.status(200).json({
      success: true,
      message: 'تم رفع الملفات بنجاح',
      stats: fileTypeCounts,
      data: filesData
    });

  } catch (error) {
    console.error('❌ خطأ في رفع الملفات:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء رفع الملفات',
      error: error.message
    });
  }
});

// مسار جديد متخصص لرفع الوسائط المتعددة (صور، فيديو، صوت)
router.post('/media', authMiddleware, upload.array('media', 40), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'لم يتم تحديد أي ملفات للرفع'
      });
    }

    console.log(`🔍 بدء معالجة ${req.files.length} ملفات وسائطية متنوعة باستخدام Cloudinary...`);
    
    // حساب أنواع الملفات المرفوعة
    const fileTypeCounts = {
      image: req.files.filter(file => file.mimetype.startsWith('image/')).length,
      video: req.files.filter(file => file.mimetype.startsWith('video/')).length,
      audio: req.files.filter(file => file.mimetype.startsWith('audio/')).length
    };
    
    console.log(`📊 إحصائيات الملفات: صور: ${fileTypeCounts.image}، فيديو: ${fileTypeCounts.video}، صوت: ${fileTypeCounts.audio}`);
    
    // معالجة كل الملفات ورفعها إلى Cloudinary
    const processedFiles = await Promise.all(
      req.files.map(file => processImage(file))
    );

    console.log("✅ تم رفع الملفات إلى Cloudinary. أول رابط:", processedFiles[0]?.url);

    // إنشاء بيانات الرد
    const filesData = processedFiles.map(file => ({
      originalName: file.originalName,
      fileName: file.fileName,
      url: file.url,
      size: file.size,
      type: file.mediaType
    }));

    res.status(200).json({
      success: true,
      message: 'تم رفع الملفات بنجاح',
      stats: fileTypeCounts,
      data: filesData
    });

  } catch (error) {
    console.error('❌ خطأ في رفع الملفات:', error);
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء رفع الملفات',
      error: error.message
    });
  }
});

export default router; 