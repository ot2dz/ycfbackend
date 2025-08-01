import mongoose from 'mongoose';

const TemplateSchema = new mongoose.Schema({
    title: { type: String, required: true, unique: true }, // ✅ عنوان القالب لتنظيمه بسهولة
    commentReply: { type: String, required: true }, // ✅ الرد التلقائي على التعليقات
    privateMessage: { type: String, required: true } // ✅ الرسالة الخاصة (Inbox)
});

export default mongoose.model('Template', TemplateSchema);
