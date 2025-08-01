import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import sharp from 'sharp';
import fs from 'fs/promises';

// تكوين التخزين
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/images');
  },
  filename: (req, file, cb) => {
    // إنشاء اسم فريد للملف مع الاحتفاظ بامتداد الملف الأصلي
    const uniqueFileName = `${uuidv4()}${path.extname(file.originalname)}`;
    cb(null, uniqueFileName);
  }
});

// التحقق من نوع الملف
const fileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/gif'];
  
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('نوع الملف غير مدعوم. الأنواع المدعومة هي: JPG, PNG, GIF'), false);
  }
};

// إعداد Multer
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB - الحد الأقصى المسموح به في Facebook Messenger
  }
});

// دالة لمعالجة وضغط الصور
const processImage = async (file) => {
  try {
    const optimizedFileName = `optimized-${file.filename}`;
    const outputPath = path.join('uploads/images', optimizedFileName);

    await sharp(file.path)
      .resize(1200, 1200, { // الحد الأقصى للأبعاد
        fit: 'inside',
        withoutEnlargement: true
      })
      .jpeg({ quality: 80 }) // ضغط الصورة مع الحفاظ على جودة مقبولة
      .toFile(outputPath);

    // حذف الملف الأصلي
    await fs.unlink(file.path);

    return {
      originalName: file.originalname,
      fileName: optimizedFileName,
      path: outputPath,
      size: (await fs.stat(outputPath)).size
    };
  } catch (error) {
    console.error('خطأ في معالجة الصورة:', error);
    throw error;
  }
};

export { upload, processImage }; 