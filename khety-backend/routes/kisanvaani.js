const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const Claim = require("../models/Claim");
const Escalation = require("../models/Escalation");
const requireAuth = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");

const router = express.Router();
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// In-memory fallback store if MongoDB is disconnected during local demo
const memoryClaims = new Map();
const memoryEscalations = [];

const agentLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  keyResolver: (req) => `${req.ip}:kv-agent`,
});

const escalateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyResolver: (req) => `${req.ip}:kv-escalate`,
});

const voiceLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyResolver: (req) => `${req.ip}:kv-voice`,
});

// Illustrative UP Mandi Reference Data (clearly flagged as simulated/illustrative)
const UP_MANDI_DATA = {
  Wheat: [
    { mandi: "Lucknow Mandi", district: "Lucknow", distanceKm: 28, ratePerQuintal: 2480, transportPerQuintal: 60 },
    { mandi: "Barabanki Local", district: "Barabanki", distanceKm: 6, ratePerQuintal: 2290, transportPerQuintal: 10 },
    { mandi: "Kanpur Mandi", district: "Kanpur", distanceKm: 88, ratePerQuintal: 2510, transportPerQuintal: 140 },
    { mandi: "Varanasi Mandi", district: "Varanasi", distanceKm: 290, ratePerQuintal: 2540, transportPerQuintal: 260 },
  ],
  Tomato: [
    { mandi: "Lucknow Sabzi Mandi", district: "Lucknow", distanceKm: 28, ratePerQuintal: 1850, transportPerQuintal: 75 },
    { mandi: "Barabanki Local", district: "Barabanki", distanceKm: 6, ratePerQuintal: 1620, transportPerQuintal: 15 },
    { mandi: "Kanpur Mandi", district: "Kanpur", distanceKm: 88, ratePerQuintal: 1920, transportPerQuintal: 160 },
  ],
  Potato: [
    { mandi: "Lucknow Mandi", district: "Lucknow", distanceKm: 28, ratePerQuintal: 1480, transportPerQuintal: 55 },
    { mandi: "Barabanki Local", district: "Barabanki", distanceKm: 6, ratePerQuintal: 1340, transportPerQuintal: 10 },
    { mandi: "Gorakhpur Mandi", district: "Gorakhpur", distanceKm: 240, ratePerQuintal: 1560, transportPerQuintal: 210 },
  ],
  Paddy: [
    { mandi: "Lucknow Mandi", district: "Lucknow", distanceKm: 28, ratePerQuintal: 2320, transportPerQuintal: 60 },
    { mandi: "Barabanki Local", district: "Barabanki", distanceKm: 6, ratePerQuintal: 2180, transportPerQuintal: 10 },
    { mandi: "Varanasi Mandi", district: "Varanasi", distanceKm: 290, ratePerQuintal: 2390, transportPerQuintal: 240 },
  ],
};

