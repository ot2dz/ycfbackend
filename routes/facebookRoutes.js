//facebookRoutes.js
import express from 'express';
import multer from 'multer'; // 📌 استيراد multer لمعالجة رفع الصور
import facebookService from '../services/facebookService.js';
import Post from '../models/postModel.js';
import Template from '../models/templateModel.js';
import Customer from '../models/customerModel.js';
import axios from 'axios';
import * as marketingTemplateController from '../controllers/marketingTemplateController.js';
import AutoOptInSettings from '../models/autoOptInSettingsModel.js';
import authMiddleware from '../middleware/authMiddleware.js';
import cloudinary from 'cloudinary';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

const router = express.Router();

// تكوين التخزين المؤقت للملفات المرفوعة
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = path.join(process.cwd(), 'uploads');
        // التأكد من وجود مجلد التحميل
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        // استخدام اسم الملف الأصلي مع طابع زمني لتجنب تكرار الأسماء
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        const ext = path.extname(file.originalname);
        cb(null, uniqueSuffix + ext);
    }
});

// تكوين Multer
const upload = multer({ 
    storage: storage,
    limits: {
        fileSize: 50 * 1024 * 1024, // 50 ميجابايت كحد أقصى للملف الواحد
        files: 50, // السماح برفع ما يصل إلى 50 ملف في الطلب الواحد
    },
    fileFilter: function (req, file, cb) {
        // قبول الصور والفيديوهات فقط
        if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
            cb(null, true);
        } else {
            cb(new Error('نوع الملف غير مدعوم. يمكنك رفع الصور والفيديوهات فقط.'), false);
        }
    }
});

// ✅ نقطة نهاية لاسترجاع آخر منشورات من صفحة فيسبوك
router.get('/posts', async (req, res) => {
    try {
        // الحصول على عدد المنشورات المطلوبة من الاستعلام (الافتراضي هو 10)
        const limit = parseInt(req.query.limit) || 10;
        
        // استخدام الدالة الجديدة لجلب المنشورات من صفحة فيسبوك
        const posts = await facebookService.getPagePosts(limit);
        
        res.status(200).json(posts);
    } catch (error) {
        console.error('❌ خطأ في جلب المنشورات من فيسبوك:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            details: error.response?.data?.error || 'حدث خطأ أثناء الاتصال بـ Facebook Graph API'
        });
    }
});

// ✅ نقطة نهاية لإنشاء منشور جديد (يدعم رفع صور متعددة)
router.post('/create-post', authMiddleware, upload.array('images', 50), async (req, res) => {
    try {
        const { message, commentReply, privateMessage, isVideo } = req.body;
        const files = req.files || [];
        
        console.log(`📝 استلام طلب إنشاء منشور جديد:`, {
            hasMessage: !!message,
            filesCount: files.length,
            isVideo: isVideo === 'true'
        });

        // معالجة عدد كبير من الملفات بكفاءة أكبر
        if (files.length > 10) {
            console.log(`⚠️ تم استلام ${files.length} ملف، سيتم معالجتها على دفعات لتحسين أداء الذاكرة`);
        }
        
        // مصفوفة لتخزين محتويات الملفات
        const mediaBuffers = [];
        
        // معالجة الملفات المرفقة
        if (files.length > 0) {
            console.log(`🔄 معالجة ${files.length} ملف...`);
            
            // تقسيم المعالجة إلى دفعات للملفات الكثيرة (معالجة 5 ملفات في كل مجموعة)
            const BATCH_SIZE = 5;
            const fileBatches = [];
            
            for (let i = 0; i < files.length; i += BATCH_SIZE) {
                fileBatches.push(files.slice(i, i + BATCH_SIZE));
            }
            
            console.log(`📊 تقسيم ${files.length} ملف إلى ${fileBatches.length} دفعة للمعالجة`);
            
            // معالجة كل دفعة على حدة للحفاظ على الذاكرة
            for (let batchIndex = 0; batchIndex < fileBatches.length; batchIndex++) {
                const batch = fileBatches[batchIndex];
                console.log(`🔄 معالجة الدفعة ${batchIndex + 1}/${fileBatches.length} (${batch.length} ملف)`);
                
                for (const file of batch) {
                    try {
                        console.log(`📄 معالجة الملف: ${file.originalname} (${file.mimetype})`);
                        
                        // قراءة محتوى الملف
                        const fileBuffer = await fs.promises.readFile(file.path);
                        mediaBuffers.push(fileBuffer);
                        
                        // حذف الملف المؤقت فوراً بعد قراءته للحفاظ على مساحة القرص
                        await fs.promises.unlink(file.path).catch(err => {
                            console.warn(`⚠️ تحذير: فشل في حذف الملف المؤقت ${file.path}:`, err);
                        });
                    } catch (error) {
                        console.error(`❌ خطأ في معالجة الملف ${file.originalname}:`, error);
                        // حذف الملف المؤقت في حالة الفشل
                        if (file.path) {
                            try {
                                await fs.promises.unlink(file.path);
                            } catch (unlinkErr) {
                                console.warn(`⚠️ فشل في حذف الملف المؤقت بعد الخطأ:`, unlinkErr);
                            }
                        }
                        throw new Error(`فشل في معالجة الملف ${file.originalname}: ${error.message}`);
                    }
                }
                
                // تأخير قصير بين معالجة الدفعات
                if (fileBatches.length > 1) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                    
                    // إذا كان هناك تنظيف ذاكرة متاح، قم به بين الدفعات
                    if (global.gc) {
                        try {
                            global.gc();
                            console.log(`🧹 تم تنظيف الذاكرة بعد معالجة الدفعة ${batchIndex + 1}`);
                        } catch (e) {
                            // تجاهل أي خطأ في تنظيف الذاكرة
                        }
                    }
                }
            }
        }

        // التحقق من وجود محتوى للمنشور (إما نص أو وسائط)
        if (!message && mediaBuffers.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'يجب توفير نص أو صورة/فيديو للمنشور'
            });
        }

        // إضافة نص افتراضي للمنشور إذا كانت هناك صور/فيديو ولكن بدون نص
        const finalMessage = message || (mediaBuffers.length > 0 ? "." : "");

        // إنشاء المنشور على فيسبوك
        console.log('🔄 إنشاء المنشور على فيسبوك...', {
            hasMessage: !!finalMessage,
            mediaBuffersCount: mediaBuffers.length,
            isVideo: isVideo === 'true'
        });

        // استخدام طريقة مختلفة استنادًا إلى وجود وسائط
        let postId;
        
        try {
            if (mediaBuffers.length > 0) {
                // إذا كانت هناك صور أو فيديو، نستخدم API المناسب لرفع الوسائط
                if (isVideo === 'true') {
                    // رفع فيديو
                    postId = await facebookService.createVideoPost(
                        finalMessage,
                        mediaBuffers[0], // استخدام الفيديو الأول فقط
                        commentReply || '',
                        privateMessage || ''
                    );
                } else {
                    // تحسين: إذا كان عدد الصور كبيراً نطبع إشعاراً للمستخدم
                    if (mediaBuffers.length > 10) {
                        console.log(`⚠️ تنبيه: رفع ${mediaBuffers.length} صورة قد يستغرق وقتاً طويلاً. سيتم تقسيمها إلى مجموعات.`);
                    }
                    
                    // رفع صور
                    postId = await facebookService.createPhotoPost(
                        finalMessage,
                        mediaBuffers,
                        commentReply || '',
                        privateMessage || ''
                    );
                }
            } else {
                // منشور نصي فقط
                postId = await facebookService.createTextPost(
                    finalMessage,
                    commentReply || '',
                    privateMessage || ''
                );
            }
        } catch (error) {
            console.error('❌ خطأ في إنشاء المنشور:', error);
            
            if (error.message && error.message.includes('TOO_MANY_REQUESTS')) {
                return res.status(429).json({
                    success: false,
                    error: 'تم تجاوز عدد الطلبات المسموح بها. يرجى المحاولة مرة أخرى بعد فترة.',
                    details: error.message
                });
            }
            
            throw error;
        }

        console.log('✅ تم إنشاء المنشور بنجاح:', postId);
        res.status(200).json({ 
            success: true, 
            postId,
            message: 'تم إنشاء المنشور بنجاح'
        });
        
        // تنظيف الذاكرة بعد الانتهاء من العملية بنجاح
        if (global.gc) {
            try {
                global.gc();
                console.log(`🧹 تم تنظيف الذاكرة بعد إنشاء المنشور بنجاح`);
            } catch (e) {
                // تجاهل أي خطأ في تنظيف الذاكرة
            }
        }
    } catch (error) {
        console.error('❌ خطأ في إنشاء المنشور:', error);
        
        // حذف أي ملفات مؤقتة متبقية
        if (req.files && req.files.length > 0) {
            for (const file of req.files) {
                if (file.path) {
                    try {
                        await fs.promises.unlink(file.path).catch(() => {});
                    } catch (e) {
                        // تجاهل أخطاء الحذف
                    }
                }
            }
        }
        
        // التعامل مع أخطاء محددة
        if (error.message && error.message.includes('ENOSPC')) {
            return res.status(500).json({ 
                success: false, 
                error: 'لا توجد مساحة كافية على الخادم لرفع الملفات' 
            });
        }
        
        if (error.message && error.message.includes('Cloudinary')) {
            return res.status(500).json({ 
                success: false, 
                error: 'فشل في رفع الملفات إلى خدمة التخزين السحابي' 
            });
        }

        if (error.response && error.response.data && error.response.data.error) {
            return res.status(400).json({
                success: false,
                error: error.response.data.error.message || 'خطأ من فيسبوك',
                details: error.response.data.error
            });
        }
        
        res.status(500).json({ 
            success: false, 
            error: error.message || 'حدث خطأ أثناء إنشاء المنشور',
            details: error.response ? error.response.data : null
        });
    }
});

