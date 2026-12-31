const mongoose = require("mongoose");

const escalationSchema = new mongoose.Schema(
  {
    ticketId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    disease: {
      type: String,
      default: "Uncertain Leaf Condition",
      trim: true,
    },
    confidence: {
      type: Number,
      default: null,
    },
    district: {
      type: String,
      default: "Barabanki",
      trim: true,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    status: {
      type: String,
      default: "Queued for Agricultural Expert Review",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Escalation", escalationSchema);
