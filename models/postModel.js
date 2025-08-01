import mongoose from 'mongoose';

const PostSchema = new mongoose.Schema({
    postId: { 
        type: String, 
        required: false,
        unique: true,
        sparse: true,
        index: true
    },
    message: { 
        type: String, 
        default: '',
        trim: true
    },
    imageUrl: { type: String, required: false }, // 🔹 رابط الصورة (يمكن أن يكون فارغًا)
    isVideo: { 
        type: Boolean, 
        default: false 
    },
    commentReply: { 
        type: String, 
        default: '',
        trim: true
    },
    privateMessage: { 
        type: String, 
        default: '',
        trim: true
    },
    // معلومات الوسائط
    mediaUrls: {
        type: [String],
        default: [],
        validate: {
            validator: function(urls) {
                return urls.every(url => url && url.trim().length > 0);
            },
            message: 'روابط الوسائط يجب أن تكون صالحة'
        }
    },
    mediaType: {
        type: String,
        enum: ['image', 'video', 'multiple', 'link', 'album']
      },
    // معلومات فيسبوك
    permalink: {
        type: String,
        default: null,
        trim: true
    },
    facebookId: {
        type: String,
        sparse: true,
        trim: true
    },
    attachmentType: { type: String, required: false }, // نوع المرفق (صورة، فيديو، ألبوم...)
    attachmentUrl: { type: String, required: false }, // رابط المرفق، إن وجد
    mediaUrl: { type: String, default: null },
    title: {
        type: String,
        default: null,
        trim: true
    },
    status: {
        type: String,
        enum: ['draft', 'published', 'failed'],
        default: 'published'
    },
    publishedAt: {
        type: Date,
        default: Date.now
    },
    error: {
        message: String,
        code: String,
        timestamp: Date
    }
}, {
    timestamps: true
});

// الفهارس
PostSchema.index({ createdAt: -1 });
PostSchema.index({ status: 1 });
PostSchema.index({ mediaType: 1 });

// طرق النموذج
PostSchema.methods.setError = function(message, code) {
    this.status = 'failed';
    this.error = {
        message,
        code,
        timestamp: new Date()
    };
    return this.save();
};

PostSchema.methods.setSuccess = function() {
    this.status = 'published';
    this.error = undefined;
    return this.save();
};

PostSchema.methods.updateMediaInfo = function(mediaUrls = [], type = 'none') {
    this.mediaUrls = mediaUrls;
    this.mediaType = type;
    if (mediaUrls.length > 1) {
        this.mediaType = 'multiple';
    }
    return this.save();
};

// إنشاء النموذج
const Post = mongoose.model('Post', PostSchema);

export default Post;