// ✅ نقطة نهاية مخصصة لتحميل الفيديوهات
router.post('/upload-video', authMiddleware, upload.single('video'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ 
                success: false, 
                message: "لم يتم تقديم ملف فيديو" 
            });
        }

        console.log(`📝 استلام طلب رفع فيديو:`, {
            fileName: req.file.originalname,
            fileSize: req.file.size,
            mimeType: req.file.mimetype
        });

        // التحقق من نوع الملف
        const acceptedTypes = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-ms-wmv'];
        if (!acceptedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({
                success: false,
                error: `نوع الفيديو غير مدعوم. الأنواع المدعومة هي: MP4, MOV, AVI, WMV`
            });
        }

        // التحقق من حجم الملف
        const maxSize = 100 * 1024 * 1024; // 100MB
        if (req.file.size > maxSize) {
            return res.status(400).json({
                success: false,
                error: `حجم الفيديو كبير جداً. يجب أن يكون أقل من 100 ميجابايت`
            });
        }

        const { message, commentReply, privateMessage, videoTitle } = req.body;
        
        try {
            // قراءة محتوى الملف
            const videoBuffer = await fs.promises.readFile(req.file.path);
            
            // إنشاء المنشور على فيسبوك باستخدام الدالة المخصصة للفيديو
            console.log('🔄 رفع ونشر الفيديو على فيسبوك...');
            const postId = await facebookService.createVideoPost(
                message || videoTitle || '',
                videoBuffer,
                commentReply || '',
                privateMessage || ''
            );

            // حذف الملف المؤقت
            await fs.promises.unlink(req.file.path).catch(err => {
                console.warn(`⚠️ تحذير: فشل في حذف الملف المؤقت:`, err);
            });

            console.log('✅ تم رفع ونشر الفيديو بنجاح:', postId);
            res.status(200).json({ 
                success: true, 
                postId,
                message: 'تم رفع ونشر الفيديو بنجاح'
            });
        } catch (error) {
            console.error('❌ خطأ في رفع ونشر الفيديو:', error);
            
            // حذف الملف المؤقت في حالة الفشل
            if (req.file.path) {
                await fs.promises.unlink(req.file.path).catch(() => {});
            }
            
            throw error;
        }
    } catch (error) {
        console.error('❌ خطأ عام في معالجة الفيديو:', error);
        
        // التعامل مع أخطاء محددة
        if (error.message.includes('ENOSPC')) {
            return res.status(500).json({ 
                success: false, 
                error: 'لا توجد مساحة كافية على الخادم لرفع الفيديو' 
            });
        }
        
        if (error.response && error.response.data && error.response.data.error) {
            return res.status(400).json({
                success: false,
                error: error.response.data.error.message || 'خطأ من فيسبوك',
                details: error.response.data.error
            });
        }
        
        res.status(500).json({ 
            success: false, 
            error: error.message || 'حدث خطأ أثناء رفع ونشر الفيديو',
            details: error.response ? error.response.data : null
        });
    }
});

