import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { jsPDF } from "jspdf";
import { ML_API_BASE_URL, apiFetch } from "../lib/api";
import Reveal from "../components/Reveal";
import MagneticButton from "../components/anim/MagneticButton";
import ScanOverlay from "../components/anim/ScanOverlay";
import ConfidenceRing from "../components/anim/ConfidenceRing";

const DIALECTS = [
  { id: "bhojpuri", label: "Bhojpuri (भोजपुरी)", greeting: "प्रणाम! कही, का मदद करीं?", hindiGreeting: "भोजपुरी में बोलीं" },
  { id: "awadhi", label: "Awadhi (अवधी)", greeting: "राम-राम! कहौ, का सहायता करी?", hindiGreeting: "अवधी में बोलौ" },
  { id: "bundeli", label: "Bundeli (बुन्देली)", greeting: "राम-राम! बोलो, का मदद चाही?", hindiGreeting: "बुन्देली में बोलो" },
  { id: "braj", label: "Braj (ब्रज)", greeting: "राधे-राधे! बोलो, का सेवा करें?", hindiGreeting: "ब्रज में बोलो" },
  { id: "hi", label: "Hindi (हिन्दी)", greeting: "नमस्ते! कहिए, क्या मदद करें?", hindiGreeting: "हिन्दी में बोलिए" }
];

const SAMPLE_PROMPTS = [
  { label: "पत्ती रोग (भोजपुरी)", text: "हमार टमाटर के पत्ती पर दाग अउर पीलापन बा, का रोग बा?" },
  { label: "मंडी भाव (बाराबंकी)", text: "बाराबंकी से लखनऊ मंडी में 10 क्विंटल गेहूं के भाव बताईं" },
  { label: "बीमा ड्राफ्ट (आवाज)", text: "बाराबंकी खसरा 412, 2 बीघा गेहूं नुकसान बा, बीमा ड्राफ्ट तैयार करीं" }
];

const VALID_TABS = ["boliye", "triage", "mandi", "bima"];
const UP_DISTRICTS = ["Barabanki", "Lucknow", "Varanasi", "Kanpur", "Gorakhpur"];
const MANDI_CROPS = ["Wheat", "Tomato", "Potato", "Paddy"];

const SLOT_LABELS = {
  cropType: "Crop",
  district: "District",
  quantityQuintal: "Quantity",
  khasraNumber: "Khasra",
  areaLabel: "Area"
};

function extractCropFromPrediction(prediction = "") {
  const lower = prediction.toLowerCase();
  if (lower.includes("tomato")) return "Tomato";
  if (lower.includes("potato")) return "Potato";
  if (lower.includes("pepper")) return "Pepper";
  return "";
}

