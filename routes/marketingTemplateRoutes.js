import express from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import * as marketingTemplateController from '../controllers/marketingTemplateController.js';

const router = express.Router();

// Routes for marketing templates
router.get('/', authMiddleware, marketingTemplateController.getAllTemplates);
router.get('/default', authMiddleware, marketingTemplateController.getDefaultTemplate);
router.get('/:id', authMiddleware, marketingTemplateController.getTemplateById);
router.post('/', authMiddleware, marketingTemplateController.createTemplate);
router.put('/:id', authMiddleware, marketingTemplateController.updateTemplate);
router.delete('/:id', authMiddleware, marketingTemplateController.deleteTemplate);
router.post('/:id/set-default', authMiddleware, marketingTemplateController.setDefaultTemplate);

export default router; 