import axios from 'axios'; // ✅ تعديل طريقة الاستيراد
import * as dotenv from 'dotenv'; // ✅ تعديل طريقة الاستيراد
dotenv.config();


const PAGE_ACCESS_TOKEN = process.env.FB_PAGE_ACCESS_TOKEN;
const PAGE_ID = process.env.PAGE_ID;

const sendPrivateReply = async (commentId, message) => {
    try {
        const url = `https://graph.facebook.com/v22.0/${PAGE_ID}/messages`;

        const payload = {
            recipient: { comment_id: commentId }, // ✅ إرسال رسالة خاصة إلى صاحب التعليق
            message: { text: message },
            messaging_type: "RESPONSE"
        };

        const response = await axios.post(url, payload, {
            params: { access_token: PAGE_ACCESS_TOKEN }
        });

        console.log(`📩 تم إرسال رسالة خاصة إلى صاحب التعليق: ${commentId}`);
        console.log("Response:", response.data);
    } catch (error) {
        console.error(`❌ خطأ في إرسال الرسالة الخاصة:`, error.response?.data || error.message);
    }
};

export default sendPrivateReply;
