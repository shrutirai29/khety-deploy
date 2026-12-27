const express = require("express");
const mongoose = require("mongoose");
const Claim = require("../models/Claim");

const router = express.Router();

// In-memory fallback store if MongoDB is disconnected during local demo
const memoryClaims = new Map();
const memoryEscalations = [];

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
      "Chinta mat kari! Fasal ke patti ke photo upload kari — hamar AI jaanch karke sahi upay aur dawa batayi.",
    mandi_arbitrage:
      "Lucknow Mandi mein transport kharcha ghata ke ₹2,420/q net milat ba — Barabanki Local se ₹140/q zyada faayda!",
    pmfby_claim:
      "Aapke awaaz se Khasra aur fasal details bhar dihal gail ba. Neeche check karke PMFBY draft PDF download kari.",
    general_help:
      "Namaste! Hum KisanVaani bolat bani. Bhojpuri mein boliye — fasal rog, mandi bhav ya fasal bima mein madad kari?",
  },
  awadhi: {
    crop_triage:
      "Chinta na karau! Patti ke photo lagawau, abhi rog ke jaanch karke sahi upay batawat hai.",
    mandi_arbitrage:
      "Lucknow Mandi ma bhada ghataye ke ₹2,420/q milat hai — local mandi se zyada munafa ba.",
    pmfby_claim:
      "Aapke bole se bima form ke jaankari bhar di gayi hai. Ek baar milaan karke draft PDF nikaal lehu.",
    general_help:
      "Ram-Ram! Hum KisanVaani hai. Fasal rog, mandi daam ya bima ke baare ma poochhau.",
  },
  bundeli: {
    crop_triage:
      "Fikar na karo! Patti ko photo daalo, abhi jaanch karke sahi ilaj bataut hain.",
    mandi_arbitrage:
      "Lucknow Mandi mein bhada kaat ke ₹2,420/q bach raho hai — sabse zyada munafa yahin hai.",
    pmfby_claim:
      "Aapki boli se bima kaagaz taiyaar ho gaye hain. Jaankari jaanch ke PDF download kar lo.",
    general_help:
      "Ram-Ram! KisanVaani mein swagat hai. Fasal, mandi ya bima ke baare mein boliye.",
  },
  braj: {
    crop_triage:
      "Chinta na karo! Patti ki photo lagao, abhi rog pakad ke sahi upay bataye dete hain.",
    mandi_arbitrage:
      "Lucknow Mandi mein kiraya ghata ke ₹2,420/q net mil rahe hain — sabse badhiya munafa!",
    pmfby_claim:
      "Aapki aawaz se bima draft taiyaar ho gaya hai. Sab jaankari check karke PDF download karo.",
    general_help:
      "Radhe-Radhe! Main KisanVaani hoon. Fasal jaanch, mandi bhav ya bima ke liye boliye.",
  },
  hi: {
    crop_triage:
      "Chinta na karein! Fasal ki patti ki photo upload karein — AI jaanch ke baad sahi salah milegi.",
    mandi_arbitrage:
      "Lucknow Mandi mein transport kharch ghatane ke baad ₹2,420/q net mil raha hai — sabse adhik munafa.",
    pmfby_claim:
      "Aapki aawaz se PMFBY draft ki jaankari bhar di gayi hai. Kripya verify karke PDF download karein.",
    general_help:
      "Namaste! Main KisanVaani hoon. Fasal rog jaanch, mandi bhav ya fasal bima ke liye boliye.",
  },
};

function extractSlotsDeterministic(transcript = "") {
  const lower = transcript.toLowerCase();
  let intent = "general_help";

  if (/(patti|leaf|peela|rog|bimari|blight|spot|fungus|keeda|dawa|scan|jaanch)/i.test(lower)) {
    intent = "crop_triage";
  } else if (/(mandi|bhav|rate|daam|price|bech|sell|munafa|quintal)/i.test(lower)) {
    intent = "mandi_arbitrage";
  } else if (/(bima|pmfby|claim|khasra|nuksan|bigha|form|insurance|pdf)/i.test(lower)) {
    intent = "pmfby_claim";
  }

  const slots = {};
  const khasraMatch = transcript.match(/khasra\s*(?:no\.?|number)?\s*(\d+[a-zA-Z0-9/-]*)/i);
  if (khasraMatch) slots.khasraNumber = khasraMatch[1];

  const bighaMatch = transcript.match(/(\d+(?:\.\d+)?)\s*(?:bigha|hectare|acre)/i);
  if (bighaMatch) slots.areaLabel = bighaMatch[0];

  const qtlMatch = transcript.match(/(\d+(?:\.\d+)?)\s*(?:quintal|qtl|q)/i);
  if (qtlMatch) slots.quantityQuintal = Number(qtlMatch[1]);

  if (/barabanki/i.test(lower)) slots.district = "Barabanki";
  else if (/lucknow/i.test(lower)) slots.district = "Lucknow";
  else if (/varanasi/i.test(lower)) slots.district = "Varanasi";
  else if (/kanpur/i.test(lower)) slots.district = "Kanpur";
  else if (/gorakhpur/i.test(lower)) slots.district = "Gorakhpur";

  if (/tamatar|tomato/i.test(lower)) slots.cropType = "Tomato";
  else if (/aalu|aloo|potato/i.test(lower)) slots.cropType = "Potato";
  else if (/mirch|pepper/i.test(lower)) slots.cropType = "Pepper";
  else if (/gehu|gehun|wheat/i.test(lower)) slots.cropType = "Wheat";
  else if (/dhaan|paddy|chawal/i.test(lower)) slots.cropType = "Paddy";

  return { intent, slots };
}

