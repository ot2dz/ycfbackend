import Keyword from '../models/keywordModel.js';
import facebookService from './facebookService.js';
import queueService from './queueService.js';

class KeywordService {
    // التحقق من وجود كلمات مفتاحية في النص
    async findMatchingKeywords(text) {
        try {
            // الحصول على جميع الكلمات المفتاحية النشطة
            const keywords = await Keyword.find({ isActive: true });
            const matches = [];

            for (const keyword of keywords) {
                const isMatch = this.checkKeywordMatch(text, keyword);
                if (isMatch) {
                    matches.push(keyword);
                }
            }

            return matches;
        } catch (error) {
            console.error('❌ خطأ في البحث عن الكلمات المفتاحية:', error);
            return [];
        }
    }

    // التحقق من تطابق النص مع الكلمة المفتاحية
    checkKeywordMatch(text, keyword) {
        const normalizedText = text.toLowerCase().trim();
        const normalizedKeyword = keyword.keyword.toLowerCase().trim();

        if (keyword.matchType === 'exact') {
            return normalizedText === normalizedKeyword;
        } else { // contains
            return normalizedText.includes(normalizedKeyword);
        }
    }

    // إرسال الرد المناسب للمستخدم باستخدام نظام الطابور
    async sendKeywordResponse(psid, keyword) {
        try {
            const { response } = keyword;
            console.log(`🎯 إضافة استجابة للكلمة المفتاحية "${keyword.keyword}" للمستخدم ${psid} إلى قائمة الانتظار`);
            
            // تحويل الرد إلى تنسيق مناسب لنظام الطابور
            const responses = [];
            
            // إذا كان هناك نص فقط
            if (response.mediaType === 'none') {
                responses.push({
                    mediaType: 'none',
                    text: response.text
                });
            }
            // إذا كانت صور متعددة
            else if (response.mediaType === 'multiple_images' && response.mediaUrls && response.mediaUrls.length > 0) {
                // إضافة النص أولاً إذا وجد
                if (response.text) {
                    responses.push({
                        mediaType: 'none',
                        text: response.text
                    });
                }
                
                // إضافة كل صورة كرد منفصل
                for (const mediaUrl of response.mediaUrls) {
                    responses.push({
                        mediaType: 'image',
                        mediaUrl
                    });
                }
            }
            // الوسائط الأخرى (صورة واحدة، فيديو، صوت)
            else {
                // إضافة النص أولاً إذا وجد
                if (response.text) {
                    responses.push({
                        mediaType: 'none',
                        text: response.text
                    });
                }
                
                // إضافة الوسائط
                responses.push({
                    mediaType: response.mediaType,
                    mediaUrl: response.mediaUrl
                });
            }
            
            // إضافة المهمة إلى قائمة انتظار الرسائل
            const job = await queueService.addMessageToQueue(psid, keyword.keyword, responses);
            
            console.log(`✅ تمت إضافة الاستجابة بنجاح إلى قائمة الانتظار مع معرف المهمة: ${job.id}`);
            return true;
        } catch (error) {
            console.error('❌ خطأ في إضافة رد الكلمة المفتاحية إلى قائمة الانتظار:', error);
            return false;
        }
    }

    // الحصول على حالة قائمة انتظار الرسائل
    async getQueueStatus() {
        return await queueService.getQueueStatus();
    }

    // مسح المهام الفاشلة في قائمة الانتظار
    async clearFailedJobs() {
        return await queueService.clearFailedJobs();
    }
}

export default new KeywordService(); 