import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import connectDB from './config/db.js';
import facebookRoutes from './routes/facebookRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import authRoutes from './routes/authRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import keywordRoutes from './routes/keywordRoutes.js';
import marketingTemplateRoutes from './routes/marketingTemplateRoutes.js';
import autoOptInRoutes from './routes/autoOptInRoutes.js';
import autoReminderRoutes from './routes/autoReminderRoutes.js';
import redisSettingsRoutes from './routes/redisSettingsRoutes.js';
import customFieldRoutes from './routes/customFieldRoutes.js';
import fieldKeywordRoutes from './routes/fieldKeywordRoutes.js';
import customerFieldRoutes from './routes/customerFieldRoutes.js';
import autoOptInService from './services/autoOptInService.js';
import AutoOptInSettings from './models/autoOptInSettingsModel.js';
import AutoReminderSettings from './models/autoReminderSettingsModel.js';
import RedisSettings from './models/redisSettingsModel.js';
import queueService from './services/queueService.js';
import * as dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import xss from 'xss-clean';
import hpp from 'hpp';
import cookieParser from 'cookie-parser';
import securityMiddleware from './middleware/securityMiddleware.js';
import http from 'http';

// إعدادات عالمية لتحسين أداء Node.js في معالجة ملفات كبيرة
process.env.NODE_OPTIONS = process.env.NODE_OPTIONS || '--max-old-space-size=4096';

// زيادة حد التحميل لـ HTTP
http.globalAgent.maxSockets = 100;

// زيادة عدد المستمعين للأحداث لتجنب التحذيرات عند التعامل مع عمليات متعددة
import events from 'events';
events.defaultMaxListeners = 20;

// تمكين garbage collection الصريح إذا كان متاحاً لتنظيف الذاكرة
try {
  if (global.gc) {
    console.log('✅ Explicit garbage collection is enabled');
  } else {
    console.log('⚠️ Garbage collection is not exposed, run with --expose-gc flag for better memory management');
  }
} catch (e) {
  console.log('⚠️ Node.js was not started with --expose-gc flag, automatic garbage collection will rely on V8');
}

// إعدادات لتحسين التعامل مع الوسائط المتعددة
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '8';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// إعداد مهلة أطول للطلبات
const TIMEOUT = 10 * 60 * 1000; // 10 دقائق