export default function KisanVaani() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const shouldReduceMotion = useReducedMotion();
  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);

  const tabFromUrl = searchParams.get("tab");
  const activeTab = VALID_TABS.includes(tabFromUrl) ? tabFromUrl : "boliye";

  const setActiveTab = (nextTab) => {
    const safeTab = VALID_TABS.includes(nextTab) ? nextTab : "boliye";
    setSearchParams({ tab: safeTab }, { replace: true });
  };

  const [dialect, setDialect] = useState("bhojpuri");
  const [farmerMode, setFarmerMode] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("kv_farmer_mode") === "true"
  );
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [transcript, setTranscript] = useState("");
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentResponse, setAgentResponse] = useState(null);
  const [accumulatedSlots, setAccumulatedSlots] = useState({});
  const [conversation, setConversation] = useState([]);

  // Crop Triage state
  const [leafFile, setLeafFile] = useState(null);
  const [leafPreview, setLeafPreview] = useState("");
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageResult, setTriageResult] = useState(null);
  const [triageError, setTriageError] = useState("");
  const [escalationTicket, setEscalationTicket] = useState(null);

  // Mandi Arbitrage state
  const [mandiDistrict, setMandiDistrict] = useState("Barabanki");
  const [mandiCrop, setMandiCrop] = useState("Wheat");
  const [mandiQty, setMandiQty] = useState(10);
  const [mandiData, setMandiData] = useState(null);
  const [mandiLoading, setMandiLoading] = useState(false);
  const [mandiError, setMandiError] = useState("");

  // PMFBY Draft Form & Lookup state
  const [claimForm, setClaimForm] = useState({
    farmerName: "",
    district: "Barabanki",
    khasraNumber: "",
    areaLabel: "2 Bigha",
    cropType: "Wheat",
    lossPercentage: 40
  });
  const [farmerVerified, setFarmerVerified] = useState(false);
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [savedClaim, setSavedClaim] = useState(null);
  const [claimError, setClaimError] = useState("");
  const [lookupId, setLookupId] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState(null);

  // Slow-server (>4s) state & retry tracking
  const [slowServer, setSlowServer] = useState(false);
  const [lastAgentPrompt, setLastAgentPrompt] = useState("");
  const [agentError, setAgentError] = useState("");

  const toggleFarmerMode = () => {
    setFarmerMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("kv_farmer_mode", String(next));
      } catch {}
      return next;
    });
  };

  const isLoggedIn = Boolean(
    typeof window !== "undefined" && sessionStorage.getItem("authToken")
  );
  const currentDialectObj = DIALECTS.find((d) => d.id === dialect) || DIALECTS[0];

  // Stop KisanVaani mic if VoiceNavigator claims the microphone
  useEffect(() => {
    const stopAllCapture = () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      setListening(false);
    };

    const onMicClaim = (event) => {
      if (event.detail?.owner !== "kisanvaani") {
        stopAllCapture();
      }
    };
    window.addEventListener("khety:mic-claim", onMicClaim);
    return () => {
      window.removeEventListener("khety:mic-claim", onMicClaim);
      stopAllCapture();
    };
  }, []);

  // Carry diagnosis over when navigated from Detect ("Ask KisanVaani about this result")
  useEffect(() => {
    const incoming = location.state;
    if (!incoming?.fromDetect || !incoming?.diagnosis) return;

    const detectedCrop = extractCropFromPrediction(incoming.diagnosis);
    const pct = Math.round(Number(incoming.confidence) || 0);
    setTriageResult({
      prediction: incoming.diagnosis,
      confidence: incoming.confidence,
      status: incoming.recognized ? "recognized" : "uncertain",
      recognized: Boolean(incoming.recognized),
      message: incoming.message || ""
    });

    if (incoming.recognized && detectedCrop) {
      setClaimForm((prev) => ({
        ...prev,
        cropType: detectedCrop
      }));
      if (MANDI_CROPS.includes(detectedCrop)) {
        setMandiCrop(detectedCrop);
      }
    }

    const promptText = incoming.recognized
      ? `Meri ${detectedCrop || "fasal"} ki patti mein "${incoming.diagnosis}" (${pct}% confidence) aaya hai, kya upay karein?`
      : `Meri leaf scan clear nahi aayi ("${incoming.diagnosis}"), ab kya karein?`;
    setTranscript(promptText);
    runAgent(promptText);
    // Clear route state so refresh doesn't duplicate
    navigate(location.pathname + location.search, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const stopSpeaking = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {}
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  const speakWithBrowserFallback = (text) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "hi-IN";
    const voices = window.speechSynthesis.getVoices?.() || [];
    const hindiVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("hi"));
    if (hindiVoice) {
      utter.voice = hindiVoice;
    }
    utter.rate = 0.96;
    utter.onstart = () => setSpeaking(true);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const speakText = async (text) => {
    if (typeof window === "undefined" || !text) return;
    stopSpeaking();
    setSpeaking(true);

    try {
      const tts = await apiFetch("/api/kisanvaani/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, languageCode: "hi-IN" })
      });
      if (tts?.audioBase64) {
        const audio = new Audio(`data:${tts.mimeType || "audio/wav"};base64,${tts.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
          setSpeaking(false);
        };
        audio.onerror = () => {
          audioRef.current = null;
          speakWithBrowserFallback(text);
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall back to browser speech synthesis if Sarvam TTS is unavailable
    }

    speakWithBrowserFallback(text);
  };

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const withSlowTimer = async (fn) => {
    setSlowServer(false);
    const timer = setTimeout(() => setSlowServer(true), 4000);
    try {
      return await fn();
    } finally {
      clearTimeout(timer);
      setSlowServer(false);
    }
  };

  const runAgent = async (inputText) => {
    const clean = (inputText || transcript).trim();
    if (!clean) return;
    setVoiceError("");
    setAgentError("");
    setLastAgentPrompt(clean);
    setAgentLoading(true);
    const updatedHistory = [...conversation, { role: "farmer", text: clean }];
    setConversation(updatedHistory);

    try {
      const res = await withSlowTimer(() =>
        apiFetch("/api/kisanvaani/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: clean,
            dialect,
            currentSlots: accumulatedSlots,
            history: updatedHistory
          })
        })
      );
      setAgentResponse(res);
      setAccumulatedSlots(res.slots || {});

      let inlineCard = null;
      if (res.intent === "crop_triage") {
        inlineCard = {
          type: "triage",
          result: triageResult
        };
      } else if (res.intent === "mandi_arbitrage") {
        const c = res.slots?.cropType && MANDI_CROPS.includes(res.slots.cropType) ? res.slots.cropType : mandiCrop;
        const d = res.slots?.district || mandiDistrict;
        const q = res.slots?.quantityQuintal || mandiQty;
        try {
          const mData = await apiFetch(
            `/api/kisanvaani/mandi?crop=${encodeURIComponent(c)}&district=${encodeURIComponent(d)}&quantity=${encodeURIComponent(q)}`
          );
          setMandiData(mData);
          inlineCard = { type: "mandi", data: mData };
        } catch {}
      } else if (res.intent === "pmfby_claim") {
        inlineCard = {
          type: "claim",
          draft: savedClaim || {
            ...claimForm,
            district: res.slots?.district || claimForm.district,
            khasraNumber: res.slots?.khasraNumber || claimForm.khasraNumber,
            areaLabel: res.slots?.areaLabel || claimForm.areaLabel,
            cropType: res.slots?.cropType || claimForm.cropType
          },
          isSaved: Boolean(savedClaim)
        };
      }

      setConversation((prev) => [
        ...prev,
        { role: "agent", text: res.reply, intent: res.intent, card: inlineCard }
      ]);
      speakText(res.reply);

      if (res.slots) {
        setClaimForm((prev) => ({
          ...prev,
          district: res.slots.district || prev.district,
          khasraNumber: res.slots.khasraNumber || prev.khasraNumber,
          areaLabel: res.slots.areaLabel || prev.areaLabel,
          cropType: res.slots.cropType || prev.cropType
        }));
        if (res.slots.district) setMandiDistrict(res.slots.district);
        if (res.slots.cropType && MANDI_CROPS.includes(res.slots.cropType)) setMandiCrop(res.slots.cropType);
        if (res.slots.quantityQuintal) setMandiQty(res.slots.quantityQuintal);
      }
    } catch (err) {
      const fallbackMsg = err.message || "Could not reach KisanVaani service right now.";
      setAgentError(fallbackMsg);
      setAgentResponse({ ok: false, reply: fallbackMsg });
      setConversation((prev) => [...prev, { role: "agent", text: fallbackMsg, isError: true }]);
    } finally {
      setAgentLoading(false);
    }
  };

  const startListening = async () => {
    setVoiceError("");

    // Stop active MediaRecorder if already listening
    if (listening && mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
      setListening(false);
      return;
    }

    // Stop active Web SpeechRecognition if already listening
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    // Ensure VoiceNavigator stops before KisanVaani starts listening
    window.dispatchEvent(new CustomEvent("khety:mic-claim", { detail: { owner: "kisanvaani" } }));
    window.__khetyActiveMic = "kisanvaani";

    // Prefer MediaRecorder + Sarvam ASR when available
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const chunks = [];
        const recorder = new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          setListening(false);
          if (window.__khetyActiveMic === "kisanvaani") window.__khetyActiveMic = null;

          const audioBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
          if (audioBlob.size < 400) return;

          try {
            setAgentLoading(true);
            const fd = new FormData();
            fd.append("file", audioBlob, "voice.webm");
            fd.append("languageCode", "hi-IN");
            const asrRes = await withSlowTimer(() =>
              apiFetch("/api/kisanvaani/asr", { method: "POST", body: fd })
            );
            const spokenText = (asrRes?.transcript || "").trim();
            if (spokenText) {
              setTranscript(spokenText);
              await runAgent(spokenText);
            } else {
              setVoiceError("Could not hear speech clearly. Please try again or type your question.");
            }
          } catch (asrErr) {
            setVoiceError(asrErr.message || "Voice transcription failed. Please try typing your question.");
          } finally {
            setAgentLoading(false);
          }
        };

        recorder.start();
        setListening(true);
        return;
      } catch {
        // Fall through to browser SpeechRecognition if mic/MediaRecorder fails
      }
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (window.__khetyActiveMic === "kisanvaani") window.__khetyActiveMic = null;
      setVoiceError("Browser voice recognition is unavailable here. Type a question or pick a sample prompt below.");
      return;
    }

    const rec = new SpeechRec();
    rec.lang = "hi-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;
    setListening(true);

    rec.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript || "";
      setTranscript(spoken);
      setListening(false);
      if (window.__khetyActiveMic === "kisanvaani") window.__khetyActiveMic = null;
      runAgent(spoken);
    };
    rec.onerror = () => {
      setListening(false);
      if (window.__khetyActiveMic === "kisanvaani") window.__khetyActiveMic = null;
      setVoiceError("Could not capture audio. Please try speaking again or type your question.");
    };
    rec.onend = () => {
      setListening(false);
      if (window.__khetyActiveMic === "kisanvaani") window.__khetyActiveMic = null;
    };
    rec.start();
  };

  const handleOrbPress = () => {
    if (speaking) {
      stopSpeaking();
      return;
    }
    if (agentLoading) return;
    startListening();
  };

  const orbState = listening
    ? "listening"
    : agentLoading
    ? "thinking"
    : speaking
    ? "speaking"
    : "idle";

  const orbCopy = {
    idle: { title: "Speak", sub: "Tap to speak", aria: "Start voice input" },
    listening: { title: "Listening", sub: "Tap to stop", aria: "Stop listening" },
    thinking: { title: "Thinking", sub: "Processing...", aria: "Assistant is thinking" },
    speaking: { title: "Speaking", sub: "Tap to stop audio", aria: "Stop voice playback" }
  }[orbState];

  const loadMandi = async (c = mandiCrop, d = mandiDistrict, q = mandiQty) => {
    setMandiLoading(true);
    setMandiError("");
    try {
      const data = await withSlowTimer(() =>
        apiFetch(
          `/api/kisanvaani/mandi?crop=${encodeURIComponent(c)}&district=${encodeURIComponent(d)}&quantity=${encodeURIComponent(q)}`
        )
      );
      setMandiData(data);
    } catch (err) {
      setMandiData(null);
      setMandiError(err.message || "Unable to load mandi comparison.");
    } finally {
      setMandiLoading(false);
    }
  };

  useEffect(() => {
    loadMandi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLeafSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setTriageError("Please choose a valid image file (JPG or PNG).");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setTriageError("Please choose an image smaller than 5 MB.");
      return;
    }
    setLeafFile(file);
    setLeafPreview(URL.createObjectURL(file));
    setTriageResult(null);
    setTriageError("");
    setEscalationTicket(null);
  };

  const runLiveCnnTriage = async () => {
    if (!leafFile) return;
    setTriageLoading(true);
    setTriageError("");
    setEscalationTicket(null);
    try {
      const data = await withSlowTimer(async () => {
        const fd = new FormData();
        fd.append("file", leafFile);
        const res = await fetch(`${ML_API_BASE_URL}/predict`, {
          method: "POST",
          body: fd
        });
        const parsed = await res.json();
        if (!res.ok) {
          throw new Error(parsed.error || "Prediction service returned an error.");
        }
        return parsed;
      });
      setTriageResult(data);
      const isUncertain = data.status === "uncertain" || data.recognized === false;
      const confidencePct = Math.round(Number(data.confidence) || 0);
      const spoken = isUncertain
        ? data.reason ||
          data.message ||
          "Photo saaf nahi ba ya confidence 65% se kam ba. Kripya roshni mein dobara photo lein ya krishi visheshagya se salah lein."
        : `Pehchaan: ${data.prediction}. Confidence ${confidencePct} percent. ${data.message || ""}`;
      speakText(spoken);

      if (!isUncertain) {
        const detectedCrop = extractCropFromPrediction(data.prediction);
        if (detectedCrop) {
          setClaimForm((prev) => ({ ...prev, cropType: detectedCrop }));
          if (MANDI_CROPS.includes(detectedCrop)) setMandiCrop(detectedCrop);
        }
      }
    } catch (err) {
      setTriageError(err.message || "Could not reach the crop disease prediction service.");
    } finally {
      setTriageLoading(false);
    }
  };

  const handleAttachToClaim = () => {
    if (triageResult?.prediction) {
      const detectedCrop = extractCropFromPrediction(triageResult.prediction);
      if (detectedCrop) {
        setClaimForm((prev) => ({ ...prev, cropType: detectedCrop }));
      }
    }
    setActiveTab("bima");
  };

  const handleListOnMarketplace = () => {
    navigate("/sell", {
      state: {
        prefillCrop: {
          name: mandiCrop,
          quantity: String(mandiQty),
          location: mandiDistrict,
          unit: "quintal"
        }
      }
    });
  };

  const handleEscalateExpert = async () => {
    setTriageError("");
    try {
      const data = await apiFetch("/api/kisanvaani/escalate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          disease: triageResult?.prediction || "Uncertain Leaf Condition",
          confidence: triageResult?.confidence ?? null,
          district: claimForm.district
        })
      });
      setEscalationTicket(data.escalation);
    } catch (err) {
      setTriageError(err.message || "Could not submit expert escalation.");
    }
  };

  const updateClaimField = (field, value) => {
    setClaimForm((prev) => ({ ...prev, [field]: value }));
    if (farmerVerified) {
      setFarmerVerified(false);
    }
    if (savedClaim) {
      setSavedClaim(null);
    }
  };

  const claimStep = savedClaim ? 3 : farmerVerified ? 2 : 1;

  const handleSaveClaim = async (e) => {
    e.preventDefault();
    setClaimError("");
    if (!sessionStorage.getItem("authToken")) {
      setClaimError("Please log in to create and save a PMFBY draft claim.");
      return;
    }
    setClaimSubmitting(true);
    try {
      const data = await withSlowTimer(() =>
        apiFetch("/api/kisanvaani/claims", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...claimForm,
            dialect,
            farmerVerified,
            mlDiagnosis: triageResult?.prediction || "",
            mlConfidence: triageResult?.confidence ?? null
          })
        })
      );
      setSavedClaim(data.claim);
      speakText(`Aapka PMFBY draft taiyaar ho gaya hai. Tracking ID ${data.claim.trackingId}.`);
    } catch (err) {
      setClaimError(
        /auth|login|session|token/i.test(err.message || "")
          ? "Please log in to create and save a PMFBY draft claim."
          : err.message
      );
    } finally {
      setClaimSubmitting(false);
    }
  };

  const handleLookupClaim = async () => {
    if (!lookupId.trim()) return;
    if (!sessionStorage.getItem("authToken")) {
      setLookupResult({ error: "Please log in to view your saved claim." });
      return;
    }
    setLookupLoading(true);
    try {
      const data = await apiFetch(`/api/kisanvaani/claims/${encodeURIComponent(lookupId.trim())}`);
      setLookupResult(data.claim);
    } catch (err) {
      setLookupResult({
        error: /auth|login|session|token/i.test(err.message || "")
          ? "Please log in to view your saved claim."
          : err.message
      });
    } finally {
      setLookupLoading(false);
    }
  };

  const downloadDraftPdf = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const doc = new jsPDF();
    doc.setFillColor(20, 32, 26);
    doc.rect(0, 0, 210, 34, "F");
    doc.setFillColor(127, 206, 161);
    doc.rect(0, 34, 210, 2.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text("Khety KisanVaani — Crop Insurance Draft", 14, 16);
    doc.setFontSize(10);
    doc.text("Draft, not submitted to government • Internal tracking summary", 14, 26);

    doc.setTextColor(16, 34, 23);
    doc.setFontSize(12);
    const hasConfidence = c.mlConfidence !== null && c.mlConfidence !== undefined;
    const lines = [
      `Tracking ID: ${c.trackingId}`,
      `Farmer Name: ${c.farmerName || "Not provided"}`,
      `District / State: ${c.district}, Uttar Pradesh`,
      `Khasra / Land Area: ${c.khasraNumber || "Not provided"} (${c.areaLabel})`,
      `Crop Type: ${c.cropType}`,
      `Estimated Crop Loss: ${c.lossPercentage}%`,
      `Leaf Scan Evidence: ${
        c.mlDiagnosis
          ? hasConfidence
            ? `${c.mlDiagnosis} (${Math.round(Number(c.mlConfidence))}%)`
            : c.mlDiagnosis
          : "Voice-reported"
      }`,
      `Farmer Verified: ${farmerVerified ? "Yes (Confirmed by Farmer)" : "Pending"}`,
      `Status: ${c.status || "Draft, not submitted to government"}`
    ];
    lines.forEach((line, idx) => doc.text(line, 14, 52 + idx * 11));
    doc.save(`${c.trackingId}_PMFBY_Draft.pdf`);
  };

  const shareOnWhatsApp = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const msg = encodeURIComponent(
      `Khety KisanVaani Draft (Not submitted to govt)\nTracking ID: ${c.trackingId}\nFarmer: ${c.farmerName || "Farmer"}\nDistrict: ${c.district}, UP\nKhasra: ${c.khasraNumber || "-"} (${c.areaLabel})\nCrop: ${c.cropType} (${c.lossPercentage}% loss)`
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener,noreferrer");
  };

  const bestMandi = mandiData?.comparisons?.[0];
  const localMandi =
    mandiData?.comparisons?.find((r) => r.district.toLowerCase() === mandiDistrict.toLowerCase()) ||
    mandiData?.comparisons?.[mandiData.comparisons.length - 1];

  const slotChips = Object.entries(accumulatedSlots)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => ({
      key,
      label: SLOT_LABELS[key] || key,
      value: key === "quantityQuintal" ? `${value} qtl` : String(value)
    }));

  const tabAnimation = shouldReduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -6 },
        transition: { duration: 0.2, ease: "easeOut" }
      };

  return (
    <div className="kv-page min-h-screen bg-[#0c1511] px-4 pb-16 pt-10 text-white md:px-8">
      <div className="mx-auto max-w-6xl">
        {/* Header matching Detect.js */}
        <Reveal className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#7fcea1]/30 bg-[#7fcea1]/10 px-4 py-1.5 text-xs font-bold uppercase tracking-[0.28em] text-[#7fcea1]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#7fcea1]" />
              Khety Voice Assistant
            </p>
            <h1 className="kv-title mt-4 text-3xl font-extrabold tracking-tight text-white md:text-5xl">
              KisanVaani <span className="text-[#7fcea1]">| किसानवाणी</span>
            </h1>
            <p className="kv-muted mt-3 max-w-2xl text-sm leading-6 text-[#8fa296]">
              Speak in your regional dialect to check crop health, compare simulated mandi net prices, or prepare a crop insurance draft.
            </p>
          </div>

          <div className="flex w-full shrink-0 flex-col gap-3 sm:flex-row sm:items-end md:w-auto">
            <button
              type="button"
              onClick={toggleFarmerMode}
              aria-pressed={farmerMode}
              className={`min-h-[46px] rounded-2xl border px-4 py-2.5 text-left text-xs font-extrabold transition ${
                farmerMode
                  ? "border-[#7fcea1] bg-[#7fcea1] text-[#102217]"
                  : "kv-card border-[#355245] bg-[#14201a] text-white hover:border-[#7fcea1]/60"
              }`}
            >
              <span className="block">{farmerMode ? "✓ Farmer Mode ON" : "Farmer Mode"}</span>
              <span className="block text-[11px] font-semibold opacity-80">
                {farmerMode ? "सरल हिन्दी मोड" : "Larger text & Hindi"}
              </span>
            </button>
            <div className="w-full sm:w-56">
              <label className="kv-muted mb-1.5 block text-xs font-bold uppercase tracking-[0.2em] text-[#8fa296]">
                Dialect
              </label>
              <select
                value={dialect}
                onChange={(e) => setDialect(e.target.value)}
                className="kv-input min-h-[46px] w-full rounded-2xl border border-[#355245] bg-[#14201a] px-4 py-3 text-sm font-semibold text-white focus:border-[#7fcea1] focus:outline-none"
              >
                {DIALECTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </Reveal>

        {/* 4-Workflow Tabs */}
        <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["boliye", "1. Boliye", "🎙️ बोलिए", "Voice & dialect chat"],
            ["triage", "2. Crop Scan", "🍃 फसल जांच", "Pepper, potato & tomato"],
            ["mandi", "3. Mandi Rates", "🌾 मंडी भाव", "Simulated UP comparison"],
            ["bima", "4. Insurance Draft", "📄 बीमा ड्राफ्ट", "Draft PDF & tracking"]
          ].map(([id, title, hindiTitle, sub]) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`rounded-2xl border text-left transition ${
                  farmerMode ? "min-h-[76px] p-4 sm:p-5" : "p-4"
                } ${
                  isActive
                    ? "border-[#7fcea1] bg-[#7fcea1] text-[#102217] shadow-[0_14px_34px_rgba(127,206,161,0.22)]"
                    : "kv-card border-[#294036] bg-[#14201a] text-white hover:border-[#7fcea1]/40"
                }`}
              >
                <div className={farmerMode ? "text-base font-extrabold" : "text-sm font-extrabold"}>
                  {farmerMode ? hindiTitle : title}
                </div>
                <div className={`mt-0.5 text-xs ${isActive ? "text-[#102217]/80" : "kv-muted text-[#8fa296]"}`}>
                  {sub}
                </div>
              </button>
            );
          })}
        </div>

        {/* Tab Content with 200ms fade/slide */}
        <div className="mt-6">
          <AnimatePresence mode="wait">
            {/* TAB 1: BOLIYE DIALECT VOICE HUB */}
            {activeTab === "boliye" && (
              <motion.div key="boliye" {...tabAnimation} className="grid gap-6 lg:grid-cols-2">
                <div className="kv-card flex flex-col items-center justify-center rounded-[32px] border border-[#294036] bg-[#14201a] p-6 text-center md:p-7">
                  <span className="kv-chip rounded-full border border-[#7fcea1]/30 bg-[#7fcea1]/10 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.22em] text-[#7fcea1]">
                    Voice &amp; Text Assistant
                  </span>
                  <p className="kv-title mt-4 text-lg font-extrabold text-white">{currentDialectObj.greeting}</p>
                  <p className="kv-accent mt-1 text-sm font-semibold text-[#7fcea1]">{currentDialectObj.hindiGreeting}</p>

                  <div className="relative my-6 flex items-center justify-center">
                    {orbState === "listening" && (
                      <span
                        aria-hidden="true"
                        className="kv-orb-pulse absolute h-40 w-40 rounded-full border-2 border-[#d9a441]"
                      />
                    )}
                    {orbState === "thinking" && (
                      <span
                        aria-hidden="true"
                        className="kv-orb-spin absolute h-36 w-36 rounded-full border-2 border-dashed border-[#7fcea1]"
                      />
                    )}
                    {orbState === "speaking" && (
                      <span
                        aria-hidden="true"
                        className="kv-orb-pulse absolute h-40 w-40 rounded-full border-2 border-[#7fcea1]"
                      />
                    )}
                    <MagneticButton
                      onClick={handleOrbPress}
                      aria-label={orbCopy.aria}
                      disabled={orbState === "thinking"}
                      className={`relative z-10 flex h-32 w-32 flex-col items-center justify-center rounded-full border-2 font-extrabold transition ${
                        orbState === "listening"
                          ? "border-[#d9a441] bg-[#d9a441] text-[#102217] shadow-[0_0_0_10px_rgba(217,164,65,0.18)]"
                          : orbState === "thinking"
                          ? "border-[#7fcea1]/60 bg-[#215732] text-white opacity-90"
                          : orbState === "speaking"
                          ? "border-[#7fcea1] bg-[#1b4332] text-white shadow-[0_0_0_10px_rgba(127,206,161,0.18)]"
                          : "khety-shine khety-keep-dark-text border-[#7fcea1]/60 bg-[#7fcea1] text-[#102217] shadow-[0_16px_40px_rgba(127,206,161,0.28)] hover:bg-[#96dcb2]"
                      }`}
                    >
                      <span className="text-base">{orbCopy.title}</span>
                      <span className="mt-1 text-[11px] font-semibold opacity-85">
                        {orbCopy.sub}
                      </span>
                    </MagneticButton>
                  </div>

                  {voiceError && (
                    <p className="mb-4 w-full rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-4 py-2.5 text-xs text-[#e8c98d]">
                      {voiceError}
                    </p>
                  )}

                  <div className="w-full space-y-4">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={transcript}
                        onChange={(e) => setTranscript(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            runAgent();
                          }
                        }}
                        placeholder="Type or ask in your dialect..."
                        className="kv-input min-w-0 flex-1 rounded-2xl border border-[#355245] bg-[#0c1511] px-4 py-3 text-sm text-white placeholder-[#8fa296] focus:border-[#7fcea1] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => runAgent()}
                        disabled={agentLoading || !transcript.trim()}
                        className="khety-shine khety-keep-dark-text shrink-0 rounded-2xl bg-[#7fcea1] px-5 py-3 text-sm font-extrabold text-[#102217] transition hover:bg-[#96dcb2] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {agentLoading ? "..." : "Ask"}
                      </button>
                    </div>

                    <div className="flex flex-wrap justify-center gap-2">
                      {SAMPLE_PROMPTS.map((sp) => (
                        <button
                          key={sp.label}
                          type="button"
                          onClick={() => {
                            setTranscript(sp.text);
                            runAgent(sp.text);
                          }}
                          className="kv-chip rounded-full border border-[#355245] bg-[#0c1511] px-3.5 py-1.5 text-xs font-semibold text-[#b9c8bd] transition hover:border-[#7fcea1]/60 hover:text-white"
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="kv-card flex flex-col justify-between rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="kv-title text-lg font-extrabold text-white">Conversation</h2>
                      {conversation.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setConversation([]);
                            setAgentResponse(null);
                            setAccumulatedSlots({});
                          }}
                          className="kv-accent text-xs font-bold text-[#7fcea1] hover:underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {conversation.length > 0 ? (
                      <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                        {conversation.map((msg, i) => (
                          <div
                            key={i}
                            className={`rounded-2xl p-4 text-sm leading-6 ${
                              msg.role === "farmer"
                                ? "kv-subcard ml-4 border border-[#294036] bg-[#0c1511] text-[#b9c8bd] sm:ml-8"
                                : msg.isError
                                ? "mr-4 border border-[#d9a441]/30 bg-[#d9a441]/10 text-[#e8c98d] sm:mr-8"
                                : "mr-4 border border-[#7fcea1]/30 bg-[#215732] text-white sm:mr-8"
                            }`}
                          >
                            <div className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] opacity-75">
                              {msg.role === "farmer" ? `You (${dialect})` : "KisanVaani"}
                            </div>
                            <p>{msg.text}</p>
                            {msg.role === "agent" && !msg.isError && (
                              <button
                                type="button"
                                onClick={() => speakText(msg.text)}
                                className={`mt-2 rounded-full bg-white/15 font-bold text-white transition hover:bg-white/25 ${
                                  farmerMode ? "min-h-[40px] px-4 py-1.5 text-xs" : "px-3 py-1 text-[11px]"
                                }`}
                              >
                                {farmerMode ? "🔊 सुनें / Listen" : "Listen"}
                              </button>
                            )}

                            {/* Chat-first embedded workflow cards */}
                            {msg.card?.type === "triage" && (
                              <div className="mt-3 rounded-2xl border border-white/15 bg-[#0c1511]/85 p-3.5 text-white">
                                {msg.card.result ? (
                                  <div className="flex flex-wrap items-center gap-3">
                                    {!(msg.card.result.status === "uncertain" || msg.card.result.recognized === false) && (
                                      <ConfidenceRing
                                        value={Math.round(Number(msg.card.result.confidence) || 0)}
                                        size={84}
                                      />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold text-[#7fcea1]">
                                        {msg.card.result.status === "uncertain" || msg.card.result.recognized === false
                                          ? "Uncertain Scan"
                                          : "Leaf Diagnosis"}
                                      </p>
                                      <p className="text-sm font-extrabold">{msg.card.result.prediction}</p>
                                      <button
                                        type="button"
                                        onClick={() => setActiveTab("triage")}
                                        className="mt-2 rounded-xl bg-[#7fcea1] px-3 py-1 text-[11px] font-extrabold text-[#102217]"
                                      >
                                        Open Crop Scan →
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-xs text-[#b9c8bd]">
                                      Upload a pepper, potato, or tomato leaf photo for diagnosis.
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setActiveTab("triage")}
                                      className="rounded-xl bg-[#7fcea1] px-3 py-1.5 text-[11px] font-extrabold text-[#102217]"
                                    >
                                      Upload Leaf →
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}

                            {msg.card?.type === "mandi" && msg.card.data?.comparisons?.length > 0 && (
                              <div className="mt-3 space-y-2 rounded-2xl border border-white/15 bg-[#0c1511]/85 p-3.5 text-white">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-[#7fcea1]">
                                    {msg.card.data.crop} ({msg.card.data.quantityQuintal} qtl)
                                  </span>
                                  <span className="text-[#e6b45e]">Simulated rates</span>
                                </div>
                                {(() => {
                                  const rows = msg.card.data.comparisons.slice(0, 2);
                                  const maxR = Math.max(...rows.map((r) => r.ratePerQuintal), 1);
                                  return rows.map((r, rIdx) => (
                                    <div key={r.mandi} className="space-y-1 text-[11px]">
                                      <div className="flex justify-between">
                                        <span className={rIdx === 0 ? "font-bold text-[#7fcea1]" : "text-[#b9c8bd]"}>
                                          {r.mandi}
                                        </span>
                                        <span className="font-bold">Net ₹{r.netPerQuintal}/q</span>
                                      </div>
                                      <div className="h-1.5 overflow-hidden rounded-full bg-[#294036]">
                                        <div
                                          className="h-full rounded-full bg-[#7fcea1]"
                                          style={{ width: `${Math.round((r.netPerQuintal / maxR) * 100)}%` }}
                                        />
                                      </div>
                                    </div>
                                  ));
                                })()}
                                <button
                                  type="button"
                                  onClick={() => setActiveTab("mandi")}
                                  className="mt-1 rounded-xl bg-[#7fcea1] px-3 py-1 text-[11px] font-extrabold text-[#102217]"
                                >
                                  Full Mandi Comparison →
                                </button>
                              </div>
                            )}

                            {msg.card?.type === "claim" && (
                              <div className="mt-3 rounded-2xl border border-white/15 bg-[#0c1511]/85 p-3.5 text-white">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-[#7fcea1]">Insurance Draft Preview</span>
                                  <span className="text-[#e6b45e]">Draft, not submitted to govt</span>
                                </div>
                                <p className="mt-1.5 text-xs text-[#b9c8bd]">
                                  {msg.card.draft.district} • Khasra {msg.card.draft.khasraNumber || "—"} •{" "}
                                  {msg.card.draft.cropType} ({msg.card.draft.areaLabel})
                                </p>
                                <div className="mt-2 flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab("bima")}
                                    className="rounded-xl bg-[#7fcea1] px-3 py-1 text-[11px] font-extrabold text-[#102217]"
                                  >
                                    Review &amp; Verify Draft →
                                  </button>
                                  {msg.card.isSaved && (
                                    <button
                                      type="button"
                                      onClick={downloadDraftPdf}
                                      className="rounded-xl border border-[#7fcea1]/40 px-3 py-1 text-[11px] font-bold text-[#7fcea1]"
                                    >
                                      Download PDF
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                        {agentLoading && (
                          <div className="kv-subcard mr-8 space-y-2 rounded-2xl border border-[#294036] bg-[#0c1511] p-4">
                            <p className="text-xs font-semibold text-[#7fcea1]">
                              {slowServer ? "Server is waking up..." : "Preparing response..."}
                            </p>
                            {slowServer && (
                              <div className="space-y-2 animate-pulse motion-reduce:animate-none">
                                <div className="h-3 w-3/4 rounded bg-[#294036]" />
                                <div className="h-3 w-1/2 rounded bg-[#294036]" />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="kv-subcard mt-6 rounded-3xl border border-dashed border-[#355245] bg-[#0c1511]/60 p-8 text-center">
                        <p className="kv-title text-sm font-bold text-white">No conversation yet</p>
                        <p className="kv-muted mt-2 text-xs leading-6 text-[#8fa296]">
                          Tap Speak or choose a sample prompt. Details like crop, district, quantity, and Khasra number carry over automatically to the other tabs.
                        </p>
                      </div>
                    )}

                    {slotChips.length > 0 && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {slotChips.map((chip) => (
                          <span
                            key={chip.key}
                            className="kv-chip rounded-full border border-[#7fcea1]/30 bg-[#7fcea1]/10 px-3 py-1 text-xs font-semibold text-[#7fcea1]"
                          >
                            {chip.label}: {chip.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {agentError && lastAgentPrompt && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-4 py-2.5 text-xs text-[#e8c98d]">
                      <span>{agentError}</span>
                      <button
                        type="button"
                        onClick={() => runAgent(lastAgentPrompt)}
                        className="rounded-xl bg-[#d9a441] px-3 py-1 font-bold text-[#102217]"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {agentResponse?.recommendedTab && agentResponse.recommendedTab !== "boliye" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab(agentResponse.recommendedTab)}
                      className="khety-shine khety-keep-dark-text mt-5 w-full rounded-2xl bg-[#7fcea1] py-3 text-sm font-extrabold text-[#102217] transition hover:bg-[#96dcb2]"
                    >
                      Continue to{" "}
                      {agentResponse.recommendedTab === "triage"
                        ? "Crop Scan"
                        : agentResponse.recommendedTab === "mandi"
                        ? "Mandi Rates"
                        : "Insurance Draft"}{" "}
                      →
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB 2: CROP SCAN */}
            {activeTab === "triage" && (
              <motion.div key="triage" {...tabAnimation} className="grid gap-6 lg:grid-cols-2">
                <div className="kv-card rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                  <h2 className="kv-title text-xl font-extrabold text-white">Leaf Disease Check</h2>
                  <p className="kv-muted mt-1 text-xs leading-5 text-[#8fa296]">
                    Supports pepper, potato, and tomato leaves. Uncertain or low-confidence photos are flagged instead of guessed.
                  </p>

                  <label className="kv-subcard relative mt-5 flex min-h-[240px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed border-[#355245] bg-[#0c1511]/60 p-6 text-center transition hover:border-[#7fcea1]/60">
                    <input type="file" accept="image/*" onChange={handleLeafSelect} className="hidden" />
                    {leafPreview ? (
                      <>
                        <img src={leafPreview} alt="Leaf preview" className="absolute inset-0 h-full w-full object-cover" />
                        {triageLoading && <ScanOverlay />}
                      </>
                    ) : (
                      <div>
                        <p className="kv-title text-sm font-bold text-white">Click to upload a leaf photo</p>
                        <p className="kv-muted mt-1 text-xs text-[#8fa296]">JPG or PNG • up to 5 MB</p>
                      </div>
                    )}
                  </label>

                  <button
                    type="button"
                    onClick={runLiveCnnTriage}
                    disabled={!leafFile || triageLoading}
                    className="khety-shine khety-keep-dark-text mt-4 w-full rounded-2xl bg-[#7fcea1] py-3.5 text-sm font-extrabold text-[#102217] transition hover:bg-[#96dcb2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {triageLoading
                      ? slowServer
                        ? "Server is waking up..."
                        : "Analyzing leaf..."
                      : "Detect Disease"}
                  </button>

                  {triageError && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-4 py-3 text-xs text-[#e8c98d]">
                      <span>{triageError}</span>
                      {leafFile && (
                        <button
                          type="button"
                          onClick={runLiveCnnTriage}
                          className="rounded-xl bg-[#d9a441] px-3 py-1 font-bold text-[#102217]"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="kv-card rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                  <p className="kv-accent text-xs font-bold uppercase tracking-[0.25em] text-[#7fcea1]">
                    Diagnosis Result
                  </p>

                  {triageResult ? (
                    (() => {
                      const isUncertain =
                        triageResult.status === "uncertain" || triageResult.recognized === false;
                      const confidencePct = Math.min(
                        100,
                        Math.max(0, Math.round(Number(triageResult.confidence) || 0))
                      );
                      return (
                        <div className="mt-5 space-y-5">
                          {isUncertain ? (
                            <div className="rounded-3xl border border-[#d9a441]/50 bg-[#d9a441]/10 p-5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="rounded-full bg-[#d9a441] px-3 py-1 text-[11px] font-extrabold text-[#102217]">
                                  Uncertain Result
                                </span>
                                <span className="text-xs font-bold text-[#e8c98d]">
                                  Confidence: {confidencePct}%
                                </span>
                              </div>
                              <h3 className="mt-3 text-xl font-extrabold text-[#e6b45e]">
                                {triageResult.prediction}
                              </h3>
                              <p className="mt-1.5 text-xs leading-5 text-[#e8c98d]">
                                Could not verify this leaf reliably. Please retake a sharp close-up photo in natural light or request an expert review.
                              </p>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-5">
                              <ConfidenceRing value={confidencePct} />
                              <div className="min-w-0 flex-1">
                                <span className="rounded-full bg-[#7fcea1]/15 px-3 py-1 text-[11px] font-bold text-[#7fcea1]">
                                  Recognized
                                </span>
                                <h3 className="kv-title mt-2 text-2xl font-extrabold text-white">
                                  {triageResult.prediction}
                                </h3>
                                <p className="kv-muted mt-1 text-xs text-[#8fa296]">
                                  Verified against the 65% confidence and 20% margin safety gate.
                                </p>
                              </div>
                            </div>
                          )}

                          {(triageResult.reason || triageResult.message) && (
                            <div className="kv-subcard rounded-2xl border border-[#294036] bg-[#0c1511] p-4 text-sm text-[#b9c8bd]">
                              {triageResult.reason && <p className="font-semibold">{triageResult.reason}</p>}
                              {triageResult.message && (
                                <p className={triageResult.reason ? "mt-1 text-xs opacity-80" : ""}>
                                  {triageResult.message}
                                </p>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap gap-3">
                            <button
                              type="button"
                              onClick={() =>
                                speakText(
                                  isUncertain
                                    ? `${triageResult.prediction}. Confidence ${confidencePct} percent. Kripya roshni mein dobara photo lein.`
                                    : `${triageResult.prediction}. Confidence ${confidencePct} percent. ${triageResult.message || ""}`
                                )
                              }
                              className={`kv-subcard rounded-2xl border border-[#355245] bg-[#0c1511] font-bold text-white transition hover:border-[#7fcea1]/60 ${
                                farmerMode ? "min-h-[46px] px-5 py-3 text-sm" : "px-4 py-2.5 text-xs"
                              }`}
                            >
                              {farmerMode ? "🔊 सुनें / Listen" : "Listen"}
                            </button>
                            <button
                              type="button"
                              onClick={handleAttachToClaim}
                              className={`khety-shine khety-keep-dark-text rounded-2xl bg-[#7fcea1] font-extrabold text-[#102217] transition hover:bg-[#96dcb2] ${
                                farmerMode ? "min-h-[46px] px-5 py-3 text-sm" : "px-4 py-2.5 text-xs"
                              }`}
                            >
                              {farmerMode ? "📄 बीमा ड्राफ्ट में जोड़ें →" : "Use in Insurance Draft →"}
                            </button>
                            <button
                              type="button"
                              onClick={handleEscalateExpert}
                              className={`kv-subcard rounded-2xl border border-[#355245] bg-[#0c1511] font-bold text-white transition hover:border-[#7fcea1]/60 ${
                                farmerMode ? "min-h-[46px] px-5 py-3 text-sm" : "px-4 py-2.5 text-xs"
                              }`}
                            >
                              {farmerMode ? "👨‍🌾 विशेषज्ञ को भेजें" : "Request Expert Review"}
                            </button>
                          </div>

                          {escalationTicket && (
                            <div className="rounded-2xl border border-[#7fcea1]/30 bg-[#7fcea1]/10 p-3 text-xs text-[#7fcea1]">
                              Review ticket logged: <strong>{escalationTicket.ticketId}</strong> — {escalationTicket.status}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="kv-subcard mt-6 rounded-3xl border border-dashed border-[#355245] bg-[#0c1511]/60 p-8 text-center">
                      <p className="kv-title text-sm font-bold text-white">No scan yet</p>
                      <p className="kv-muted mt-2 text-xs leading-6 text-[#8fa296]">
                        Upload a close-up leaf photo to run the live disease model, or open this page from Detection to carry a result over.
                      </p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB 3: MANDI RATES */}
            {activeTab === "mandi" && (
              <motion.div key="mandi" {...tabAnimation} className="kv-card rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
                  <div>
                    <h2 className="kv-title text-xl font-extrabold text-white">UP Mandi Comparison</h2>
                    <p className="mt-1 text-xs font-semibold text-[#e6b45e]">
                      Simulated rates for transport-adjusted comparison (not live market feed)
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
                    <select
                      value={mandiCrop}
                      onChange={(e) => {
                        setMandiCrop(e.target.value);
                        loadMandi(e.target.value, mandiDistrict, mandiQty);
                      }}
                      className="kv-input rounded-2xl border border-[#355245] bg-[#0c1511] px-3 py-2 text-xs font-bold text-white sm:text-sm"
                    >
                      {MANDI_CROPS.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                    <select
                      value={mandiDistrict}
                      onChange={(e) => {
                        setMandiDistrict(e.target.value);
                        loadMandi(mandiCrop, e.target.value, mandiQty);
                      }}
                      className="kv-input rounded-2xl border border-[#355245] bg-[#0c1511] px-3 py-2 text-xs font-bold text-white sm:text-sm"
                    >
                      {UP_DISTRICTS.map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={mandiQty}
                      onChange={(e) => {
                        const q = Math.max(1, Number(e.target.value) || 1);
                        setMandiQty(q);
                        loadMandi(mandiCrop, mandiDistrict, q);
                      }}
                      className="kv-input w-full rounded-2xl border border-[#355245] bg-[#0c1511] px-3 py-2 text-xs font-bold text-white sm:w-24 sm:text-sm"
                    />
                  </div>
                </div>

                {mandiError && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-4 py-3 text-xs text-[#e8c98d]">
                    <span>{mandiError}</span>
                    <button
                      type="button"
                      onClick={() => loadMandi(mandiCrop, mandiDistrict, mandiQty)}
                      className="rounded-xl bg-[#d9a441] px-3 py-1 font-bold text-[#102217]"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {mandiLoading ? (
                  <div className="kv-subcard mt-6 space-y-3 rounded-3xl border border-[#294036] bg-[#0c1511] p-6">
                    <p className="text-sm font-semibold text-[#7fcea1]">
                      {slowServer ? "Server is waking up..." : "Calculating transport-adjusted net rates..."}
                    </p>
                    <div className="grid gap-3 md:grid-cols-2 animate-pulse motion-reduce:animate-none">
                      <div className="h-24 rounded-2xl bg-[#294036]/50" />
                      <div className="h-24 rounded-2xl bg-[#294036]/50" />
                    </div>
                  </div>
                ) : mandiData?.comparisons?.length ? (
                  <>
                    <div className="mt-6 grid gap-4 md:grid-cols-2">
                      {(() => {
                        const maxRate = Math.max(
                          ...mandiData.comparisons.map((r) => r.ratePerQuintal),
                          1
                        );
                        return mandiData.comparisons.map((row, idx) => {
                          const grossPct = Math.round((row.ratePerQuintal / maxRate) * 100);
                          const transportPct = Math.max(
                            4,
                            Math.round((row.transportPerQuintal / maxRate) * 100)
                          );
                          const netPct = Math.round((row.netPerQuintal / maxRate) * 100);
                          return (
                            <div
                              key={row.mandi}
                              className={`rounded-3xl border p-5 ${
                                idx === 0
                                  ? "border-[#7fcea1] bg-[#7fcea1]/10"
                                  : "kv-subcard border-[#294036] bg-[#0c1511]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="kv-title text-base font-extrabold text-white">
                                  {row.mandi} ({row.distanceKm} km)
                                </span>
                                {idx === 0 && (
                                  <span className="rounded-full bg-[#7fcea1] px-2.5 py-0.5 text-[10px] font-extrabold text-[#102217]">
                                    Best net (Simulated rates)
                                  </span>
                                )}
                              </div>

                              {/* Horizontal bars: Price, Transport cost, Net price */}
                              <div className="mt-4 space-y-2.5 text-xs">
                                <div>
                                  <div className="kv-muted mb-1 flex justify-between text-[#b9c8bd]">
                                    <span>Price (Simulated rates)</span>
                                    <span className="font-bold">₹{row.ratePerQuintal}/q</span>
                                  </div>
                                  <div className="h-2 overflow-hidden rounded-full bg-[#294036]/40">
                                    <div
                                      className="h-full rounded-full bg-[#8fa296]"
                                      style={{ width: `${grossPct}%` }}
                                    />
                                  </div>
                                </div>

                                <div>
                                  <div className="kv-muted mb-1 flex justify-between text-[#e8c98d]">
                                    <span>Transport cost</span>
                                    <span className="font-bold">-₹{row.transportPerQuintal}/q</span>
                                  </div>
                                  <div className="h-2 overflow-hidden rounded-full bg-[#294036]/40">
                                    <div
                                      className="h-full rounded-full bg-[#d9a441]"
                                      style={{ width: `${transportPct}%` }}
                                    />
                                  </div>
                                </div>

                                <div>
                                  <div className="mb-1 flex justify-between">
                                    <span className="kv-accent font-bold text-[#7fcea1]">Net price</span>
                                    <span className="kv-accent font-extrabold text-[#7fcea1]">
                                      ₹{row.netPerQuintal}/q
                                    </span>
                                  </div>
                                  <div className="h-2.5 overflow-hidden rounded-full bg-[#294036]/40">
                                    <div
                                      className="h-full rounded-full bg-[#7fcea1]"
                                      style={{ width: `${netPct}%` }}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-[#294036]/50 pt-3">
                                <span className="kv-muted text-xs font-semibold text-[#b9c8bd]">
                                  Total ({mandiData.quantityQuintal} qtl): ₹{row.totalNetRevenue}
                                </span>
                                <span className="kv-muted text-[11px] text-[#8fa296]">Simulated rates</span>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>

                    {bestMandi && localMandi && (
                      <div className="kv-subcard mt-6 flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[#294036] bg-[#0c1511] p-5">
                        <div className={`${farmerMode ? "text-base" : "text-sm"} font-semibold text-[#b9c8bd]`}>
                          {mandiData.quantityQuintal} qtl × (₹{bestMandi.netPerQuintal} − ₹{localMandi.netPerQuintal}) ={" "}
                          <strong className="kv-accent text-[#7fcea1]">
                            +₹{mandiData.extraProfitTotal} simulated net difference
                          </strong>{" "}
                          at {bestMandi.mandi}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              speakText(
                                `${mandiCrop} ke liye ${bestMandi.mandi} mein ${bestMandi.netPerQuintal} rupaye prati quintal simulated net bhav hai.`
                              )
                            }
                            className={`kv-card rounded-2xl border border-[#355245] bg-[#14201a] font-bold text-white transition hover:border-[#7fcea1]/60 ${
                              farmerMode ? "min-h-[46px] px-5 py-3 text-sm" : "px-4 py-2.5 text-xs"
                            }`}
                          >
                            {farmerMode ? "🔊 सुनें / Listen" : "Listen"}
                          </button>
                          <button
                            type="button"
                            onClick={handleListOnMarketplace}
                            className={`khety-shine khety-keep-dark-text rounded-2xl bg-[#7fcea1] font-extrabold text-[#102217] transition hover:bg-[#96dcb2] ${
                              farmerMode ? "min-h-[46px] px-5 py-3 text-sm" : "px-5 py-2.5 text-xs"
                            }`}
                          >
                            {farmerMode ? `🌾 ${mandiCrop} बेचें →` : `Sell ${mandiCrop} (${mandiQty} qtl) on Khety →`}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="kv-subcard mt-6 rounded-3xl border border-dashed border-[#355245] bg-[#0c1511]/60 p-8 text-center text-sm text-[#8fa296]">
                    {mandiData?.message || "No simulated mandi data available for this selection."}
                  </div>
                )}
              </motion.div>
            )}

            {/* TAB 4: INSURANCE DRAFT */}
            {activeTab === "bima" && (
              <motion.div key="bima" {...tabAnimation} className="space-y-6">
                {/* 3-Step Claim Stepper: Details -> Verify -> Draft PDF */}
                <div className="kv-card rounded-[28px] border border-[#294036] bg-[#14201a] p-4 md:p-5">
                  <div className="grid grid-cols-3 gap-2 sm:gap-4" role="list" aria-label="Insurance draft steps">
                    {[
                      [1, "1. Details", "Enter land & crop"],
                      [2, "2. Verify", "Confirm accuracy"],
                      [3, "3. Draft PDF", "Download & share"]
                    ].map(([stepNum, title, sub]) => {
                      const active = claimStep === stepNum;
                      const done = claimStep > stepNum;
                      return (
                        <div
                          key={stepNum}
                          role="listitem"
                          className={`rounded-2xl border p-3 transition ${
                            active
                              ? "border-[#7fcea1] bg-[#7fcea1]/15"
                              : done
                              ? "border-[#7fcea1]/50 bg-[#7fcea1]/10"
                              : "kv-subcard border-[#294036] bg-[#0c1511]/70 opacity-75"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className={`text-xs font-extrabold sm:text-sm ${active || done ? "kv-accent text-[#7fcea1]" : "kv-title text-white"}`}>
                              {title}
                            </span>
                            {done && (
                              <span aria-hidden="true" className="text-xs font-bold text-[#7fcea1]">✓</span>
                            )}
                          </div>
                          <p className="kv-muted mt-0.5 hidden text-[11px] text-[#8fa296] sm:block">{sub}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                <form onSubmit={handleSaveClaim} className="kv-card rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                  <h2 className="kv-title text-xl font-extrabold text-white">Crop Insurance Draft</h2>
                  <p className="mt-1 text-xs font-semibold text-[#e6b45e]">
                    Draft, not submitted to government — prepares a verified PDF summary for your records.
                  </p>

                  {!isLoggedIn && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 p-3.5 text-xs font-semibold text-[#e8c98d]">
                      <span>Please log in to create, save, or look up your draft claims.</span>
                      <button
                        type="button"
                        onClick={() => navigate("/login")}
                        className="khety-keep-dark-text rounded-xl bg-[#7fcea1] px-3.5 py-1.5 font-extrabold text-[#102217]"
                      >
                        Log In
                      </button>
                    </div>
                  )}

                  {triageResult?.prediction && (
                    <div className="mt-4 rounded-2xl border border-[#7fcea1]/30 bg-[#7fcea1]/10 px-4 py-2.5 text-xs text-[#7fcea1]">
                      Attached scan: <strong>{triageResult.prediction}</strong> ({Math.round(Number(triageResult.confidence) || 0)}%)
                    </div>
                  )}

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {[
                      ["farmerName", "Farmer Name", "Enter farmer full name"],
                      ["district", "District", "e.g. Barabanki"],
                      ["khasraNumber", "Khasra Number", "e.g. 412"],
                      ["areaLabel", "Land Area", "e.g. 2 Bigha"],
                      ["cropType", "Crop Type", "e.g. Wheat"]
                    ].map(([field, label, placeholder]) => (
                      <div key={field}>
                        <label className="kv-muted mb-1 block text-xs font-bold text-[#8fa296]">{label}</label>
                        <input
                          type="text"
                          value={claimForm[field]}
                          placeholder={placeholder}
                          onChange={(e) => updateClaimField(field, e.target.value)}
                          className="kv-input w-full rounded-2xl border border-[#355245] bg-[#0c1511] px-3.5 py-2.5 text-sm text-white placeholder-[#8fa296] focus:border-[#7fcea1] focus:outline-none"
                          required
                        />
                      </div>
                    ))}
                    <div>
                      <label className="kv-muted mb-1 block text-xs font-bold text-[#8fa296]">Estimated Loss (%)</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={claimForm.lossPercentage}
                        onChange={(e) => updateClaimField("lossPercentage", Number(e.target.value))}
                        className="kv-input w-full rounded-2xl border border-[#355245] bg-[#0c1511] px-3.5 py-2.5 text-sm text-white focus:border-[#7fcea1] focus:outline-none"
                        required
                      />
                    </div>
                  </div>

                  <label className="kv-subcard mt-4 flex items-start gap-2.5 rounded-2xl border border-[#294036] bg-[#0c1511] p-3.5 text-xs text-[#b9c8bd]">
                    <input
                      type="checkbox"
                      checked={farmerVerified}
                      onChange={(e) => setFarmerVerified(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm the farmer, Khasra, and crop details above are accurate for this draft (not submitted to government).
                    </span>
                  </label>

                  {claimError && (
                    <p className="mt-3 rounded-2xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-4 py-2.5 text-xs font-semibold text-[#e8c98d]">
                      {claimError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={claimSubmitting}
                    className="khety-shine khety-keep-dark-text mt-4 w-full rounded-2xl bg-[#7fcea1] py-3.5 text-sm font-extrabold text-[#102217] transition hover:bg-[#96dcb2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {claimSubmitting
                      ? slowServer
                        ? "Server is waking up..."
                        : "Saving draft..."
                      : "Verify & Save Draft"}
                  </button>
                </form>

                <div className="kv-card flex flex-col justify-between rounded-[32px] border border-[#294036] bg-[#14201a] p-6 md:p-7">
                  <div>
                    <h3 className="kv-title text-lg font-extrabold text-white">Draft Summary &amp; Export</h3>
                    <div className="kv-subcard mt-4 rounded-3xl border border-[#294036] bg-[#0c1511] p-5 text-center">
                      <div className="kv-muted text-xs uppercase tracking-[0.2em] text-[#8fa296]">
                        Draft Tracking ID
                      </div>
                      <div className="kv-accent mt-1.5 text-2xl font-extrabold text-[#7fcea1]">
                        {savedClaim?.trackingId || "Not saved yet"}
                      </div>
                      <div className="kv-muted mt-1 text-xs text-[#8fa296]">
                        {savedClaim ? "Draft, not submitted to government" : "Save the verified form to generate a tracking ID"}
                      </div>
                    </div>

                    <div className="kv-subcard mt-4 rounded-3xl border border-[#294036] bg-[#0c1511] p-4">
                      <label className="kv-title block text-xs font-bold text-white">Look up saved draft</label>
                      <div className="mt-2 flex gap-2">
                        <input
                          type="text"
                          value={lookupId}
                          onChange={(e) => setLookupId(e.target.value)}
                          placeholder="e.g. KV-UP-2026-..."
                          className="kv-input min-w-0 flex-1 rounded-2xl border border-[#355245] bg-[#14201a] px-3.5 py-2 text-xs text-white placeholder-[#8fa296]"
                        />
                        <button
                          type="button"
                          onClick={handleLookupClaim}
                          disabled={lookupLoading}
                          className="khety-keep-dark-text shrink-0 rounded-2xl bg-[#7fcea1] px-4 py-2 text-xs font-extrabold text-[#102217] disabled:opacity-50"
                        >
                          {lookupLoading ? "..." : "Find"}
                        </button>
                      </div>
                      {lookupResult && (
                        <div className="mt-3 text-xs">
                          {lookupResult.error ? (
                            <span className="text-[#e8c98d]">{lookupResult.error}</span>
                          ) : (
                            <span className="kv-muted text-[#b9c8bd]">
                              <strong className="kv-title text-white">{lookupResult.farmerName}</strong> ({lookupResult.district}) •{" "}
                              {lookupResult.cropType} • Draft, not submitted to government
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 space-y-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const c = savedClaim || claimForm;
                        speakText(
                          `Draft ${savedClaim?.trackingId || "summary"}: ${c.farmerName || "Farmer"}, ${c.district}, ${c.cropType}, ${c.lossPercentage} percent loss. Yeh draft hai, sarkar ko submit nahi hua hai.`
                        );
                      }}
                      className={`kv-subcard w-full rounded-2xl border border-[#355245] bg-[#0c1511] font-bold text-white transition hover:border-[#7fcea1]/60 ${
                        farmerMode ? "min-h-[48px] py-3.5 text-base" : "py-3 text-sm"
                      }`}
                    >
                      {farmerMode ? "🔊 ड्राफ्ट सुनें / Listen" : "Listen to Draft Summary"}
                    </button>
                    <button
                      type="button"
                      onClick={downloadDraftPdf}
                      className={`khety-shine khety-keep-dark-text w-full rounded-2xl bg-[#7fcea1] font-extrabold text-[#102217] transition hover:bg-[#96dcb2] ${
                        farmerMode ? "min-h-[48px] py-3.5 text-base" : "py-3 text-sm"
                      }`}
                    >
                      {farmerMode ? "⬇️ ड्राफ्ट PDF डाउनलोड करें" : "Download Draft PDF"}
                    </button>
                    <button
                      type="button"
                      onClick={shareOnWhatsApp}
                      className={`kv-subcard w-full rounded-2xl border border-[#355245] bg-[#0c1511] font-bold text-white transition hover:border-[#7fcea1]/60 ${
                        farmerMode ? "min-h-[48px] py-3.5 text-base" : "py-3 text-sm"
                      }`}
                    >
                      {farmerMode ? "📲 WhatsApp पर साझा करें" : "Share Summary on WhatsApp"}
                    </button>
                  </div>
                </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
