const mongoose = require("mongoose");

const claimSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    trackingId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    farmerName: {
      type: String,
      required: true,
      trim: true,
    },
    district: {
      type: String,
      required: true,
      trim: true,
    },
    state: {
      type: String,
      default: "Uttar Pradesh",
    },
    khasraNumber: {
      type: String,
      required: true,
      trim: true,
    },
    areaLabel: {
      type: String,
      default: "2 Bigha",
    },
    cropType: {
      type: String,
      required: true,
      trim: true,
    },
    lossPercentage: {
      type: Number,
      min: 0,
      max: 100,
      default: 40,
    },
    mlDiagnosis: {
      type: String,
      default: "",
    },
    mlConfidence: {
      type: Number,
      default: null,
    },
    dialect: {
      type: String,
      enum: ["bhojpuri", "awadhi", "bundeli", "braj", "hi"],
      default: "bhojpuri",
    },
    farmerVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    status: {
      type: String,
      default: "Draft Prepared (Internal KV-UP Tracking Only)",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Claim", claimSchema);