const DIALECT_REPLIES = {
  bhojpuri: {
    crop_triage:
      "चिंता मत करीं! फसल के पत्ति के साफ फोटो अपलोड करीं — हमनी के AI जांच करके सही उपाय अउर दवाई बताई।",
    pmfby_claim:
      "रउआ के बोलला से खसरा अउर फसल के सगरी जानकारी भरल गइल बा। नीचे जांच करके ड्राफ्ट PDF डाउनलोड करीं।",
    general_help:
      "प्रणाम! हम किसानवाणी बोलत बानी। भोजपुरी में बोलीं — फसल के रोग, मंडी भाव या फसल बीमा में का मदद करीं?",
  },
  awadhi: {
    crop_triage:
      "चिंता न करौ! पत्ती के साफ फोटो लगावौ, अबहीं रोग के जांच करके सही उपाय बतावत अही।",
    pmfby_claim:
      "तोहरे बोले से बीमा ड्राफ्ट के जानकारी भर दी गई अहइ। एक बेर जांच करके PDF निकाल लेव।",
    general_help:
      "राम-राम! हम किसानवाणी अही। फसल रोग, मंडी भाव या बीमा के बारे मा पूछौ।",
  },
  bundeli: {
    crop_triage:
      "फिकर न करो! पत्ती को फोटो डारो, अबई जांच करके सही इलाज बताउत हैं।",
    pmfby_claim:
      "तुमाई बोली से बीमा के कागज तैयार हो गए हैं। जानकारी जांच के ड्राफ्ट PDF डाउनलोड कर लो।",
    general_help:
      "राम-राम! किसानवाणी में स्वागत है। फसल, मंडी या बीमा के बारे में बोलो।",
  },
  braj: {
    crop_triage:
      "चिंता ना करो भैया! पत्ती को साफ फोटो लगाओ, अबई रोग देख के सही उपाय बताए देत हैं।",
    pmfby_claim:
      "तुमाई आवाज से बीमा ड्राफ्ट तैयार हो गयो है। सब जानकारी जांच के PDF डाउनलोड कर लो।",
    general_help:
      "राधे-राधे! मैं किसानवाणी हौं। फसल जांच, मंडी भाव या बीमा के लाने बोलो।",
  },
  hi: {
    crop_triage:
      "चिंता न करें! फसल की पत्ती की साफ फोटो अपलोड करें — AI जांच के बाद सही सलाह मिलेगी।",
    pmfby_claim:
      "आपकी आवाज से फसल बीमा ड्राफ्ट की जानकारी भर दी गई है। कृपया जांच करके PDF डाउनलोड करें।",
    general_help:
      "नमस्ते! मैं किसानवाणी हूँ। फसल रोग जांच, मंडी भाव या फसल बीमा के लिए बोलिए।",
  },
};

function computeMandiComparison(crop, quantity = 10, homeDistrict = "") {
  const entries = UP_MANDI_DATA[crop];
  if (!entries) return null;

  const qty = Math.max(1, Number(quantity) || 10);
  const rows = entries.map((m) => {
    const netPerQuintal = m.ratePerQuintal - m.transportPerQuintal;
    return {
      ...m,
      netPerQuintal,
      totalNetRevenue: netPerQuintal * qty,
    };
  });
  rows.sort((a, b) => b.netPerQuintal - a.netPerQuintal);

  const bestRow = rows[0];
  const matchedDistrictRow = homeDistrict
    ? rows.find((r) => r.district.toLowerCase() === homeDistrict.toLowerCase()) || null
    : null;
  const baselineRow = matchedDistrictRow || rows[rows.length - 1];
  const extraProfitTotal = (bestRow.netPerQuintal - baselineRow.netPerQuintal) * qty;

  return {
    crop,
    quantityQuintal: qty,
    homeDistrict: homeDistrict || baselineRow.district,
    hasDistrictData: !homeDistrict || Boolean(matchedDistrictRow),
    bestRow,
    baselineRow,
    extraProfitTotal,
    rows,
  };
}

