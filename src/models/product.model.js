const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    totalStock: {
      type: Number,
      required: true,
      min: 0,
    },
    // Permanently sold units (incremented on successful checkout)
    soldStock: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

// Virtual: how many are currently available (ignoring Redis reservations)
// True availability is computed at the service layer using Redis data
productSchema.virtual('baseAvailable').get(function () {
  return this.totalStock - this.soldStock;
});

module.exports = mongoose.model('Product', productSchema);
