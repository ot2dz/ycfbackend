import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import authMiddleware from '../middleware/authMiddleware.js';

dotenv.config();

const router = express.Router();

// ✅ بيانات تسجيل الدخول الثابتة
const ADMIN_USERNAME = "admin";
// كلمة المرور المباشرة - سنقوم بتشفيرها بشكل ديناميكي عند بدء التشغيل
const ADMIN_PASSWORD = "a19901990";

// سنقوم بتشفير كلمة المرور عند بدء التطبيق
let ADMIN_PASSWORD_HASH;

// دالة تهيئة التشفير - تشفير كلمة المرور عند بدء التشغيل
const initializePasswordHash = async () => {
  try {
    ADMIN_PASSWORD_HASH = await bcrypt.hash(ADMIN_PASSWORD, 10);
    return true;
  } catch (error) {
    console.error('❌ خطأ في تشفير كلمة المرور:', error);
    return false;
  }
};

// تنفيذ التهيئة فورًا
initializePasswordHash();

// طباعة معلومات التكوين للتصحيح

// ✅ دالة إنشاء التوكن
const generateToken = (user, expiresIn = "24h") => {
  try {
    // تأكد من أن JWT_SECRET هو سلسلة وليس رقم
    const jwtSecret = String(process.env.JWT_SECRET);
    
    // إنشاء كائن بالبيانات التي ستُضمن في التوكن
    const payload = { 
      username: user.username, 
      role: user.role,
      iat: Math.floor(Date.now() / 1000) // وقت الإصدار
    };
    
    // إنشاء التوكن باستخدام jwt.sign
    const token = jwt.sign(
      payload,
      jwtSecret,
      { expiresIn }
    );
    
    // التحقق من التوكن المنشأ بدون سجلات
    try {
      jwt.verify(token, jwtSecret);
    } catch (verifyError) {
      console.error('❌ فشل التحقق من التوكن:', verifyError.message);
    }
    
    return token;
  } catch (error) {
    console.error('❌ خطأ في إنشاء التوكن:', error);
    throw error;
  }
};

// دالة للتحقق من صحة كلمة المرور (بدون سجلات تصحيح مفصلة)
async function verifyPassword(plainPassword, hashedPassword) {
  // فحص المقارنة المباشرة أولاً
  const directMatch = plainPassword === ADMIN_PASSWORD;
  
  // لتجنب الأخطاء، إذا لم يتم تهيئة الهاش بعد
  if (!hashedPassword) {
    return directMatch;
  }
  
  try {
    // مقارنة كلمة المرور النصية مع القيمة المشفرة
    const isMatch = await bcrypt.compare(plainPassword, hashedPassword);
    
    // استخدام المقارنة المباشرة كنسخة احتياطية في بيئة التطوير
    if (!isMatch && directMatch) {
      return true;
    }
    
    return isMatch;
  } catch (error) {
    console.error('❌ خطأ في مقارنة كلمة المرور');
    // استخدام المقارنة المباشرة في حالة حدوث خطأ
    if (directMatch) {
      return true;
    }
    return false;
  }
}

// ✅ نقطة نهاية لتسجيل الدخول
router.post('/login', async (req, res) => {
    const { username, password } = req.body;

    // ✅ التحقق من بيانات الإدخال
    if (!username || !password) {
        return res.status(400).json({ success: false, message: "❌ يجب إدخال اسم المستخدم وكلمة المرور" });
    }

    // ✅ التحقق من اسم المستخدم
    if (username !== ADMIN_USERNAME) {
        return res.status(401).json({ success: false, message: "❌ اسم المستخدم غير صحيح" });
    }

    try {
        // التحقق من قيمة الهاش
        // إذا لم يتم تهيئة الهاش بعد، قم بتهيئته الآن
        if (!ADMIN_PASSWORD_HASH) {
            await initializePasswordHash();
        }
        
        // ✅ التحقق من صحة كلمة المرور
        const isMatch = await verifyPassword(password, ADMIN_PASSWORD_HASH);

        if (!isMatch) {
            return res.status(401).json({ success: false, message: "❌ كلمة المرور غير صحيحة" });
        }

        // ✅ إنشاء `JWT Token`
        const token = generateToken({ username: ADMIN_USERNAME, role: 'admin' });
        
        // إرسال التوكن في الرد
        res.status(200).json({ 
            success: true, 
            token,
            user: { username: ADMIN_USERNAME, role: 'admin' } 
        });
        console.log('✅ تم تسجيل الدخول بنجاح:', username);
    } catch (error) {
        console.error('❌ خطأ في تسجيل الدخول:', error.message);
        res.status(500).json({ success: false, message: "❌ حدث خطأ في عملية المصادقة" });
    }
});

// ✅ نقطة نهاية لتجديد التوكن
router.post('/refresh-token', authMiddleware, (req, res) => {
    try {
        // ✅ الحصول على معلومات المستخدم من التوكن الحالي
        const user = req.user;
        
        // ✅ إنشاء توكن جديد
        const newToken = generateToken({ username: user.username, role: user.role || 'admin' });
        
        // ✅ إرجاع التوكن الجديد
        res.status(200).json({ success: true, token: newToken, message: "✅ تم تجديد التوكن بنجاح" });
        console.log('✅ تم تجديد التوكن للمستخدم:', user.username);
    } catch (error) {
        console.error('❌ خطأ في تجديد التوكن:', error.message);
        res.status(500).json({ success: false, message: "❌ حدث خطأ في عملية تجديد التوكن" });
    }
});

// ✅ نقطة نهاية للتحقق من صلاحية التوكن
router.get('/verify', authMiddleware, (req, res) => {
    // ✅ إذا وصلنا إلى هنا، فهذا يعني أن التوكن صالح
    res.status(200).json({ success: true, message: "✅ التوكن صالح", user: req.user });
});

export default router;