function buildMandiReply(dialect, slots = {}) {
  const availableCrops = Object.keys(UP_MANDI_DATA).join(", ");
  const crop = slots.cropType;
  const qty = Math.max(1, Number(slots.quantityQuintal) || 10);
  const district = slots.district || "";

  if (!crop) {
    return dialect === "bhojpuri"
      ? `मंडी भाव (simulated) जाने खातिर फसल के नाम बताईं (${availableCrops})।`
      : `मंडी भाव (simulated) देखने के लिए फसल का नाम बताएं (${availableCrops})।`;
  }

  const comparison = computeMandiComparison(crop, qty, district);
  if (!comparison) {
    return dialect === "bhojpuri"
      ? `अभी ${crop} खातिर simulated मंडी डेटा उपलब्ध नइखे। उपलब्ध फसल: ${availableCrops}।`
      : `अभी ${crop} के लिए simulated मंडी डेटा उपलब्ध नहीं है। उपलब्ध फसलें: ${availableCrops}।`;
  }

  const { bestRow, baselineRow, extraProfitTotal, hasDistrictData } = comparison;
  const totalBest = bestRow.netPerQuintal * qty;

  if (district && !hasDistrictData) {
    return dialect === "bhojpuri"
      ? `${district} खातिर ${crop} के स्थानीय simulated मंडी डेटा नइखे। सबसे बढ़िया simulated यूपी विकल्प ${bestRow.mandi} बा: ₹${bestRow.netPerQuintal}/क्विंटल नेट (${qty} क्विंटल = ₹${totalBest}, simulated rates)।`
      : `${district} के लिए ${crop} का स्थानीय simulated मंडी डेटा उपलब्ध नहीं है। सबसे बेहतर simulated यूपी विकल्प ${bestRow.mandi} है: ₹${bestRow.netPerQuintal}/क्विंटल नेट (${qty} क्विंटल = ₹${totalBest}, simulated rates)।`;
  }

  if (district && bestRow.district.toLowerCase() !== baselineRow.district.toLowerCase()) {
    return dialect === "bhojpuri"
      ? `${crop} (${qty} क्विंटल) खातिर ${bestRow.mandi} में भाड़ा घटा के ₹${bestRow.netPerQuintal}/क्विंटल नेट (कुल ₹${totalBest}, simulated) मिलत बा — ${baselineRow.mandi} (₹${baselineRow.netPerQuintal}/क्विंटल) से +₹${extraProfitTotal} जादे फायदा!`
      : `${crop} (${qty} क्विंटल) के लिए ${bestRow.mandi} में ट्रांसपोर्ट घटाकर ₹${bestRow.netPerQuintal}/क्विंटल नेट (कुल ₹${totalBest}, simulated) मिल रहा है — ${baselineRow.mandi} (₹${baselineRow.netPerQuintal}/क्विंटल) से +₹${extraProfitTotal} अधिक!`;
  }

  return dialect === "bhojpuri"
    ? `${crop} (${qty} क्विंटल) खातिर ${bestRow.mandi} में भाड़ा घटा के ₹${bestRow.netPerQuintal}/क्विंटल नेट (कुल ₹${totalBest}, simulated rates) मिलत बा।`
    : `${crop} (${qty} क्विंटल) के लिए ${bestRow.mandi} में ट्रांसपोर्ट घटाकर ₹${bestRow.netPerQuintal}/क्विंटल नेट (कुल ₹${totalBest}, simulated rates) मिल रहा है।`;
}

function extractSlotsDeterministic(transcript = "") {
  const lower = transcript.toLowerCase();
  let intent = "general_help";

  if (/(patti|leaf|peela|rog|bimari|blight|spot|fungus|keeda|dawa|scan|jaanch|पत्ती|पत्ति|पीला|रोग|बीमारी|दाग|दवा|दवाई|कीड़ा|जांच)/i.test(transcript)) {
    intent = "crop_triage";
  } else if (/(mandi|bhav|rate|daam|price|bech|sell|munafa|quintal|मंडी|भाव|दाम|रेट|बेच|मुनाफा|क्विंटल)/i.test(transcript)) {
    intent = "mandi_arbitrage";
  } else if (/(bima|pmfby|claim|khasra|nuksan|bigha|form|insurance|pdf|बीमा|खसरा|नुकसान|बीघा|फॉर्म)/i.test(transcript)) {
    intent = "pmfby_claim";
  }

  const slots = {};
  const khasraMatch = transcript.match(/(?:khasra|खसरा)\s*(?:no\.?|number|नंबर)?\s*(\d+[a-zA-Z0-9/-]*)/i);
  if (khasraMatch) slots.khasraNumber = khasraMatch[1];

  const bighaMatch = transcript.match(/(\d+(?:\.\d+)?)\s*(?:bigha|hectare|acre|बीघा|हेक्टेयर|एकड़)/i);
  if (bighaMatch) slots.areaLabel = bighaMatch[0];

  const qtlMatch = transcript.match(/(\d+(?:\.\d+)?)\s*(?:quintal|qtl|q|क्विंटल)\b/i);
  if (qtlMatch) slots.quantityQuintal = Number(qtlMatch[1]);

  if (/barabanki|बाराबंकी/i.test(transcript)) slots.district = "Barabanki";
  else if (/lucknow|लखनऊ/i.test(transcript)) slots.district = "Lucknow";
  else if (/varanasi|वाराणसी|बनारस/i.test(transcript)) slots.district = "Varanasi";
  else if (/kanpur|कानपुर/i.test(transcript)) slots.district = "Kanpur";
  else if (/gorakhpur|गोरखपुर/i.test(transcript)) slots.district = "Gorakhpur";
  else if (/agra|आगरा/i.test(transcript)) slots.district = "Agra";
  else if (/meerut|मेरठ/i.test(transcript)) slots.district = "Meerut";

  if (/tamatar|tomato|टमाटर/i.test(transcript)) slots.cropType = "Tomato";
  else if (/aalu|aloo|potato|आलू/i.test(transcript)) slots.cropType = "Potato";
  else if (/mirch|pepper|मिर्च/i.test(transcript)) slots.cropType = "Pepper";
  else if (/gehu|gehun|wheat|गेहूं|गेहूँ/i.test(transcript)) slots.cropType = "Wheat";
  else if (/dhaan|paddy|chawal|धान|चावल/i.test(transcript)) slots.cropType = "Paddy";

  void lower;
  return { intent, slots };
}

