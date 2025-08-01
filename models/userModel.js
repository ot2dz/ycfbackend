import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import connectDB from './config/db.js';
import facebookRoutes from './routes/facebookRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import authRoutes from './routes/authRoutes.js'; // ✅ إضافة مصادقة
import authMiddleware from './middleware/authMiddleware.js'; // ✅ حماية المسارات

import dotenv from 'dotenv';
dotenv.config();

const app = express();
connectDB();

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// ✅ إضافة تسجيل الدخول
app.use('/auth', authRoutes);

// ✅ حماية المسارات التي تحتاج إلى تسجيل الدخول
app.use('/facebook', authMiddleware, facebookRoutes);
app.use('/webhook', authMiddleware, webhookRoutes);

app.get('/', (req, res) => {
    res.send('✅ Facebook Comment Bot API is running...');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ Server running on port ${PORT}`));