/**
 * POST /api/kisanvaani/agent
 * Multi-turn dialect-aware voice agent orchestration (Gemini optional + deterministic Indic NLP fallback).
 */
router.post("/agent", async (req, res) => {
  try {
    const { transcript = "", dialect = "bhojpuri", currentSlots = {}, history = [] } = req.body || {};
    const safeDialect = DIALECT_REPLIES[dialect] ? dialect : "bhojpuri";
    const { intent, slots: newSlots } = extractSlotsDeterministic(transcript);
    const mergedSlots = { ...currentSlots, ...newSlots };

    let reply = DIALECT_REPLIES[safeDialect][intent];
    let orchestrator = "deterministic-indic-nlp";

    // Optional live Gemini orchestration when GEMINI_API_KEY is configured
    if (process.env.GEMINI_API_KEY && transcript.trim().length > 2) {
      try {
        const recentHistory = Array.isArray(history)
          ? history.slice(-4).map((h) => `${h.role}: ${h.text}`).join("\n")
          : "";
        const prompt = `You are KisanVaani, a helpful, empathetic agricultural voice assistant for Uttar Pradesh farmers.
Dialect: ${safeDialect}.
Recent conversation:
${recentHistory}
Farmer just said: "${transcript}".
Detected intent: ${intent}. Accumulated slots: ${JSON.stringify(mergedSlots)}.
Reply in 1-2 short, natural sentences in ${safeDialect} (Latin script so it is easy to read and speak), never claiming unverified govt submission.`;

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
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
            orchestrator = "gemini-2.5-flash";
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
router.post("/escalate", (req, res) => {
  const { disease = "Uncertain Leaf Condition", confidence = null, district = "Barabanki", notes = "" } = req.body || {};
  const ticketId = `KV-EXP-${Math.floor(1000 + Math.random() * 9000)}`;
  const record = {
    ticketId,
    disease,
    confidence,
    district,
    notes,
    status: "Queued for Agricultural Expert Review",
    createdAt: new Date().toISOString(),
  };
  memoryEscalations.push(record);
  res.status(201).json({ ok: true, escalation: record });
});

/**
 * GET /api/kisanvaani/mandi
 * Transport-adjusted UP mandi arbitrage comparison (illustrative simulated reference rates).
 */
router.get("/mandi", (req, res) => {
  const crop = UP_MANDI_DATA[req.query.crop] ? req.query.crop : "Wheat";
  const quantity = Math.max(1, Number(req.query.quantity) || 10);
  const homeDistrict = (req.query.district || "Barabanki").trim();

  const rows = UP_MANDI_DATA[crop].map((m) => {
    const netPerQuintal = m.ratePerQuintal - m.transportPerQuintal;
    return {
      ...m,
      netPerQuintal,
      totalNetRevenue: netPerQuintal * quantity,
    };
  });

  rows.sort((a, b) => b.netPerQuintal - a.netPerQuintal);
  const localRow =
    rows.find((r) => r.district.toLowerCase() === homeDistrict.toLowerCase()) || rows[rows.length - 1];
  const bestRow = rows[0];
  const extraProfitTotal = (bestRow.netPerQuintal - localRow.netPerQuintal) * quantity;

  res.json({
    ok: true,
    crop,
    quantityQuintal: quantity,
    homeDistrict,
    isSimulated: true,
    disclaimer: "Illustrative simulated UP mandi rates for transport-adjusted arbitrage demonstration.",
    bestMandi: bestRow.mandi,
    extraProfitTotal,
    comparisons: rows,
  });
});

/**
 * POST /api/kisanvaani/claims
 * Saves a farmer-verified PMFBY draft claim and issues an internal KV-UP tracking ID.
 */
router.post("/claims", async (req, res) => {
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

    const suffix = String(Math.floor(100 + Math.random() * 900));
    const trackingId = `KV-UP-2026-${suffix}`;
    const payload = {
      trackingId,
      farmerName: String(farmerName).trim(),
      district: String(district).trim(),
      state: "Uttar Pradesh",
      khasraNumber: String(khasraNumber).trim(),
      areaLabel: String(areaLabel).trim(),
      cropType: String(cropType).trim(),
      lossPercentage: Number(lossPercentage) || 40,
      mlDiagnosis: String(mlDiagnosis || ""),
      mlConfidence: mlConfidence !== null ? Number(mlConfidence) : null,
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
router.get("/claims/:trackingId", async (req, res) => {
  try {
    const { trackingId } = req.params;
    if (mongoose.connection.readyState === 1) {
      const doc = await Claim.findOne({ trackingId }).lean();
      if (doc) return res.json({ ok: true, claim: doc });
    }
    if (memoryClaims.has(trackingId)) {
      return res.json({ ok: true, claim: memoryClaims.get(trackingId) });
    }
    return res.status(404).json({ ok: false, error: "Draft claim tracking ID not found." });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