const startServer = async () => {
  try {
    dotenv.config();
    console.log("📌 PAGE_ID:", process.env.PAGE_ID);
    console.log("📌 PAGE_ACCESS_TOKEN:", process.env.FB_PAGE_ACCESS_TOKEN ? "✅ Loaded" : "❌ Not Found");
    console.log("📌 CLOUDINARY:", process.env.CLOUDINARY_CLOUD_NAME ? "✅ Loaded" : "❌ Not Found");

    const app = express();
    
    // Enable trust proxy
    app.set('trust proxy', 1);
    
    await connectDB();

    // جلب إعدادات الإرسال التلقائي من قاعدة البيانات
    const autoOptInSettings = await AutoOptInSettings.getSingletonSettings();
    console.log("📌 AUTO_OPTIN:", autoOptInSettings.isEnabled ? 
      `✅ تفعيل (${autoOptInSettings.delaySeconds} ثانية)` : 
      "❌ غير مفعل"
    );

    // جلب إعدادات الرسائل التذكيرية التلقائية
    const autoReminderSettings = await AutoReminderSettings.getSingletonSettings();
    console.log("📌 AUTO_REMINDER:", autoReminderSettings.enabled ? 
      `✅ تفعيل (${autoReminderSettings.delaySeconds} ثانية)` : 
      "❌ غير مفعل"
    );

    // جلب إعدادات Redis
    const redisSettings = await RedisSettings.getSingletonSettings();
    console.log("📌 REDIS:", redisSettings.isEnabled ? 
      `✅ تفعيل (${process.env.REDIS_URL || 'redis://localhost:6379'})` : 
      "❌ غير مفعل"
    );

    // إعدادات CORS المتقدمة
    const whitelist = process.env.NODE_ENV === 'production'
        ? (process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://91.99.71.169'])
        : ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://127.0.0.1:3000', 'http://91.99.71.169'];

    console.log('📌 CORS Whitelist:', whitelist);

    const corsOptions = {
        origin: function (origin, callback) {
            // Allow requests with no origin (like mobile apps, curl, etc)
            if (!origin) {
                return callback(null, true);
            }
            
            if (process.env.NODE_ENV !== 'production') {
                return callback(null, true);
            }

            if (whitelist.indexOf(origin) !== -1) {
                callback(null, true);
            } else {
                console.log('❌ CORS blocked request from:', origin);
                callback(new Error('Not allowed by CORS'));
            }
        },
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
        allowedHeaders: [
            'Content-Type', 
            'Authorization', 
            'X-Requested-With', 
            'X-XSRF-TOKEN',
            'Accept',
            'Origin'
        ],
        exposedHeaders: ['Content-Length', 'X-XSRF-TOKEN'],
        credentials: true,
        maxAge: 86400,
        preflightContinue: false,
        optionsSuccessStatus: 204
    };

    app.use(cors(corsOptions));
    app.use(cookieParser());
    app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https:"],
          imgSrc: ["'self'", "data:", "https:"],
          connectSrc: ["'self'", "https:"],
          fontSrc: ["'self'", "https:", "data:"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: []
        }
      },
      xssFilter: true,
      noSniff: true,
      frameguard: {
        action: 'deny'
      }
    }));

    app.use(securityMiddleware.sanitizeInputs);
    app.use(securityMiddleware.preventSniffing);
    app.use(securityMiddleware.secureCookies);

    const apiLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 100,
        standardHeaders: true,
        legacyHeaders: false,
        message: { 
            success: false, 
            message: 'تم تجاوز الحد المسموح للطلبات، يرجى المحاولة لاحقاً' 
        }
    });

    app.use('/api/auth', rateLimit({
        windowMs: 60 * 60 * 1000,
        max: 30,
        message: { 
            success: false, 
            message: 'تم تجاوز الحد المسموح لمحاولات تسجيل الدخول، يرجى المحاولة لاحقاً' 
        }
    }));

    app.use('/api', (req, res, next) => {
        securityMiddleware.authenticatedRateLimit(req, res, () => {
            apiLimiter(req, res, next);
        });
    });

    app.use(xss());
    app.use(hpp());
    app.use(securityMiddleware.validateJWT);

    app.use((req, res, next) => {
        res.removeHeader('X-Powered-By');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('X-XSS-Protection', '1; mode=block');
        res.setHeader('Content-Security-Policy', "default-src 'self'");
        next();
    });

    // زيادة حد حجم الطلبات إلى 50 ميجابايت
    app.use(bodyParser.json({ limit: '500mb' }));
    app.use(bodyParser.urlencoded({ extended: true, limit: '500mb' }));
    app.use(express.json({ limit: '500mb' }));
    app.use(express.urlencoded({ limit: '500mb', extended: true, parameterLimit: 50000 }));
    
    app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
    app.use('/webhook', webhookRoutes);

    app.get('/', (req, res) => {
        res.send('Facebook Comment Bot API is running...');
    });

    app.use('/api/facebook', facebookRoutes);
    app.use('/api/facebook', autoReminderRoutes);
    app.use('/api/webhook', webhookRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/upload', uploadRoutes);
    app.use('/api/keywords', keywordRoutes);
    app.use('/api/auto-optin', autoOptInRoutes);
    app.use('/api/auto-reminder', autoReminderRoutes);
    app.use('/api/redis', redisSettingsRoutes);
    app.use('/api/custom-fields', customFieldRoutes);
    app.use('/api/facebook/marketing-templates', marketingTemplateRoutes);
    app.use('/api/field-keywords', fieldKeywordRoutes);
    app.use('/api/customers', customerFieldRoutes);

    const PORT = process.env.PORT || 3000;
    
    // إنشاء خادم HTTP مع زيادة مهلة الاتصال
    const server = http.createServer({
        headersTimeout: TIMEOUT,
        requestTimeout: TIMEOUT,
        keepAliveTimeout: TIMEOUT,
        timeout: TIMEOUT
    }, app);
    
    server.listen(PORT, () => {
        console.log(`✅ Server running on port ${PORT} with increased timeout (${TIMEOUT/1000}s)`);
        
        if (autoOptInService && typeof autoOptInService.cleanupScheduledRequests === 'function') {
            autoOptInService.cleanupScheduledRequests();
            console.log('✅ تم تنظيف جميع طلبات الموافقة المجدولة سابقاً');
        }
    });

    const gracefulShutdown = () => {
        console.log('🔄 بدء إغلاق الخادم بشكل نظيف...');
        
        if (autoOptInService && typeof autoOptInService.cleanupScheduledRequests === 'function') {
            autoOptInService.cleanupScheduledRequests();
            console.log('✅ تم تنظيف جميع طلبات الموافقة المجدولة');
        }
        
        if (queueService && typeof queueService.disconnect === 'function') {
            queueService.disconnect();
            console.log('✅ تم إغلاق اتصال Redis بنجاح');
        }
        
        server.close(() => {
            console.log('✅ تم إغلاق الخادم بنجاح');
            process.exit(0);
        });
        
        setTimeout(() => {
            console.error('⚠️ تجاوز الوقت المسموح للإغلاق النظيف، سيتم الإغلاق القسري');
            process.exit(1);
        }, 10000);
    };

    process.on('SIGTERM', gracefulShutdown);
    process.on('SIGINT', gracefulShutdown);

  } catch (error) {
    console.error('❌ Error starting server:', error);
    process.exit(1);
  }
};

startServer();
