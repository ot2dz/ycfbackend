import mongoose from 'mongoose';

const marketingTemplateSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  description: {
    type: String,
    trim: true,
    maxlength: 500
  },
  image_url: {
    type: String,
    trim: true
  },
  is_default: {
    type: Boolean,
    default: false
  },
  created_at: {
    type: Date,
    default: Date.now
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } });

// Ensure only one template can be the default
marketingTemplateSchema.pre('save', async function(next) {
  if (this.is_default) {
    await this.constructor.updateMany(
      { _id: { $ne: this._id }, is_default: true },
      { is_default: false }
    );
  }
  next();
});

const MarketingTemplate = mongoose.model('MarketingTemplate', marketingTemplateSchema);

export default MarketingTemplate; 