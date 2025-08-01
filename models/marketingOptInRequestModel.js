import mongoose from 'mongoose';

const MarketingOptInRequestSchema = new mongoose.Schema({
  psid: {
    type: String,
    required: true,
    index: true
  },
  title: {
    type: String,
    required: true
  },
  scheduledTime: {
    type: Date,
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'sent', 'accepted', 'rejected', 'failed'],
    default: 'pending'
  },
  responseTime: {
    type: Date,
    required: false
  },
  messageId: {
    type: String,
    required: false
  },
  errorMessage: {
    type: String,
    required: false
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Add indexes for performance
MarketingOptInRequestSchema.index({ status: 1 });
MarketingOptInRequestSchema.index({ scheduledTime: 1 });

// Update timestamp on save
MarketingOptInRequestSchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

const MarketingOptInRequest = mongoose.model('MarketingOptInRequest', MarketingOptInRequestSchema);

export default MarketingOptInRequest; 