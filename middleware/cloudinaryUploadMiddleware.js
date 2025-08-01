import multer from 'multer';
import streamifier from 'streamifier';
import cloudinary from '../config/cloudinary.js';

// تكوين multer للتخزين المؤقت في الذاكرة
const storage = multer.memoryStorage();

// التحقق من نوع الملف
const fileFilter = (req, file, cb) => {
  const allowedImageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  const allowedVideoTypes = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-ms-wmv'];
  const allowedAudioTypes = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/aac'];
  
  // سماح عام بالصور والفيديو والصوت
  if ([...allowedImageTypes, ...allowedVideoTypes, ...allowedAudioTypes].includes(file.mimetype)) {
    console.log(`✅ نوع الملف مدعوم: ${file.mimetype}`);
    cb(null, true);
  } else {
    console.log(`❌ نوع الملف غير مدعوم: ${file.mimetype}`);
    cb(new Error('نوع الملف غير مدعوم. الأنواع المدعومة هي: JPG, PNG, GIF, WEBP, MP4, MOV, AVI, WMV, MP3, WAV, OGG, AAC'), false);
  }
};

// إعداد Multer
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB - الحد الأقصى المسموح به
  }
});

// دالة رفع الملف إلى Cloudinary
const uploadToCloudinary = (file) => {
  console.log("🔹 بدء رفع الملف إلى Cloudinary:", file.originalname);
  
  // تحديد نوع الملف
  let resourceType = 'auto';
  if (file.mimetype.startsWith('video/')) {
    resourceType = 'video';
  } else if (file.mimetype.startsWith('audio/')) {
    resourceType = 'video'; // Cloudinary uses 'video' resource type for audio too
  }
  
  return new Promise((resolve, reject) => {
    // إنشاء تيار لرفع الملف
    const uploadOptions = {
      folder: 'facebook-bot', // المجلد في Cloudinary
      resource_type: resourceType // نوع المورد
    };
    
    // إضافة خيارات تحويل للصور
    if (file.mimetype.startsWith('image/')) {
      uploadOptions.transformation = [{ width: 1200, crop: 'limit' }];
    }
    
    const uploadStream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error, result) => {
        if (error) {
          console.error(`❌ خطأ في رفع الملف إلى Cloudinary:`, error);
          reject(error);
        } else {
          console.log(`✅ تم رفع الملف بنجاح إلى Cloudinary:`, result.secure_url);
          resolve(result);
        }
      }
    );
    
    // تمرير الملف إلى تيار الرفع
    streamifier.createReadStream(file.buffer).pipe(uploadStream);
  });
};

// دالة معالجة الملفات ورفعها
const processImage = async (file) => {
  try {
    console.log("🔹 معالجة الملف قبل الرفع:", file.originalname, file.mimetype);
    // رفع الملف إلى Cloudinary
    const result = await uploadToCloudinary(file);
    
    // تحديد نوع الملف
    let mediaType = 'image';
    if (file.mimetype.startsWith('video/')) {
      mediaType = 'video';
    } else if (file.mimetype.startsWith('audio/')) {
      mediaType = 'audio';
    }
    
    return {
      originalName: file.originalname,
      fileName: result.public_id,
      url: result.secure_url,
      size: result.bytes,
      mediaType: mediaType
    };
  } catch (error) {
    console.error('❌ خطأ في معالجة الملف:', error);
    throw error;
  }
};

export { upload, processImage }; 