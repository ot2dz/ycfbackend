import crypto from 'crypto';

/**
 * وظيفة حماية من هجمات CSRF
 * تم تعطيلها بناءً على طلب المستخدم
 */
export const csrfProtection = (req, res, next) => {
    // تم تعطيل حماية CSRF بناءً على طلب المستخدم
    console.log("ℹ️ حماية CSRF معطلة - السماح بجميع الطلبات");
    next();
};

/**
 * وظيفة لإنشاء توكن CSRF
 */
const generateCSRFToken = () => {
    return crypto.randomBytes(32).toString('hex');
};

/**
 * وظيفة تنظيف وتحقق من صحة المدخلات
 * تستخدم لمنع هجمات الحقن (Injection)
 */
export const sanitizeInputs = (req, res, next) => {
    if (req.body) {
        // تنظيف محتوى الطلب من أي رموز خطرة
        Object.keys(req.body).forEach(key => {
            if (typeof req.body[key] === 'string') {
                // إزالة أي تعليمات برمجية محتملة أو رموز HTML خطرة
                req.body[key] = req.body[key]
                    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                    .replace(/javascript:/gi, '')
                    .replace(/on\w+=/gi, '');
            }
        });
    }
    
    if (req.query) {
        // تنظيف محتوى الاستعلام من أي رموز خطرة
        Object.keys(req.query).forEach(key => {
            if (typeof req.query[key] === 'string') {
                req.query[key] = req.query[key]
                    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                    .replace(/javascript:/gi, '')
                    .replace(/on\w+=/gi, '');
            }
        });
    }
    
    next();
};

/**
 * وظيفة للتحقق من وجود وصحة JSON Web Token
 * تستخدم للتحقق من وجود وصحة الـ JWT في الرأس أو الكوكيز
 */
export const validateJWT = (req, res, next) => {
    // في حالة وجود مسار لا يتطلب توثيق، تخطي التحقق
    const nonAuthRoutes = [
        '/', 
        '/webhook', 
        '/api/auth/login', 
        '/api/auth/register'
    ];
    
    if (nonAuthRoutes.includes(req.path) || req.path.startsWith('/api/webhook')) {
        return next();
    }
    
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') 
        ? authHeader.substring(7) 
        : req.cookies.token;
    
    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'غير مصرح: يرجى تسجيل الدخول'
        });
    }
    
    // التحقق من صحة الـ JWT يتم في middleware آخر (authMiddleware)
    next();
};

/**
 * وظيفة التحقق من حدود الطلبات للمستخدمين المصرح لهم
 * تطبق حدود أعلى للطلبات للمستخدمين المسجلين دخولهم
 */
export const authenticatedRateLimit = (req, res, next) => {
    // التحقق من وجود مستخدم مصرح
    if (req.user) {
        // تخطي تحديد المعدل للمستخدمين المصرح لهم
        return next();
    }
    
    // في حالة عدم وجود مستخدم مصرح، استخدام تحديد المعدل العادي
    next();
};

/**
 * وظيفة لتقييد وتحليل محتوى الكوكيز
 */
export const secureCookies = (req, res, next) => {
    // حفظ الدالة الأصلية
    const originalCookie = res.cookie;

    // إضبط سياسة الكوكيز الآمنة
    res.cookie = function(name, value, options = {}) {
        const secureOptions = {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            ...options
        };
        
        // استخدام الدالة الأصلية بدلاً من الاستدعاء الذاتي
        return originalCookie.call(this, name, value, secureOptions);
    };
    
    next();
};

/**
 * وظيفة منع التجسس على المحتوى (Content Sniffing)
 */
export const preventSniffing = (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
};

/**
 * تصدير جميع وظائف الأمان كمجموعة واحدة
 */
export default {
    csrfProtection,
    sanitizeInputs,
    validateJWT,
    authenticatedRateLimit,
    secureCookies,
    preventSniffing
}; 