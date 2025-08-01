import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

// وسيط حماية المسارات عن طريق التحقق من الـ JWT token
const authMiddleware = (req, res, next) => {
    
    try {
        // التحقق من وجود رأس الطلب Authorization
        const authHeader = req.headers.authorization;
                
        if (!authHeader) {
            console.log('❌ خطأ المصادقة: لا يوجد رأس Authorization');
            return res.status(401).json({ success: false, message: "غير مصرح: يجب تقديم توكن" });
        }

        // استخراج التوكن من رأس الطلب
        const token = authHeader.replace('Bearer ', '').trim();
        
        if (!token) {
            console.log('❌ خطأ المصادقة: توكن غير موجود');
            return res.status(401).json({ success: false, message: "غير مصرح: يجب تقديم توكن صالح" });
        }
        
        // تأكد من أن JWT_SECRET هو سلسلة وليس رقم
        const jwtSecret = String(process.env.JWT_SECRET);
        
        console.log(`🔐 التحقق من التوكن باستخدام السر: ${jwtSecret.substring(0, 3)}...`);
        
        // التحقق من صلاحية التوكن
        const decoded = jwt.verify(token, jwtSecret);        
        // تخزين المعلومات المستخرجة من التوكن
        req.user = decoded;
        
        console.log('✅ تم التحقق من صحة التوكن:', decoded.username);
                
        // انتقل إلى معالج المسار التالي
        next();
    } catch (error) {
        // التعامل مع أخطاء مختلفة
        console.error('❌ خطأ المصادقة:', {
            name: error.name,
            message: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });

        // إعادة رسالة محددة استنادًا إلى نوع الخطأ
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ 
                success: false, 
                message: "انتهت صلاحية التوكن", 
                expired: true 
            });
        } else if (error.name === 'JsonWebTokenError') {
            return res.status(401).json({ 
                success: false, 
                message: "التوكن غير صالح: " + error.message, 
                invalid: true 
            });
        }
        
        return res.status(401).json({ 
            success: false, 
            message: "غير مصرح: توكن غير صالح",
            error: error.message
        });
    }
};

export default authMiddleware;
