import mongoose from 'mongoose'; 

const CommentSchema = new mongoose.Schema({
    commentId: { type: String, required: true, unique: true }, // معرف التعليق
    postId: { type: String, required: true }, // معرف المنشور المرتبط
    senderId: { type: String, required: true }, // معرف المستخدم الذي كتب التعليق
    createdAt: { type: Date, default: Date.now } // تاريخ الرد
});

export default mongoose.model('Comment', CommentSchema);
