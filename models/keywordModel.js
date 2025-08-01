import mongoose from 'mongoose';

const keywordSchema = new mongoose.Schema({
    keyword: {
        type: String,
        required: true,
        trim: true
    },
    matchType: {
        type: String,
        enum: ['exact', 'contains'],
        default: 'contains'
    },
    isActive: {
        type: Boolean,
        default: true
    },
    response: {
        text: {
            type: String,
            required: true
        },
        mediaType: {
            type: String,
            enum: ['none', 'image', 'video', 'audio', 'multiple_images'],
            default: 'none'
        },
        mediaUrl: {
            type: String,
            default: null
        },
        mediaUrls: {
            type: [String],
            default: []
        }
    },
    langCode: {
        type: String,
        enum: ['ar'],
        default: 'ar'
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    lastModified: {
        type: Date,
        default: Date.now
    }
});

// إضافة فهرس نصي للبحث السريع
keywordSchema.index({ keyword: 'text' });

// تحديث lastModified قبل الحفظ
keywordSchema.pre('save', function(next) {
    this.lastModified = new Date();
    next();
});

const Keyword = mongoose.model('Keyword', keywordSchema);

export default Keyword; 