/**
 * POST /api/kisanvaani/agent
 * Multi-turn dialect-aware voice agent orchestration (Gemini optional + deterministic Indic NLP fallback).
 */
router.post("/agent", agentLimiter, async (req, res) => {
  try {
    const { transcript = "", dialect = "bhojpuri", currentSlots = {}, history = [] } = req.body || {};
    const safeDialect = DIALECT_REPLIES[dialect] ? dialect : "bhojpuri";
    const { intent, slots: newSlots } = extractSlotsDeterministic(transcript);
    const mergedSlots = { ...currentSlots, ...newSlots };

    let reply =
      intent === "mandi_arbitrage"
        ? buildMandiReply(safeDialect, mergedSlots)
        : DIALECT_REPLIES[safeDialect][intent];
    let orchestrator = "deterministic-indic-nlp";

    const mandiContext =
      intent === "mandi_arbitrage"
        ? `Simulated mandi calculation: ${buildMandiReply(safeDialect, mergedSlots)}`
        : "";

    // Optional live Gemini orchestration when GEMINI_API_KEY is configured
    if (process.env.GEMINI_API_KEY && transcript.trim().length > 2) {
      try {
        const geminiModel = process.env.GEMINI_MODEL || "gemini-flash-latest";
        const recentHistory = Array.isArray(history)
          ? history.slice(-4).map((h) => `${h.role}: ${h.text}`).join("\n")
          : "";
        const prompt = `You are KisanVaani, a helpful, empathetic agricultural voice assistant for Uttar Pradesh farmers.
Dialect: ${safeDialect}.
Recent conversation:
${recentHistory}
Farmer just said: "${transcript}".
Detected intent: ${intent}. Accumulated slots: ${JSON.stringify(mergedSlots)}.
${mandiContext ? `${mandiContext}\nAlways label mandi rates as simulated and never invent numbers outside the provided calculation.` : ""}
Reply in 1-2 short, natural sentences in authentic ${safeDialect} using Devanagari script (not Romanized Hinglish), never claiming unverified govt submission.`;

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${process.env.GEMINI_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          }
        );
        if (resp.ok) {
          const data = await resp.json();
          const aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (aiText) {
            reply = aiText;
            orchestrator = geminiModel;
          }
        }
      } catch (_geminiErr) {
        // Gracefully fall back to deterministic dialect reply
      }
    }

    const recommendedTab =
      intent === "crop_triage"
        ? "triage"
        : intent === "mandi_arbitrage"
        ? "mandi"
        : intent === "pmfby_claim"
        ? "bima"
        : "boliye";

    res.json({
      ok: true,
      dialect: safeDialect,
      intent,
      slots: mergedSlots,
      recommendedTab,
      reply,
      orchestrator,
      note: "Indic ASR/TTS & Gemini orchestration prototype layer",
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/kisanvaani/escalate
 * Logs a human agricultural expert escalation for low-confidence or severe crop cases.
 */
router.post("/escalate", escalateLimiter, async (req, res) => {
  try {
    const { disease = "Uncertain Leaf Condition", confidence = null, district = "Barabanki", notes = "" } = req.body || {};
    const ticketId = `KV-EXP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const payload = {
      ticketId,
      disease: String(disease || "Uncertain Leaf Condition").trim(),
      confidence: confidence !== null && confidence !== undefined ? Number(confidence) : null,
      district: String(district || "Barabanki").trim(),
      notes: String(notes || "").trim(),
      status: "Queued for Agricultural Expert Review",
    };

    if (mongoose.connection.readyState === 1) {
      const doc = await Escalation.create(payload);
      return res.status(201).json({ ok: true, escalation: doc, persistence: "mongodb" });
    }

    const fallback = { ...payload, createdAt: new Date().toISOString() };
    memoryEscalations.push(fallback);
    return res.status(201).json({ ok: true, escalation: fallback, persistence: "memory" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * GET /api/kisanvaani/mandi
 * Transport-adjusted UP mandi arbitrage comparison (illustrative simulated reference rates).
 */
router.get("/mandi", (req, res) => {
  const requestedCrop = req.query.crop ? String(req.query.crop).trim() : "Wheat";
  const quantity = Math.max(1, Number(req.query.quantity) || 10);
  const homeDistrict = (req.query.district || "Barabanki").trim();

  const comparison = computeMandiComparison(requestedCrop, quantity, homeDistrict);
  if (!comparison) {
    return res.json({
      ok: true,
      crop: requestedCrop,
      quantityQuintal: quantity,
      homeDistrict,
      isSimulated: true,
      disclaimer: "Illustrative simulated UP mandi rates for transport-adjusted arbitrage demonstration.",
      message: `No simulated mandi data available for "${requestedCrop}". Available crops: ${Object.keys(UP_MANDI_DATA).join(", ")}.`,
      comparisons: [],
    });
  }

  res.json({
    ok: true,
    crop: comparison.crop,
    quantityQuintal: comparison.quantityQuintal,
    homeDistrict: comparison.homeDistrict,
    hasDistrictData: comparison.hasDistrictData,
    isSimulated: true,
    disclaimer: "Illustrative simulated UP mandi rates for transport-adjusted arbitrage demonstration.",
    bestMandi: comparison.bestRow.mandi,
    extraProfitTotal: comparison.extraProfitTotal,
    comparisons: comparison.rows,
  });
});

/**
 * POST /api/kisanvaani/claims
 * Saves a farmer-verified PMFBY draft claim and issues an internal KV-UP tracking ID.
 */
router.post("/claims", requireAuth, async (req, res) => {
  try {
    const {
      farmerName,
      district,
      khasraNumber,
      areaLabel = "2 Bigha",
      cropType,
      lossPercentage = 40,
      mlDiagnosis = "",
      mlConfidence = null,
      dialect = "bhojpuri",
      farmerVerified = false,
    } = req.body || {};

    if (!farmerVerified) {
      return res.status(400).json({
        ok: false,
        error: "Farmer verification confirmation is required before preparing the draft claim.",
      });
    }
    if (!farmerName || !district || !khasraNumber || !cropType) {
      return res.status(400).json({
        ok: false,
        error: "farmerName, district, khasraNumber, and cropType are required.",
      });
    }

    const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
    const trackingId = `KV-UP-2026-${suffix}`;
    const payload = {
      userId: req.auth.sub,
      trackingId,
      farmerName: String(farmerName).trim(),
      district: String(district).trim(),
      state: "Uttar Pradesh",
      khasraNumber: String(khasraNumber).trim(),
      areaLabel: String(areaLabel).trim(),
      cropType: String(cropType).trim(),
      lossPercentage: Number(lossPercentage) || 40,
      mlDiagnosis: String(mlDiagnosis || ""),
      mlConfidence: mlConfidence !== null && mlConfidence !== undefined ? Number(mlConfidence) : null,
      dialect,
      farmerVerified: true,
      status: "Draft Prepared (Internal KV-UP Tracking Only)",
    };

    if (mongoose.connection.readyState === 1) {
      const doc = await Claim.create(payload);
      return res.status(201).json({ ok: true, claim: doc, persistence: "mongodb" });
    }

    memoryClaims.set(trackingId, { ...payload, createdAt: new Date().toISOString() });
    return res.status(201).json({ ok: true, claim: memoryClaims.get(trackingId), persistence: "memory" });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * GET /api/kisanvaani/claims/:trackingId
 */
router.get("/claims/:trackingId", requireAuth, async (req, res) => {
  try {
    const { trackingId } = req.params;
    let claim = null;

    if (mongoose.connection.readyState === 1) {
      claim = await Claim.findOne({ trackingId }).lean();
    } else if (memoryClaims.has(trackingId)) {
      claim = memoryClaims.get(trackingId);
    }

    if (!claim) {
      return res.status(404).json({ ok: false, error: "Draft claim tracking ID not found." });
    }

    if (String(claim.userId) !== String(req.auth.sub)) {
      return res.status(403).json({ ok: false, error: "Forbidden: you do not have access to this claim." });
    }

    return res.json({ ok: true, claim });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/kisanvaani/tts
 * Converts Devanagari/Indic text to natural Indian speech via Sarvam Bulbul TTS.
 */
router.post("/tts", voiceLimiter, async (req, res) => {
  try {
    if (!process.env.SARVAM_API_KEY) {
      return res.status(503).json({ ok: false, error: "SARVAM_API_KEY is not configured." });
    }
    const text = String(req.body?.text || "").trim();
    if (!text) {
      return res.status(400).json({ ok: false, error: "text is required." });
    }
    const languageCode = String(req.body?.languageCode || "hi-IN");

    const resp = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: {
        "api-subscription-key": process.env.SARVAM_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: text.slice(0, 1500),
        language_code: languageCode,
        model: process.env.SARVAM_TTS_MODEL || "bulbul:v3",
        speaker: process.env.SARVAM_TTS_SPEAKER || "priya",
      }),
    });

    const data = await resp.json();
    if (!resp.ok || !Array.isArray(data?.audios) || !data.audios[0]) {
      return res.status(resp.status || 502).json({
        ok: false,
        error: data?.error?.message || data?.message || "Sarvam TTS failed.",
      });
    }

    return res.json({
      ok: true,
      audioBase64: data.audios[0],
      mimeType: "audio/wav",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/kisanvaani/asr
 * Transcribes uploaded farmer audio via Sarvam Speech-to-Text.
 */
router.post("/asr", voiceLimiter, audioUpload.single("file"), async (req, res) => {
  try {
    if (!process.env.SARVAM_API_KEY) {
      return res.status(503).json({ ok: false, error: "SARVAM_API_KEY is not configured." });
    }
    if (!req.file?.buffer) {
      return res.status(400).json({ ok: false, error: "Audio file is required." });
    }

    const rawMime = req.file.mimetype || "";
    const inferredMime =
      !rawMime || rawMime === "application/octet-stream"
        ? (req.file.originalname || "").endsWith(".wav")
          ? "audio/wav"
          : "audio/webm"
        : rawMime.split(";")[0];

    const formData = new FormData();
    const blob = new Blob([req.file.buffer], { type: inferredMime });
    formData.append("file", blob, req.file.originalname || "voice.webm");
    formData.append("model", process.env.SARVAM_ASR_MODEL || "saaras:v4");
    formData.append("language_code", String(req.body?.languageCode || "hi-IN"));
    formData.append("mode", "transcribe");

    const resp = await fetch("https://api.sarvam.ai/speech-to-text", {
      method: "POST",
      headers: {
        "api-subscription-key": process.env.SARVAM_API_KEY,
      },
      body: formData,
    });

    const data = await resp.json();
    if (!resp.ok) {
      return res.status(resp.status || 502).json({
        ok: false,
        error: data?.error?.message || data?.message || "Sarvam ASR failed.",
      });
    }

    return res.json({
      ok: true,
      transcript: data.transcript || "",
      languageCode: data.language_code || "hi-IN",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