// ✅ نقطة نهاية لحذف منشور فردي
router.delete('/posts/:id', async (req, res) => {
    try {
        const { id } = req.params;
        await Post.findByIdAndDelete(id);
        res.status(200).json({ success: true, message: "🗑️ تم حذف المنشور بنجاح!" });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لحذف منشورات متعددة
router.post('/posts/delete-multiple', async (req, res) => {
    try {
        const { postIds } = req.body;
        if (!postIds || postIds.length === 0) {
            return res.status(400).json({ success: false, message: "❌ يرجى تحديد منشورات للحذف!" });
        }

        await Post.deleteMany({ _id: { $in: postIds } });
        res.status(200).json({ success: true, message: `🗑️ تم حذف ${postIds.length} منشورات بنجاح!` });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لتحديث الرد التلقائي لمنشور محدد
router.post('/posts/:id/update-reply', async (req, res) => {
    try {
        const { id } = req.params;
        const { commentReply, privateMessage } = req.body;

        console.log('🔄 محاولة تحديث الرد التلقائي:', {
            postId: id,
            commentReply,
            privateMessage
        });

        // التحقق من وجود معرف المنشور
        if (!id) {
            console.log('❌ معرف المنشور مفقود');
            return res.status(400).json({ 
                success: false, 
                message: "معرف المنشور مطلوب" 
            });
        }

        // التحقق من وجود الرد التلقائي
        if (!commentReply) {
            console.log('❌ الرد التلقائي مفقود');
            return res.status(400).json({ 
                success: false, 
                message: "الرد التلقائي مطلوب" 
            });
        }

        // التحقق من صحة معرف MongoDB
        if (!mongoose.Types.ObjectId.isValid(id)) {
            console.log('❌ معرف المنشور غير صالح:', id);
            return res.status(400).json({
                success: false,
                message: "معرف المنشور غير صالح"
            });
        }

        // البحث عن المنشور في قاعدة البيانات
        const post = await Post.findById(id);
        if (!post) {
            console.log('❌ المنشور غير موجود:', id);
            return res.status(404).json({
                success: false,
                message: "المنشور غير موجود في قاعدة البيانات"
            });
        }

        // تحديث الرد التلقائي والرسالة الخاصة
        post.commentReply = commentReply;
        post.privateMessage = privateMessage || ''; // استخدام قيمة فارغة إذا لم يتم توفير رسالة خاصة

        // حفظ التغييرات
        await post.save();

        console.log('✅ تم تحديث الرد التلقائي بنجاح:', {
            postId: id,
            commentReply: post.commentReply,
            privateMessage: post.privateMessage
        });

        res.status(200).json({ 
            success: true, 
            message: "✅ تم تحديث الرد التلقائي بنجاح",
            post: {
                _id: post._id,
                commentReply: post.commentReply,
                privateMessage: post.privateMessage
            }
        });
    } catch (error) {
        console.error('❌ خطأ في تحديث الرد التلقائي:', error);
        res.status(500).json({ 
            success: false, 
            message: error.message || "حدث خطأ أثناء تحديث الرد التلقائي",
            error: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
});

// ✅ نقطة نهاية لإنشاء قالب جديد
router.post('/templates', async (req, res) => {
    try {
        const { title, commentReply, privateMessage } = req.body;

        if (!title || !commentReply || !privateMessage) {
            return res.status(400).json({ success: false, message: "❌ جميع الحقول مطلوبة!" });
        }

        const existingTemplate = await Template.findOne({ title });
        if (existingTemplate) {
            return res.status(400).json({ success: false, message: "❌ عنوان القالب مستخدم بالفعل!" });
        }

        const newTemplate = new Template({ title, commentReply, privateMessage });
        await newTemplate.save();

        res.status(201).json({ success: true, message: "✅ تم إنشاء القالب بنجاح!" });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لاسترجاع جميع القوالب
router.get('/templates', async (req, res) => {
    try {
        const templates = await Template.find();
        res.status(200).json(templates);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لتحديث قالب معين
router.put('/templates/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { title, commentReply, privateMessage } = req.body;

        // التحقق من وجود جميع الحقول المطلوبة
        if (!title || !commentReply || !privateMessage) {
            return res.status(400).json({ success: false, message: "❌ جميع الحقول مطلوبة!" });
        }

        // التحقق من عدم وجود قالب آخر بنفس العنوان (باستثناء القالب الحالي)
        const existingTemplate = await Template.findOne({ title, _id: { $ne: id } });
        if (existingTemplate) {
            return res.status(400).json({ success: false, message: "❌ عنوان القالب مستخدم بالفعل!" });
        }

        // تحديث القالب
        const updatedTemplate = await Template.findByIdAndUpdate(
            id, 
            { title, commentReply, privateMessage },
            { new: true, runValidators: true }
        );

        if (!updatedTemplate) {
            return res.status(404).json({ success: false, message: "❌ القالب غير موجود!" });
        }

        res.status(200).json({ 
            success: true, 
            message: "✅ تم تحديث القالب بنجاح!",
            template: updatedTemplate
        });
    } catch (error) {
        console.error('❌ خطأ في تحديث القالب:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية لحذف قالب معين
router.delete('/templates/:id', async (req, res) => {
    try {
        const { id } = req.params;
        await Template.findByIdAndDelete(id);
        res.status(200).json({ success: true, message: "🗑️ تم حذف القالب بنجاح!" });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ✅ نقطة نهاية للحصول على قائمة العملاء النشطين خلال الـ 24 ساعة الماضية
router.get('/active-customers', async (req, res) => {
    try {
        const { forceUpdate } = req.query;
        
        // التحقق أولاً من وجود بيانات في قاعدة البيانات
        let customers = await Customer.getActiveCustomers();
        
        // إذا كان هناك طلب تحديث، أو لا توجد بيانات في قاعدة البيانات، نقوم بتحديث البيانات من فيسبوك
        if (forceUpdate === 'true' || customers.length === 0) {
            const freshCustomers = await facebookService.getActiveCustomers();
            
            // حفظ/تحديث البيانات في قاعدة البيانات
            if (freshCustomers && freshCustomers.length > 0) {
                const syncResult = await Customer.syncFromFacebookData(freshCustomers);
                console.log(`🔄 تم مزامنة بيانات العملاء: ${syncResult.inserted} جديد، ${syncResult.matched} موجود، ${syncResult.modified} تم تحديثه`);
                
                // إعادة قراءة البيانات من قاعدة البيانات بعد التحديث
                customers = await Customer.getActiveCustomers();
            }
        }
        
        res.status(200).json({
            success: true,
            count: customers.length,
            customers: customers,
            fromCache: forceUpdate !== 'true' && customers.length > 0
        });
    } catch (error) {
        console.error('❌ خطأ في استرجاع قائمة العملاء النشطين:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في استرجاع قائمة العملاء النشطين"
        });
    }
});

// ✅ نقطة نهاية لتحديث بيانات العملاء بشكل صريح
router.post('/update-customers', async (req, res) => {
    try {
        console.log('🔄 بدء تحديث قائمة العملاء من فيسبوك...');
        
        // جلب البيانات الحديثة من فيسبوك
        const freshCustomers = await facebookService.getActiveCustomers();
        
        if (!freshCustomers || freshCustomers.length === 0) {
            return res.status(404).json({
                success: false,
                message: "لم يتم العثور على عملاء نشطين في الـ 24 ساعة الماضية"
            });
        }
        
        // حفظ/تحديث البيانات في قاعدة البيانات
        const syncResult = await Customer.syncFromFacebookData(freshCustomers);
        
        // إرجاع النتائج
        res.status(200).json({
            success: true,
            message: "تم تحديث بيانات العملاء بنجاح",
            stats: {
                totalFetched: freshCustomers.length,
                newCustomers: syncResult.inserted,
                updatedCustomers: syncResult.modified,
                unchanged: syncResult.matched - syncResult.modified
            }
        });
    } catch (error) {
        console.error('❌ خطأ في تحديث بيانات العملاء:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في تحديث بيانات العملاء"
        });
    }
});

// ✅ نقطة نهاية لتحديث حالة الموافقة على التسويق للعميل
router.put('/customer/:psid/marketing-status', async (req, res) => {
    try {
        const { psid } = req.params;
        const { status } = req.body;
        
        if (!psid) {
            return res.status(400).json({
                success: false,
                message: "معرف العميل (PSID) مطلوب"
            });
        }
        
        if (!['OPTED_IN', 'NOT_OPTED_IN', 'PENDING'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: "حالة غير صالحة. القيم المسموح بها: OPTED_IN, NOT_OPTED_IN, PENDING"
            });
        }
        
        // تحديث حالة العميل
        const updatedCustomer = await Customer.findOneAndUpdate(
            { psid },
            { $set: { marketing_opt_in_status: status } },
            { new: true }
        );
        
        if (!updatedCustomer) {
            return res.status(404).json({
                success: false,
                message: "لم يتم العثور على العميل"
            });
        }
        
        res.status(200).json({
            success: true,
            message: "تم تحديث حالة الموافقة بنجاح",
            customer: updatedCustomer
        });
    } catch (error) {
        console.error('❌ خطأ في تحديث حالة الموافقة للعميل:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في تحديث حالة الموافقة للعميل"
        });
    }
});

// ✅ نقطة نهاية لإرسال طلب موافقة على الرسائل التسويقية للعميل
router.post('/customer/:psid/request-marketing-optin', async (req, res) => {
    try {
        const { psid } = req.params;
        const { title, timezone = "Africa/Cairo", imageUrl } = req.body;
        
        if (!psid) {
            return res.status(400).json({
                success: false,
                message: "معرف العميل (PSID) مطلوب",
                code: "MISSING_PSID"
            });
        }
        
        // التحقق من حالة العميل الحالية (للسجلات فقط)
        const existingCustomer = await Customer.findOne({ psid });
        if (existingCustomer) {
            console.log(`🔍 العميل ${psid} موجود بالفعل بحالة: ${existingCustomer.marketing_opt_in_status}`);
            
            // التحقق من وقت آخر طلب تم إرساله (يوصى بفاصل 24 ساعة على الأقل بين الطلبات)
            if (existingCustomer.last_optin_request && 
                (new Date() - new Date(existingCustomer.last_optin_request)) < 24 * 60 * 60 * 1000) {
                
                console.log(`⚠️ تم إرسال طلب موافقة لهذا العميل قبل أقل من 24 ساعة!`);
                // لا نمنع الإرسال لكن نضيف تحذير
            }
        } else {
            console.log(`🔍 العميل ${psid} غير موجود في قاعدة البيانات، سيتم إنشاء سجل جديد`);
        }
        
        console.log(`🔔 إرسال طلب موافقة تسويقية للعميل: ${psid}`);
        
        // استخدام الدالة المحسنة مع تمرير جميع المعلمات المطلوبة
        const result = await facebookService.requestMarketingOptIn(psid, title, timezone, imageUrl);
        
        if (!result.success) {
            console.error(`❌ فشل في إرسال طلب الموافقة التسويقية: ${result.message} (رمز: ${result.code})`);
            
            // التعامل مع حالات الخطأ المحددة
            if (result.code === "RATE_LIMIT_EXCEEDED") {
                return res.status(429).json({
                    success: false,
                    message: result.message,
                    code: result.code,
                    retryAfter: "7d" // اقتراح الانتظار 7 أيام قبل المحاولة مرة أخرى
                });
            } else if (result.code === "USER_NOT_ELIGIBLE") {
                // تحديث حالة العميل في قاعدة البيانات
                await Customer.findOneAndUpdate(
                    { psid },
                    { 
                        $set: { 
                            marketing_opt_in_status: 'NOT_ELIGIBLE',
                            updated_time: new Date(),
                            ineligibility_reason: result.message
                        }
                    },
                    { new: true, upsert: true }
                );
                
                return res.status(400).json({
                    success: false,
                    message: result.message,
                    code: result.code,
                    customerStatus: 'NOT_ELIGIBLE'
                });
            } else if (result.code === "INVALID_ACCESS_TOKEN") {
                return res.status(401).json({
                    success: false,
                    message: result.message,
                    code: result.code,
                    action: "يرجى تحديث توكن الوصول للصفحة في إعدادات التطبيق"
                });
            } else if (result.code === "MAX_RETRIES_EXCEEDED") {
                return res.status(503).json({
                    success: false,
                    message: "الخدمة غير متاحة حالياً. يرجى المحاولة مرة أخرى لاحقاً.",
                    code: result.code,
                    originalError: result.message
                });
            }
            
            // أي خطأ آخر
            return res.status(500).json({
                success: false,
                message: result.message,
                code: result.code
            });
        }
        
        console.log('✅ رد API فيسبوك:', JSON.stringify(result.response, null, 2));
        
        // تحديث حالة العميل في قاعدة البيانات إلى "معلق"
        const updatedCustomer = await Customer.findOneAndUpdate(
            { psid },
            { 
                $set: { 
                    marketing_opt_in_status: 'PENDING',
                    updated_time: new Date(),
                    last_optin_request: new Date() // تسجيل وقت آخر طلب موافقة
                }
            },
            { new: true, upsert: true }
        );
        
        if (!existingCustomer) {
            console.log(`✅ تم إنشاء سجل جديد للعميل: ${psid} بحالة معلقة للموافقة التسويقية`);
            
            // تحديث المزيد من البيانات إذا كان الإنشاء جديداً
            await Customer.findOneAndUpdate(
                { psid },
                { 
                    $set: { 
                        name: req.body.name || 'زبون جديد',
                        created_at: new Date()
                    }
                }
            );
        } else {
            console.log(`✅ تم تحديث حالة العميل الموجود: ${psid} إلى "معلق"`);
        }
        
        // حساب الفاصل الزمني المتبقي قبل إمكانية إرسال طلب جديد (7 أيام بين الطلبات وفقاً لقواعد فيسبوك)
        const nextRequestDate = new Date();
        nextRequestDate.setDate(nextRequestDate.getDate() + 7);
        
        res.status(200).json({
            success: true,
            message: "تم إرسال طلب الموافقة على الرسائل التسويقية بنجاح",
            customerStatus: 'PENDING',
            canResendAfter: nextRequestDate.toISOString(),
            response: result.response
        });
    } catch (error) {
        console.error('❌ خطأ في إرسال طلب الموافقة التسويقية:', error);
        
        res.status(500).json({ 
            success: false, 
            message: "حدث خطأ غير متوقع أثناء معالجة الطلب",
            error: error.message,
            code: "UNEXPECTED_ERROR"
        });
    }
});

// ✅ نقطة نهاية لجلب إحصائيات الموافقة على الرسائل التسويقية
router.get('/marketing-stats', async (req, res) => {
    try {
        console.log('🔍 جلب إحصائيات الموافقة على الرسائل التسويقية');
        
        // استعلام قاعدة البيانات للحصول على عدد العملاء في كل حالة
        const optedInCount = await Customer.countDocuments({ marketing_opt_in_status: 'OPTED_IN' });
        const optedOutCount = await Customer.countDocuments({ marketing_opt_in_status: 'NOT_OPTED_IN' });
        const pendingCount = await Customer.countDocuments({ marketing_opt_in_status: 'PENDING' });
        const totalCount = await Customer.countDocuments();
        
        console.log(`✅ إحصائيات الموافقة: موافقين=${optedInCount}, رافضين=${optedOutCount}, معلقين=${pendingCount}, المجموع=${totalCount}`);
        
        res.status(200).json({
            success: true,
            stats: {
                optedIn: optedInCount,
                optedOut: optedOutCount,
                pending: pendingCount,
                total: totalCount
            }
        });
    } catch (error) {
        console.error('❌ خطأ في جلب إحصائيات الموافقة:', error);
        res.status(500).json({ 
            success: false, 
            message: "حدث خطأ أثناء جلب إحصائيات الموافقة على الرسائل التسويقية",
            error: error.message
        });
    }
});

// ✅ نقطة نهاية لجلب قائمة العملاء المشتركين في الرسائل التسويقية
router.get('/opted-in-customers', async (req, res) => {
    try {
        console.log('🔍 جلب قائمة العملاء المشتركين في الرسائل التسويقية');
        
        // جلب العملاء الذين لديهم حالة اشتراك OPTED_IN
        const optedInCustomers = await Customer.find({ 
            marketing_opt_in_status: 'OPTED_IN',
            notification_token: { $exists: true, $ne: null }
        }).sort({ updated_time: -1 }).limit(50);  // جلب آخر 50 عميل كحد أقصى مرتبين بالتاريخ
        
        const totalCount = await Customer.countDocuments({ 
            marketing_opt_in_status: 'OPTED_IN',
            notification_token: { $exists: true, $ne: null }
        });
        
        console.log(`✅ تم العثور على ${optedInCustomers.length} عميل مشترك في الرسائل التسويقية`);
        
        // جلب إحصائيات الموافقة أيضًا
        const optedInCount = await Customer.countDocuments({ marketing_opt_in_status: 'OPTED_IN' });
        const optedOutCount = await Customer.countDocuments({ marketing_opt_in_status: 'NOT_OPTED_IN' });
        const pendingCount = await Customer.countDocuments({ marketing_opt_in_status: 'PENDING' });
        const allTotalCount = await Customer.countDocuments();
        
        res.status(200).json({
            success: true,
            optedInCustomers,
            total: totalCount,
            stats: {
                optedIn: optedInCount,
                optedOut: optedOutCount,
                pending: pendingCount,
                total: allTotalCount
            }
        });
    } catch (error) {
        console.error('❌ خطأ في جلب قائمة العملاء المشتركين:', error);
        res.status(500).json({ 
            success: false, 
            message: "حدث خطأ أثناء جلب قائمة العملاء المشتركين",
            error: error.message
        });
    }
});

// ✅ نقطة نهاية لإرسال رسالة موحدة مع وسائط
router.post('/send-bulk-message-with-media', upload.array('media', 10), async (req, res) => {
    try {
        const { message, selectedCustomerIds } = req.body;
        const mediaFiles = req.files || [];

        // التحقق من وجود الرسالة
        if (!message || message.trim() === '') {
            return res.status(400).json({ 
                success: false, 
                message: "❌ الرسالة مطلوبة ولا يمكن أن تكون فارغة!" 
            });
        }

        // التحقق من طول الرسالة (حد Facebook هو 2000 حرف)
        if (message.length > 2000) {
            return res.status(400).json({ 
                success: false, 
                message: `❌ طول الرسالة يتجاوز الحد المسموح به! الحد الأقصى هو 2000 حرف، والرسالة الحالية تحتوي على ${message.length} حرف.` 
            });
        }

        // التحقق من صحة تنسيق مصفوفة العملاء
        let customerIds = [];
        if (selectedCustomerIds) {
            try {
                if (typeof selectedCustomerIds === 'string') {
                    customerIds = JSON.parse(selectedCustomerIds);
                } else {
                    customerIds = selectedCustomerIds;
                }
                
                if (!Array.isArray(customerIds)) {
                    throw new Error("تنسيق قائمة العملاء غير صالح");
                }
            } catch (error) {
                return res.status(400).json({ 
                    success: false, 
                    message: "❌ تنسيق قائمة العملاء غير صالح. يجب أن تكون مصفوفة من معرفات PSID." 
                });
            }
        }

        console.log(`🔄 بدء إرسال رسالة موحدة مع وسائط للعملاء...`);
        
        // تصنيف وتحميل الملفات إلى Cloudinary
        const imageUrls = [];
        const videoUrls = [];
        const audioUrls = [];
        
        if (mediaFiles && mediaFiles.length > 0) {
            console.log(`🔍 بدء معالجة ${mediaFiles.length} ملف وسائط باستخدام Cloudinary...`);
            
            for (const file of mediaFiles) {
                try {
                    console.log(`🔹 معالجة الملف قبل الرفع: ${file.originalname} ${file.mimetype}`);
                    
                    // تصنيف الملف حسب نوع الوسائط
                    const mediaType = getMediaType(file.mimetype);
                    
                    // التحقق من أن الملف له تنسيق مدعوم
                    if (mediaType === 'unknown') {
                        console.warn(`⚠️ تم تجاهل ملف غير مدعوم: ${file.originalname} (${file.mimetype})`);
                        continue;
                    }
                    
                    console.log(`🔹 بدء رفع الملف إلى Cloudinary: ${file.originalname} (${mediaType})`);
                    
                    // تحميل الملف إلى Cloudinary
                    const cloudinaryResult = await cloudinary.uploader.upload(file.path, {
                        resource_type: mediaType === 'audio' ? 'video' : 'auto', // Cloudinary يستخدم resource_type=video للصوت أيضًا
                        folder: 'facebook-bot',
                        use_filename: true,
                        unique_filename: true
                    });
                    
                    console.log(`✅ تم رفع الملف بنجاح إلى Cloudinary: ${cloudinaryResult.secure_url}`);
                    
                    // إضافة الملف إلى المصفوفة المناسبة حسب نوعه
                    if (mediaType === 'image') {
                        imageUrls.push(cloudinaryResult.secure_url);
                    } else if (mediaType === 'video') {
                        videoUrls.push(cloudinaryResult.secure_url);
                    } else if (mediaType === 'audio') {
                        audioUrls.push(cloudinaryResult.secure_url);
                    }
                    
                    // حذف الملف المؤقت بعد الرفع
                    fs.unlinkSync(file.path);
                } catch (uploadError) {
                    console.error(`❌ خطأ في رفع الملف ${file.originalname}:`, uploadError);
                    // نستمر في المعالجة حتى لو فشل رفع ملف واحد
                }
            }
        }
        
        // طباعة عدد الملفات من كل نوع
        console.log(`✅ تم رفع الوسائط: ${imageUrls.length} صور، ${videoUrls.length} فيديوهات، ${audioUrls.length} مقاطع صوتية`);
        
        // إذا تم تحديد عملاء محددين، نستخدم هذه القائمة
        let options = {
            images: imageUrls, // إضافة روابط الصور إلى الخيارات
            videos: videoUrls, // إضافة روابط الفيديوهات إلى الخيارات
            audioClips: audioUrls // إضافة روابط المقاطع الصوتية إلى الخيارات
        };
        
        if (customerIds && customerIds.length > 0) {
            options.selectedCustomerIds = customerIds;
            console.log(`📋 تم تحديد ${customerIds.length} عميل للإرسال`);
        } else {
            // إذا لم يتم تحديد عملاء، نستخدم العملاء من قاعدة البيانات
            const customersFromDB = await Customer.getActiveCustomers();
            if (customersFromDB.length > 0) {
                options.preloadedCustomers = customersFromDB;
                console.log(`📋 استخدام ${customersFromDB.length} عميل من قاعدة البيانات`);
            }
        }
        
        const results = await facebookService.sendBulkMessageToActiveCustomers(message, options);
        
        res.status(200).json({
            success: results.success,
            message: results.message,
            stats: {
                totalCustomers: results.totalCustomers,
                selectedCustomers: results.selectedCustomers || results.totalCustomers,
                sentCount: results.sentCount,
                failedCount: results.failedCount,
                media: {
                    images: imageUrls.length,
                    videos: videoUrls.length,
                    audio: audioUrls.length
                }
            },
            mediaUrls: {
                images: imageUrls,
                videos: videoUrls,
                audio: audioUrls
            },
            failedCustomers: results.failedCustomers
        });
    } catch (error) {
        console.error('❌ خطأ في إرسال الرسالة الموحدة مع وسائط:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في إرسال الرسالة الموحدة مع وسائط للعملاء"
        });
    }
});

// دالة مساعدة لتحديد نوع الوسائط من نوع MIME
function getMediaType(mimeType) {
    if (!mimeType) return 'unknown';
    
    if (mimeType.startsWith('image/')) {
        return 'image';
    } else if (mimeType.startsWith('video/')) {
        return 'video';
    } else if (mimeType.startsWith('audio/') || mimeType === 'application/ogg') {
        return 'audio';
    }
    
    return 'unknown';
}

// ✅ نقطة نهاية لإرسال رسالة موحدة لمجموعة محددة من العملاء
router.post('/send-bulk-message', async (req, res) => {
    try {
        const { message, selectedCustomerIds, images = [], videos = [], audioClips = [] } = req.body;

        // حساب عدد الوسائط
        const totalMedia = images.length + videos.length + audioClips.length;
        
        // التحقق من وجود الرسالة أو وسائط
        if ((!message || message.trim() === '') && totalMedia === 0) {
            return res.status(400).json({ 
                success: false, 
                message: "❌ يجب توفير نص الرسالة أو إرفاق وسائط على الأقل!" 
            });
        }

        // التحقق من طول الرسالة (حد Facebook هو 2000 حرف)
        if (message && message.length > 2000) {
            return res.status(400).json({ 
                success: false, 
                message: `❌ طول الرسالة يتجاوز الحد المسموح به! الحد الأقصى هو 2000 حرف، والرسالة الحالية تحتوي على ${message.length} حرف.` 
            });
        }

        console.log(`🔄 بدء إرسال رسالة موحدة للعملاء...`);
        
        if (totalMedia > 0) {
            console.log(`📊 الوسائط: ${images.length} صورة، ${videos.length} فيديو، ${audioClips.length} مقطع صوتي`);
        }
        
        // إذا تم تحديد عملاء محددين، نستخدم هذه القائمة
        let options = {
            images: images, // إضافة الصور إلى الخيارات
            videos: videos, // إضافة الفيديوهات إلى الخيارات
            audioClips: audioClips // إضافة المقاطع الصوتية إلى الخيارات
        };
        
        if (selectedCustomerIds && Array.isArray(selectedCustomerIds) && selectedCustomerIds.length > 0) {
            options.selectedCustomerIds = selectedCustomerIds;
            console.log(`📋 تم تحديد ${selectedCustomerIds.length} عميل للإرسال`);
        } else {
            // إذا لم يتم تحديد عملاء، نستخدم العملاء من قاعدة البيانات
            const customersFromDB = await Customer.getActiveCustomers();
            if (customersFromDB.length > 0) {
                options.preloadedCustomers = customersFromDB;
                console.log(`📋 استخدام ${customersFromDB.length} عميل من قاعدة البيانات`);
            }
        }
        
        const results = await facebookService.sendBulkMessageToActiveCustomers(message, options);
        
        res.status(200).json({
            success: results.success,
            message: results.message,
            stats: {
                totalCustomers: results.totalCustomers,
                selectedCustomers: results.selectedCustomers || results.totalCustomers,
                sentCount: results.sentCount,
                failedCount: results.failedCount,
                media: {
                    images: images.length,
                    videos: videos.length,
                    audio: audioClips.length
                }
            },
            failedCustomers: results.failedCustomers
        });
    } catch (error) {
        console.error('❌ خطأ في إرسال الرسالة الموحدة للعملاء:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في إرسال الرسالة الموحدة للعملاء"
        });
    }
});

// ✅ نقطة نهاية لمعالجة الويب هوك (Webhook) من فيسبوك
router.post('/webhook', async (req, res) => {
    try {
        console.log('🔔 تم استلام طلب ويب هوك جديد');
        console.log('=== بداية بيانات الويب هوك ===');
        console.log('Headers:', JSON.stringify(req.headers, null, 2));
        console.log('Body:', JSON.stringify(req.body, null, 2));
        console.log('=== نهاية بيانات الويب هوك ===');

        const body = req.body;

        // التحقق من قدوم الطلب من فيسبوك
        if (body.object !== 'page') {
            console.log('⚠️ تم استلام طلب ويب هوك لكنه ليس من صفحة فيسبوك');
            return res.sendStatus(404);
        }

        // معالجة كل دخل للويب هوك
        for (const entry of body.entry) {
            console.log('🔄 معالجة مدخل جديد:', JSON.stringify(entry, null, 2));
            
            // معالجة الرسائل
            if (entry.messaging) {
                for (const messagingEvent of entry.messaging) {
                    console.log('📩 حدث رسالة جديد:', JSON.stringify(messagingEvent, null, 2));
                    
                    // التحقق من نوع الحدث
                    if (messagingEvent.message) {
                        console.log('📬 رسالة نصية من المستخدم:', messagingEvent.message.text);
                    } else if (messagingEvent.postback) {
                        console.log('🔄 postback من المستخدم:', messagingEvent.postback);
                    }
                }
            }
            
            // معالجة تغييرات الصفحة
            if (entry.changes) {
                console.log('📝 تغييرات في الصفحة:', JSON.stringify(entry.changes, null, 2));
            }
        }

        // إرسال استجابة سريعة لفيسبوك
        console.log('✅ تمت معالجة الويب هوك بنجاح');
        res.status(200).send('EVENT_RECEIVED');
    } catch (error) {
        console.error('❌ خطأ في معالجة الويب هوك:', error);
        res.sendStatus(500);
    }
});

// ✅ نقطة نهاية للتحقق من الويب هوك (ضرورية لإعداد الويب هوك)
router.get('/webhook', (req, res) => {
    // تعيين رمز تحقق الويب هوك في متغيرات البيئة
    const VERIFY_TOKEN = process.env.FB_WEBHOOK_VERIFY_TOKEN || 'your_verify_token_here';
    
    // احصل على المعلمات من طلب التحقق
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    
    // تحقق من أن الرمز ووضع التحقق متطابقان
    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('✅ تم التحقق من الويب هوك بنجاح!');
            res.status(200).send(challenge);
        } else {
            // رمز غير صالح
            console.log('❌ فشل التحقق من الويب هوك، رمز غير صالح.');
            res.sendStatus(403);
        }
    } else {
        // معلمات مفقودة
        console.log('❌ فشل التحقق من الويب هوك، معلمات مفقودة.');
        res.sendStatus(400);
    }
});

// ✅ دالة مساعدة لمعالجة إشعارات الموافقة على الرسائل التسويقية
async function handleMessagingOptin(optinEvent) {
    try {
        console.log('📣 إشعار موافقة تسويقية (بيانات كاملة):', JSON.stringify(optinEvent, null, 2));
        
        const psid = optinEvent.sender.id;
        const optin = optinEvent.optin;
        
        console.log('🔍 معلومات الموافقة المستلمة:');
        console.log(`- معرف المرسل (PSID): ${psid}`);
        console.log(`- نوع الموافقة: ${optin.type || 'غير محدد'}`);
        console.log(`- حالة الموافقة: ${optin.notification_messages_status || 'غير محددة'}`);
        console.log(`- توكن الإشعار: ${optin.notification_messages_token || 'غير موجود'}`);
        
        // التحقق من نوع الموافقة وحالتها - لفحص أشكال مختلفة من الاستجابة
        const isOptIn = (
            // الشكل القياسي للموافقة
            (optin.type === 'notification_messages' && optin.notification_messages_status === 'OPTED_IN') ||
            // شكل بديل قد يستخدمه فيسبوك
            (optin.type === 'one_time_notif_req' && optin.one_time_notif_token) ||
            // شكل آخر محتمل
            (optin.notification_messages_token)
        );
        
        // الحصول على التوكن من الأماكن المحتملة المختلفة
        const notificationToken = 
            optin.notification_messages_token || 
            optin.one_time_notif_token || 
            null;
        
        if (isOptIn) {
            console.log(`✅ العميل ${psid} وافق على استلام الرسائل التسويقية!`);
            
            // تحديث حالة الموافقة في قاعدة البيانات
            const updatedCustomer = await Customer.findOneAndUpdate(
                { psid },
                { 
                    $set: { 
                        marketing_opt_in_status: 'OPTED_IN',
                        notification_token: notificationToken,
                        last_token_update: new Date()
                    }
                },
                { new: true, upsert: true }
            );
            
            if (updatedCustomer) {
                console.log(`✅ تم تحديث حالة العميل ${psid} إلى "موافق" في قاعدة البيانات.`);
                
                // تسجيل معلومات التوكن للاستخدام لاحقاً
                if (notificationToken) {
                    console.log(`🔑 تم حفظ توكن الرسائل التسويقية: ${notificationToken}`);
                }
            } else {
                console.log(`⚠️ حدث خطأ غير متوقع في تحديث العميل ${psid}`);
            }
        } 
        // في حالة عدم الموافقة أو إلغاء الموافقة
        else if (optin.notification_messages_status === 'OPTED_OUT') {
            console.log(`⚠️ العميل ${psid} ألغى موافقته على استلام الرسائل التسويقية.`);
            
            // تحديث حالة الموافقة في قاعدة البيانات
            await Customer.findOneAndUpdate(
                { psid },
                { 
                    $set: { 
                        marketing_opt_in_status: 'NOT_OPTED_IN', 
                        notification_token: null,
                        last_token_update: new Date()
                    }
                },
                { new: true, upsert: true }
            );
            
            console.log(`✅ تم تحديث حالة العميل ${psid} إلى "غير موافق" في قاعدة البيانات.`);
        } else {
            console.log(`⚠️ نوع أو حالة موافقة غير معروفة للعميل ${psid}. المعلومات المستلمة قد تكون في صيغة مختلفة.`);
        }
    } catch (error) {
        console.error('❌ خطأ في معالجة إشعار الموافقة التسويقية:', error);
    }
}

// ✅ نقطة نهاية للتحكم في إعدادات الإرسال التلقائي لطلبات الموافقة التسويقية
router.post('/auto-optin/settings', async (req, res) => {
    try {
        const { enabled, delaySeconds } = req.body;
        
        // تحديث الإعدادات في قاعدة البيانات
        const settings = await AutoOptInSettings.getSingletonSettings();
        
        if (enabled !== undefined) {
            settings.isEnabled = enabled;
            console.log(`🔄 تم ${enabled ? 'تفعيل' : 'تعطيل'} ميزة الإرسال التلقائي لطلبات الموافقة التسويقية`);
        }
        
        if (delaySeconds !== undefined) {
            // التحقق من صحة القيمة
            const delay = parseInt(delaySeconds);
            if (isNaN(delay) || delay < 10 || delay > 300) {
                return res.status(400).json({
                    success: false,
                    message: "قيمة التأخير غير صالحة. يجب أن تكون بين 10 و 300 ثانية."
                });
            }
            
            settings.delaySeconds = delay;
            console.log(`🔄 تم تعيين تأخير الإرسال التلقائي لطلبات الموافقة إلى ${delay} ثانية`);
        }
        
        await settings.save();
        
        // إرجاع الإعدادات المحدثة
        res.status(200).json({
            success: true,
            message: "تم تحديث إعدادات الإرسال التلقائي لطلبات الموافقة بنجاح",
            settings: {
                enabled: settings.isEnabled,
                delaySeconds: settings.delaySeconds
            }
        });
    } catch (error) {
        console.error('❌ خطأ في تحديث إعدادات الإرسال التلقائي:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// ✅ نقطة نهاية للحصول على إعدادات الإرسال التلقائي الحالية
router.get('/auto-optin/settings', async (req, res) => {
    try {
        const settings = await AutoOptInSettings.getSingletonSettings();
        
        res.status(200).json({
            success: true,
            settings: {
                enabled: settings.isEnabled,
                delaySeconds: settings.delaySeconds
            }
        });
    } catch (error) {
        console.error('❌ خطأ في استرجاع إعدادات الإرسال التلقائي:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// ✅ نقطة نهاية لاختبار إرسال طلب موافقة تسويقية لعميل معين
router.post('/customer/:psid/test-auto-optin', async (req, res) => {
    try {
        const { psid } = req.params;
        const { delaySeconds } = req.body;
        
        if (!psid || typeof psid !== 'string' || psid.length < 5) {
            return res.status(400).json({
                success: false,
                message: "معرف العميل غير صالح"
            });
        }
        
        // جلب العميل من قاعدة البيانات
        const customer = await Customer.findOne({ psid });
        
        if (!customer) {
            return res.status(404).json({
                success: false,
                message: "لم يتم العثور على العميل"
            });
        }
        
        // تحديد فترة التأخير
        const delay = parseInt(delaySeconds) || parseInt(process.env.AUTO_OPTIN_DELAY_SECONDS || '60');
        
        // استيراد خدمة الإرسال التلقائي
        const autoOptInService = (await import('../services/autoOptInService.js')).default;
        
        // جدولة إرسال طلب الموافقة
        const scheduled = await autoOptInService.scheduleOptInRequest(psid, delay);
        
        if (scheduled) {
            res.status(200).json({
                success: true,
                message: `تم جدولة طلب الموافقة للعميل ${psid} بنجاح. سيتم إرساله بعد ${delay} ثانية.`,
                customer: {
                    psid: customer.psid,
                    name: customer.name,
                    current_status: customer.marketing_opt_in_status
                }
            });
        } else {
            res.status(200).json({
                success: false,
                message: "لم يتم جدولة طلب الموافقة. قد يكون العميل موافق بالفعل أو لديه طلب معلق حديث.",
                customer: {
                    psid: customer.psid,
                    name: customer.name,
                    current_status: customer.marketing_opt_in_status
                }
            });
        }
    } catch (error) {
        console.error('❌ خطأ في اختبار الإرسال التلقائي:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// ✅ نقطة نهاية لإرسال رسالة تسويقية للعملاء الموافقين
router.post('/send-marketing-message', async (req, res) => {
    try {
        const { message, images = [], videos = [], audioClips = [], selectedCustomerIds = [] } = req.body;

        // حساب إجمالي عدد الوسائط
        const totalMedia = images.length + videos.length + audioClips.length;
        
        // التحقق من وجود الرسالة أو وسائط
        if ((!message || message.trim() === '') && totalMedia === 0) {
            return res.status(400).json({ 
                success: false, 
                message: "❌ يجب توفير نص الرسالة أو إرفاق وسائط على الأقل!" 
            });
        }

        // التحقق من طول الرسالة (حد Facebook هو 2000 حرف)
        if (message && message.length > 2000) {
            return res.status(400).json({ 
                success: false, 
                message: `❌ طول الرسالة يتجاوز الحد المسموح به! الحد الأقصى هو 2000 حرف، والرسالة الحالية تحتوي على ${message.length} حرف.` 
            });
        }

        console.log(`🔄 بدء إرسال رسالة تسويقية للعملاء الموافقين...`);
        
        if (totalMedia > 0) {
            console.log(`📊 الوسائط: ${images.length} صورة، ${videos.length} فيديو، ${audioClips.length} مقطع صوتي`);
        }
        
        // تحديد قائمة العملاء المستهدفين
        let targetCustomers;
        if (selectedCustomerIds && selectedCustomerIds.length > 0) {
            // إذا تم تحديد عملاء معينين، نجلب فقط هؤلاء العملاء
            targetCustomers = await Customer.find({
                psid: { $in: selectedCustomerIds },
                marketing_opt_in_status: 'OPTED_IN',
                notification_token: { $exists: true, $ne: null },
                is_valid_psid: { $ne: false }
            });
            console.log(`📋 تم تحديد ${selectedCustomerIds.length} عميل، وجد منهم ${targetCustomers.length} عميل مؤهل`);
        } else {
            // إذا لم يتم تحديد عملاء، نجلب جميع العملاء الموافقين
            targetCustomers = await Customer.find({
                marketing_opt_in_status: 'OPTED_IN',
                notification_token: { $exists: true, $ne: null },
                is_valid_psid: { $ne: false }
            });
            console.log(`📋 جلب جميع العملاء الموافقين: ${targetCustomers.length} عميل`);
        }
        
        if (targetCustomers.length === 0) {
            return res.status(400).json({
                success: false,
                message: selectedCustomerIds && selectedCustomerIds.length > 0 
                    ? "لم يتم العثور على عملاء مؤهلين من القائمة المحددة"
                    : "لا يوجد عملاء موافقين على استلام الرسائل التسويقية حالياً."
            });
        }

        // تجميع كل المحتوى في رسالة واحدة لكل مستخدم
        async function sendCombinedMessage(customer) {
            // إرسال النص الأساسي أولاً إذا وجد
            if (message && message.trim() !== '') {
                await axios.post(
                    `https://graph.facebook.com/v22.0/${process.env.PAGE_ID}/messages`,
                    {
                        recipient: {
                            notification_messages_token: customer.notification_token
                        },
                        message: {
                            text: message
                        }
                    },
                    {
                        params: { access_token: process.env.FB_PAGE_ACCESS_TOKEN }
                    }
                );
            }

            // إرسال الصور في رسالة واحدة إذا وجدت
            if (images.length > 0) {
                const elements = images.map((imageUrl, index) => ({
                    title: index === 0 && message ? message.substring(0, 80) : `صورة ${index + 1}`,
                    image_url: imageUrl,
                    subtitle: index === 0 && message ? message.substring(0, 80) : ""
                }));

                await axios.post(
                    `https://graph.facebook.com/v22.0/${process.env.PAGE_ID}/messages`,
                    {
                        recipient: {
                            notification_messages_token: customer.notification_token
                        },
                        message: {
                            attachment: {
                                type: "template",
                                payload: {
                                    template_type: "generic",
                                    elements: elements.slice(0, 10)
                                }
                            }
                        }
                    },
                    {
                        params: { access_token: process.env.FB_PAGE_ACCESS_TOKEN }
                    }
                );
            }

            // إرسال الفيديوهات والمقاطع الصوتية
            const mediaAttachments = [
                ...videos.map(url => ({ type: 'video', url })),
                ...audioClips.map(url => ({ type: 'audio', url }))
            ];

            for (const media of mediaAttachments) {
                await axios.post(
                    `https://graph.facebook.com/v22.0/${process.env.PAGE_ID}/messages`,
                    {
                        recipient: {
                            notification_messages_token: customer.notification_token
                        },
                        message: {
                            attachment: {
                                type: media.type,
                                payload: {
                                    url: media.url
                                }
                            }
                        }
                    },
                    {
                        params: { access_token: process.env.FB_PAGE_ACCESS_TOKEN }
                    }
                );
            }
        }
        
        // إحصائيات الإرسال
        let sentCount = 0;
        let failedCount = 0;
        const failedCustomers = [];
        
        // إرسال الرسائل للعملاء المستهدفين
        for (const [index, customer] of targetCustomers.entries()) {
            try {
                console.log(`🔄 إرسال رسالة للعميل ${customer.name || customer.psid} (${index + 1}/${targetCustomers.length})`);
                
                // إرسال جميع المحتوى للعميل الحالي
                await sendCombinedMessage(customer);
                
                console.log(`✅ تم إرسال الرسالة بنجاح للعميل ${customer.name || customer.psid}`);
                sentCount++;

                // انتظار 5 ثوانٍ قبل الانتقال للعميل التالي
                if (index < targetCustomers.length - 1) {
                    console.log('⏳ انتظار 5 ثوانٍ قبل إرسال الرسالة التالية...');
                    await new Promise(resolve => setTimeout(resolve, 5000));
                }
            } catch (error) {
                failedCount++;
                
                if (error.response?.data?.error?.code === 551 || 
                    error.response?.data?.error?.message?.includes('token')) {
                    console.log(`⚠️ رمز الإشعار غير صالح للعميل ${customer.psid}. تحديث حالته...`);
                    
                    await Customer.findOneAndUpdate(
                        { psid: customer.psid },
                        { $set: { marketing_opt_in_status: 'NOT_OPTED_IN', notification_token: null } }
                    );
                }
                
                failedCustomers.push({
                    psid: customer.psid,
                    name: customer.name,
                    error: error.response?.data?.error?.message || error.message
                });
                
                console.error(`❌ فشل إرسال الرسالة التسويقية للعميل ${customer.name || customer.psid}:`, 
                            error.response?.data?.error || error.message);
            }
        }
        
        const results = {
            success: sentCount > 0,
            message: `تم إرسال الرسالة التسويقية بنجاح إلى ${sentCount} من أصل ${targetCustomers.length} عميل`,
            totalCustomers: targetCustomers.length,
            sentCount,
            failedCount,
            media: {
                images: images.length,
                videos: videos.length,
                audio: audioClips.length
            },
            failedCustomers: failedCustomers.length > 0 ? failedCustomers : undefined
        };
        
        console.log(`✅ انتهى إرسال الرسائل التسويقية: ${sentCount} ناجح، ${failedCount} فاشل`);
        res.status(200).json(results);
    } catch (error) {
        console.error('❌ خطأ عام في إرسال الرسائل التسويقية:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message,
            message: "فشل في إرسال الرسائل التسويقية"
        });
    }
});

// ✅ نقطة نهاية لجلب تصنيفات/علامات فيسبوك المخصصة
router.get('/labels', authMiddleware, async (req, res) => {
    try {
        console.log('📥 طلب جلب تصنيفات فيسبوك...');
        
        const result = await facebookService.getFacebookLabels();
        
        
        if (result.success) {
            console.log(`✅ تم جلب ${result.labels.length} تصنيف بنجاح!`);
            res.status(200).json({
                success: true,
                labels: result.labels
            });
        } else {
            console.error(`❌ فشل في جلب التصنيفات: ${result.message}`);
            res.status(500).json({
                success: false,
                message: result.message
            });
        }
    } catch (error) {
        console.error('❌ خطأ عام في طلب جلب التصنيفات:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'حدث خطأ أثناء جلب تصنيفات فيسبوك'
        });
    }
});

// ✅ نقطة نهاية لإنشاء تصنيف/علامة جديدة في فيسبوك
router.post('/labels', authMiddleware, async (req, res) => {
    try {
        const { labelName } = req.body;
        
        if (!labelName || typeof labelName !== 'string' || labelName.trim() === '') {
            return res.status(400).json({
                success: false,
                message: 'اسم التصنيف مطلوب ولا يمكن أن يكون فارغاً'
            });
        }
        
        console.log(`📥 طلب إنشاء تصنيف جديد باسم: "${labelName}"`);
        
        const result = await facebookService.createFacebookLabel(labelName);
        
        if (result.success) {
            console.log(`✅ تم إنشاء التصنيف "${labelName}" بنجاح! المعرف: ${result.label.id}`);
            res.status(201).json({
                success: true,
                message: result.message,
                label: result.label
            });
        } else {
            console.error(`❌ فشل في إنشاء التصنيف: ${result.message}`);
            res.status(400).json({
                success: false,
                message: result.message
            });
        }
    } catch (error) {
        console.error('❌ خطأ عام في طلب إنشاء تصنيف:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'حدث خطأ أثناء إنشاء تصنيف فيسبوك'
        });
    }
});

// ✅ نقطة نهاية لربط تصنيف/علامة بمستخدم
router.post('/labels/:labelId/associate', authMiddleware, async (req, res) => {
    try {
        const { labelId } = req.params;
        const { psid } = req.body;
        
        if (!psid || typeof psid !== 'string' || psid.trim() === '') {
            return res.status(400).json({
                success: false,
                message: 'معرف المستخدم (PSID) مطلوب ولا يمكن أن يكون فارغاً'
            });
        }
        
        console.log(`📥 طلب ربط التصنيف (${labelId}) بالمستخدم (${psid})...`);
        
        const result = await facebookService.associateLabelWithUser(labelId, psid);
        
        if (result.success) {
            console.log(`✅ تم ربط التصنيف (${labelId}) بالمستخدم (${psid}) بنجاح!`);
            res.status(200).json({
                success: true,
                message: result.message,
                savedInDb: result.savedInDb || false
            });
        } else {
            console.error(`❌ فشل في ربط التصنيف بالمستخدم: ${result.message}`);
            res.status(400).json({
                success: false,
                message: result.message
            });
        }
    } catch (error) {
        console.error('❌ خطأ عام في طلب ربط تصنيف بمستخدم:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'حدث خطأ أثناء ربط تصنيف فيسبوك بالمستخدم'
        });
    }
});

// ✅ مزامنة تصنيفات العملاء مع فيسبوك (غير مدعومة من فيسبوك)
router.post('/sync-customer-labels', authMiddleware, async (req, res) => {
  try {
    const { psid } = req.body;
    
    console.log(`📥 طلب مزامنة تصنيفات العملاء... (غير مدعومة)`);
    
    // استيراد نموذج CustomerLabel
    const CustomerLabel = (await import('../models/customerLabelModel.js')).default;
    
    // إعلام المستخدم أن هذه الميزة غير مدعومة
    const responseMessage = {
      success: false,
      message: "عملية مزامنة تصنيفات العملاء مع فيسبوك غير مدعومة.",
      details: "وفقًا لتوثيق Facebook Graph API، لا يمكن جلب تصنيفات العملاء بشكل مباشر.",
      recommendation: "يمكنك استخدام ميزة إضافة وإزالة التصنيفات محليًا، وستعمل ميزة Webhook لاستلام تغييرات التصنيفات من فيسبوك بشكل طبيعي."
    };
    
    // جلب التصنيفات المحلية فقط
    if (psid) {
      // جلب تصنيفات عميل محدد
      const customerLabels = await CustomerLabel.getCustomerLabels(psid);
      responseMessage.customerLabels = customerLabels;
    } else {
      // جلب جميع تصنيفات العملاء المخزنة محليًا
      const allCustomerLabels = await CustomerLabel.getAllCustomerLabels();
      
      // تحويل البيانات إلى الصيغة المطلوبة
      const formattedLabels = {};
      allCustomerLabels.forEach(label => {
        if (!formattedLabels[label.psid]) {
          formattedLabels[label.psid] = [];
        }
        
        formattedLabels[label.psid].push({
          id: label.labelId,
          labelName: label.labelName
        });
      });
      
      responseMessage.customerLabels = formattedLabels;
    }
    
    res.status(200).json(responseMessage);
  } catch (error) {
    console.error('❌ خطأ في طلب التصنيفات:', error.message);
    res.status(500).json({
      success: false,
      message: error.message || 'حدث خطأ أثناء معالجة طلب التصنيفات'
    });
  }
});

// ✅ نقطة نهاية للتحقق من صحة معرف العميل PSID
router.post('/verify-psid', authMiddleware, async (req, res) => {
  try {
    const { psid } = req.body;
    
    if (!psid || typeof psid !== 'string' || psid.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'معرف المستخدم (PSID) مطلوب ولا يمكن أن يكون فارغاً'
      });
    }
    
    console.log(`📥 طلب التحقق من صحة معرف العميل (${psid})...`);
    
    // استخدام دالة getUserProfile للتحقق من صلاحية PSID
    const profileResult = await facebookService.getUserProfile(psid);
    
    if (profileResult.success) {
      console.log(`✅ معرف العميل (${psid}) صالح. الاسم: ${profileResult.name}`);
      
      // إذا كان هناك علامة assumed_valid، نضيف ملاحظة في السجل
      const isAssumedValid = profileResult.assumed_valid === true;
      if (isAssumedValid) {
        console.log(`ℹ️ صلاحية PSID تم افتراضها بسبب عدم القدرة على التحقق من خلال API`);
      }
      
      // تحديث حالة العميل في قاعدة البيانات
      const Customer = (await import('../models/customerModel.js')).default;
      
      await Customer.findOneAndUpdate(
        { psid },
        { 
          $set: { 
            is_valid_psid: true,
            name: profileResult.name,
            profile_pic: profileResult.profile_pic,
            updated_time: new Date()
          },
          $unset: {
            invalid_psid_reason: "",
            last_error_date: ""
          }
        },
        { upsert: true, new: true }
      );
      
      res.status(200).json({
        success: true,
        message: `معرف العميل (${psid}) صالح`,
        profile: {
          name: profileResult.name,
          profile_pic: profileResult.profile_pic
        },
        assumed_valid: isAssumedValid
      });
    } else {
      console.error(`❌ معرف العميل (${psid}) غير صالح:`, profileResult.error || 'سبب غير معروف');
      
      // تحديث حالة العميل في قاعدة البيانات
      const Customer = (await import('../models/customerModel.js')).default;
      
      await Customer.findOneAndUpdate(
        { psid },
        { 
          $set: { 
            is_valid_psid: false,
            invalid_psid_reason: profileResult.error || 'معرف غير صالح',
            last_error_date: new Date(),
            updated_time: new Date()
          }
        },
        { upsert: true, new: true }
      );
      
      res.status(200).json({
        success: false,
        message: `معرف العميل (${psid}) غير صالح: ${profileResult.error || 'سبب غير معروف'}`
      });
    }
  } catch (error) {
    console.error('❌ خطأ في التحقق من معرف العميل:', error.message);
    res.status(500).json({
      success: false,
      message: error.message || 'حدث خطأ أثناء التحقق من معرف العميل'
    });
  }
});

// ✅ نقطة نهاية لإعادة تعيين حالة صلاحية PSID للعملاء
router.post('/reset-psid-status', authMiddleware, async (req, res) => {
  try {
    const { psids } = req.body;
    
    console.log('📥 طلب إعادة تعيين حالة صلاحية PSID للعملاء...');
    
    // يمكن تحديد معرفات معينة أو تطبيق العملية على جميع العملاء المصنفين كغير صالحين
    const Customer = (await import('../models/customerModel.js')).default;
    const result = await Customer.resetPsidValidity(Array.isArray(psids) ? psids : null);
    
    // تسجيل النتيجة
    console.log(`✅ تم إعادة تعيين حالة صلاحية PSID لـ ${result.modifiedCount} عميل`);
    
    res.status(200).json({
      success: true,
      message: `تم إعادة تعيين حالة صلاحية PSID لـ ${result.modifiedCount} عميل`,
      modifiedCount: result.modifiedCount
    });
  } catch (error) {
    console.error('❌ خطأ في إعادة تعيين حالة صلاحية PSID:', error.message);
    res.status(500).json({
      success: false,
      message: error.message || 'حدث خطأ أثناء إعادة تعيين حالة صلاحية PSID'
    });
  }
});

// ✅ نقطة نهاية لجلب تصنيفات العملاء
router.get('/customer-labels', authMiddleware, async (req, res) => {
  try {
    // قراءة المعلمات
    const { psid } = req.query;
    
    console.log(`📥 طلب جلب تصنيفات العملاء...`);
    
    if (psid) {
      console.log(`🔍 جلب تصنيفات عميل محدد: ${psid}`);
    }
    
    // جلب تصنيفات العملاء (من قاعدة البيانات المحلية فقط)
    const labels = await facebookService.getCustomerLabels({ psid });
    
    if (labels.success) {
      console.log(`✅ تم جلب تصنيفات العملاء بنجاح`);
      
      // إضافة رسالة توضيحية للواجهة الأمامية
      labels.message = "تم جلب تصنيفات العملاء من قاعدة البيانات المحلية. ميزة مزامنة تصنيفات العملاء مع فيسبوك غير مدعومة.";
      
      res.status(200).json(labels);
    } else {
      console.error(`❌ فشل في جلب تصنيفات العملاء:`, labels.error);
      res.status(400).json({
        success: false,
        message: 'فشل في جلب تصنيفات العملاء',
        details: labels.error
      });
    }
  } catch (error) {
    console.error('❌ خطأ في طلب جلب تصنيفات العملاء:', error.message);
    res.status(500).json({
      success: false,
      message: error.message || 'حدث خطأ أثناء معالجة طلب تصنيفات العملاء'
    });
  }
});

// ✅ إلغاء الرد التلقائي للمنشور
router.post('/posts/:id/cancel-reply', async (req, res) => {
  try {
    const postId = req.params.id;
    const result = await facebookService.cancelPostAutoReply(postId);
    res.json(result);
  } catch (error) {
    console.error('❌ خطأ في إلغاء الرد التلقائي:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'حدث خطأ أثناء إلغاء الرد التلقائي'
    });
  }
});

// Get marketing customers (opted-in)
router.get('/marketing-customers', authMiddleware, async (req, res) => {
  try {
    // جلب الزبائن الموافقين على الرسائل التسويقية
    const marketingCustomers = await Customer.find({ 
      marketing_opt_in_status: 'OPTED_IN',
      is_valid_psid: { $ne: false } // استثناء العملاء الذين لديهم PSID غير صالح
    }).sort({ updated_time: -1 });
    
    res.json({
      success: true,
      customers: marketingCustomers
    });
  } catch (error) {
    console.error("Error fetching marketing customers:", error);
    res.status(500).json({
      success: false,
      message: "حدث خطأ أثناء جلب قائمة الزبائن الموافقين"
    });
  }
});

export default router;
