import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { jsPDF } from "jspdf";
import { apiFetch } from "../lib/api";

const DIALECTS = [
  { id: "bhojpuri", label: "Bhojpuri (भोजपुरी)", greeting: "Namaste! Kahiye, ka madad kari?", hindiGreeting: "नमस्ते! कहिये, का मदद करी?" },
  { id: "awadhi", label: "Awadhi (अवधी)", greeting: "Ram-Ram! Kahiye, ka sahayata kari?", hindiGreeting: "राम-राम! कहिये, का सहायता करी?" },
  { id: "bundeli", label: "Bundeli (बुन्देली)", greeting: "Ram-Ram! Boliye, ka madad chahiye?", hindiGreeting: "राम-राम! बोलिये, का मदद चाहिए?" },
  { id: "braj", label: "Braj (ब्रज)", greeting: "Radhe-Radhe! Boliye, ka seva karein?", hindiGreeting: "राधे-राधे! बोलिये, का सेवा करें?" },
  { id: "hi", label: "Hindi (हिन्दी)", greeting: "Namaste! Kahiye, kya madad karein?", hindiGreeting: "नमस्ते! कहिये, क्या मदद करें?" }
];

const SAMPLE_PROMPTS = [
  { label: "1. Leaf Disease (Bhojpuri)", text: "Hamar tamatar ke patti par daag aur peela pan ba, ka rog ba?" },
  { label: "2. Mandi Rate (Barabanki)", text: "Barabanki se Lucknow mandi mein 10 quintal gehu ka bhav batai" },
  { label: "3. PMFBY Draft (Voice)", text: "Barabanki Khasra 412, 2 bigha gehu nuksan ba, bima claim taiyaar kara" }
];

const UP_DISTRICTS = ["Barabanki", "Lucknow", "Varanasi", "Kanpur", "Gorakhpur"];
const MANDI_CROPS = ["Wheat", "Tomato", "Potato", "Paddy"];

export default function KisanVaani() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("boliye");
  const [dialect, setDialect] = useState("bhojpuri");
  const [listening, setListening] = useState(false);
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

  // PMFBY Draft Form & Lookup state
  const [claimForm, setClaimForm] = useState({
    farmerName: "Ramvilas Yadav",
    district: "Barabanki",
    khasraNumber: "412",
    areaLabel: "2 Bigha",
    cropType: "Wheat",
    lossPercentage: 40
  });
  const [farmerVerified, setFarmerVerified] = useState(false);
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [savedClaim, setSavedClaim] = useState(null);
  const [claimError, setClaimError] = useState("");
  const [lookupId, setLookupId] = useState("");
  const [lookupResult, setLookupResult] = useState(null);

  const currentDialectObj = DIALECTS.find((d) => d.id === dialect) || DIALECTS[0];

  const speakText = (text) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "hi-IN";
    utter.rate = 0.98;
    window.speechSynthesis.speak(utter);
  };

  const runAgent = async (inputText) => {
    const clean = (inputText || transcript).trim();
    if (!clean) return;
    setAgentLoading(true);
    const updatedHistory = [...conversation, { role: "farmer", text: clean }];
    setConversation(updatedHistory);

    try {
      const res = await apiFetch("/api/kisanvaani/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: clean,
          dialect,
          currentSlots: accumulatedSlots,
          history: updatedHistory
        })
      });
      setAgentResponse(res);
      setAccumulatedSlots(res.slots || {});
      setConversation((prev) => [...prev, { role: "agent", text: res.reply, intent: res.intent }]);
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
      setAgentResponse({ ok: false, reply: err.message || "Could not reach KisanVaani agent." });
    } finally {
      setAgentLoading(false);
    }
  };

  const startListening = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert("Browser SpeechRecognition is not supported here. Try typing or clicking a sample prompt below.");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "hi-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);

    rec.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript || "";
      setTranscript(spoken);
      setListening(false);
      runAgent(spoken);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  const loadMandi = async (c = mandiCrop, d = mandiDistrict, q = mandiQty) => {
    setMandiLoading(true);
    try {
      const data = await apiFetch(
        `/api/kisanvaani/mandi?crop=${encodeURIComponent(c)}&district=${encodeURIComponent(d)}&quantity=${encodeURIComponent(q)}`
      );
      setMandiData(data);
    } catch (_err) {
      setMandiData(null);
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
      const fd = new FormData();
      fd.append("image", leafFile);
      const data = await apiFetch("/api/predict", { method: "POST", body: fd });
      setTriageResult(data);
      const spoken = data.uncertain
        ? "Photo saaf nahi ba ya confidence 65% se kam ba. Kripya roshni mein dobara photo lein ya krishi visheshagya se salah lein."
        : `Pehchaan: ${data.disease}. Confidence ${Math.round((data.confidence || 0) * 100)} percent. ${data.recommendation || ""}`;
      speakText(spoken);
    } catch (err) {
      setTriageError(err.message || "Please login or ensure the Khety backend & ML service are running.");
    } finally {
      setTriageLoading(false);
    }
  };

  const handleEscalateExpert = async () => {
    try {
      const data = await apiFetch("/api/kisanvaani/escalate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          disease: triageResult?.disease || "Uncertain Leaf Condition",
          confidence: triageResult?.confidence || null,
          district: claimForm.district
        })
      });
      setEscalationTicket(data.escalation);
    } catch (_err) {
      // Ignore
    }
  };

  const handleSaveClaim = async (e) => {
    e.preventDefault();
    setClaimError("");
    setClaimSubmitting(true);
    try {
      const data = await apiFetch("/api/kisanvaani/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...claimForm,
          dialect,
          farmerVerified,
          mlDiagnosis: triageResult?.disease || "",
          mlConfidence: triageResult?.confidence || null
        })
      });
      setSavedClaim(data.claim);
      speakText(`Aapka PMFBY draft taiyaar ho gaya hai. Tracking ID ${data.claim.trackingId}.`);
    } catch (err) {
      setClaimError(err.message);
    } finally {
      setClaimSubmitting(false);
    }
  };

  const handleLookupClaim = async () => {
    if (!lookupId.trim()) return;
    try {
      const data = await apiFetch(`/api/kisanvaani/claims/${encodeURIComponent(lookupId.trim())}`);
      setLookupResult(data.claim);
    } catch (err) {
      setLookupResult({ error: err.message });
    }
  };

  const downloadDraftPdf = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const doc = new jsPDF();
    doc.setFillColor(27, 67, 50);
    doc.rect(0, 0, 210, 34, "F");
    doc.setFillColor(217, 119, 6);
    doc.rect(0, 34, 210, 3, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text("KisanVaani — PMFBY Draft Claim Summary", 14, 16);
    doc.setFontSize(10);
    doc.text("Voice-Assisted Preparation Draft (Internal KV-UP Tracking • Not Direct Govt Submission)", 14, 26);

    doc.setTextColor(19, 42, 19);
    doc.setFontSize(12);
    const lines = [
      `Internal KisanVaani Tracking ID: ${c.trackingId}`,
      `Farmer Name: ${c.farmerName}`,
      `District / State: ${c.district}, Uttar Pradesh`,
      `Khasra / Land Area: ${c.khasraNumber} (${c.areaLabel})`,
      `Crop Type: ${c.cropType}`,
      `Estimated Crop Loss: ${c.lossPercentage}%`,
      `ML Leaf Evidence: ${c.mlDiagnosis ? `${c.mlDiagnosis} (${Math.round((c.mlConfidence || 0) * 100)}%)` : "Voice-reported"}`,
      `Farmer Verified: ${farmerVerified ? "Yes (Confirmed by Farmer)" : "Pending"}`,
      `Status: ${c.status || "Draft Prepared"}`
    ];
    lines.forEach((line, idx) => doc.text(line, 14, 52 + idx * 11));
    doc.save(`${c.trackingId}_PMFBY_Draft.pdf`);
  };

  const shareOnWhatsApp = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const msg = encodeURIComponent(
      `KisanVaani PMFBY Draft\nTracking ID: ${c.trackingId}\nFarmer: ${c.farmerName}\nDistrict: ${c.district}, UP\nKhasra: ${c.khasraNumber} (${c.areaLabel})\nCrop: ${c.cropType} (${c.lossPercentage}% loss)`
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener,noreferrer");
  };

  const bestMandi = mandiData?.comparisons?.[0];
  const localMandi =
    mandiData?.comparisons?.find((r) => r.district.toLowerCase() === mandiDistrict.toLowerCase()) ||
    mandiData?.comparisons?.[mandiData.comparisons.length - 1];

  return (
    <div className="min-h-screen bg-[#F4F9F2] px-4 py-8 text-[#132A13]">
      <div className="mx-auto max-w-6xl">
        {/* Hero Header */}
        <div className="mb-6 rounded-2xl border border-[#B7E4C7] bg-gradient-to-r from-[#1B4332] to-[#2D6A4F] p-6 text-white shadow-lg">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <span className="inline-block rounded-full border border-[#F59E0B] bg-[#78350F]/70 px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#FEF3C7]">
                Hack Uttar Pradesh 2026 • AI for Bharat &amp; Vernacular Tech
              </span>
              <h1 className="mt-2 text-3xl font-extrabold tracking-tight">
                KisanVaani <span className="text-[#FDE68A]">| किसानवाणी</span>
              </h1>
              <p className="mt-1 text-sm text-[#D8F3DC]">
                “One voice conversation. Four agricultural actions. Zero complicated forms.”
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold uppercase tracking-wider text-[#B7E4C7]">
                Select UP Dialect (Proposed ASR/TTS)
              </label>
              <select
                value={dialect}
                onChange={(e) => setDialect(e.target.value)}
                className="rounded-xl border border-[#52B788] bg-[#122E22] px-4 py-2 text-sm font-semibold text-white focus:outline-none"
              >
                {DIALECTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 4-Workflow Tabs */}
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["boliye", "1. Boliye (Voice Hub)", "Proposed Dialect Agent"],
            ["triage", "2. Fasal Rog Jaanch", "Live 15-Class CNN"],
            ["mandi", "3. Mandi Bhav", "Simulated UP Arbitrage"],
            ["bima", "4. Fasal Bima (PMFBY)", "Draft PDF + KV-UP ID"]
          ].map(([id, title, sub]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`rounded-xl border p-3 text-left transition ${
                activeTab === id
                  ? "border-[#1B4332] bg-[#1B4332] text-white shadow-md"
                  : "border-[#B7E4C7] bg-white text-[#1B4332] hover:bg-[#E8F5E9]"
              }`}
            >
              <div className="text-sm font-extrabold">{title}</div>
              <div className={`text-xs ${activeTab === id ? "text-[#D8F3DC]" : "text-[#40916C]"}`}>{sub}</div>
            </button>
          ))}
        </div>

        {/* TAB 1: BOLIYE DIALECT VOICE HUB */}
        {activeTab === "boliye" && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#B7E4C7] bg-white p-6 text-center shadow-sm">
              <span className="rounded-full bg-[#D8F3DC] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#1B4332]">
                Zero-Typing Dialect Voice Agent
              </span>
              <p className="mt-3 text-lg font-extrabold text-[#1B4332]">{currentDialectObj.greeting}</p>
              <p className="text-sm font-semibold text-[#40916C]">{currentDialectObj.hindiGreeting}</p>

              <button
                type="button"
                onClick={startListening}
                className={`my-5 flex h-36 w-36 flex-col items-center justify-center rounded-full border-4 font-extrabold text-white shadow-xl transition ${
                  listening
                    ? "animate-pulse border-[#F59E0B] bg-[#D97706]"
                    : "border-[#74C69D] bg-gradient-to-br from-[#1B4332] to-[#2D6A4F] hover:scale-105"
                }`}
              >
                <span className="text-3xl">🎙️</span>
                <span className="mt-1 text-base">{listening ? "LISTENING..." : "BOLIYE"}</span>
                <span className="text-[11px] font-normal text-[#D8F3DC]">Tap to Speak</span>
              </button>

              <div className="w-full">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                    placeholder="Or type / test a dialect phrase..."
                    className="w-full rounded-xl border border-[#B7E4C7] px-3 py-2 text-sm focus:border-[#1B4332] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => runAgent()}
                    disabled={agentLoading}
                    className="rounded-xl bg-[#1B4332] px-4 py-2 text-sm font-bold text-white hover:bg-[#2D6A4F] disabled:opacity-50"
                  >
                    {agentLoading ? "..." : "Ask"}
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {SAMPLE_PROMPTS.map((sp) => (
                    <button
                      key={sp.label}
                      type="button"
                      onClick={() => {
                        setTranscript(sp.text);
                        runAgent(sp.text);
                      }}
                      className="rounded-full border border-[#F59E0B] bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E] hover:bg-[#FDE68A]"
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Actions matching Wireframe 1 */}
              <div className="mt-5 grid w-full grid-cols-3 gap-2">
                {[
                  ["triage", "📷", "Fasal Check"],
                  ["mandi", "🌾", "Mandi Bhav"],
                  ["bima", "📄", "Bima Claim"]
                ].map(([tabId, ico, lbl]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveTab(tabId)}
                    className="rounded-xl border border-[#B7E4C7] bg-[#F4F9F2] p-2.5 text-center text-xs font-bold text-[#1B4332] hover:bg-[#D8F3DC]"
                  >
                    <span className="block text-lg">{ico}</span>
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-extrabold text-[#1B4332]">Multi-Turn Agent Conversation</h2>
                  {conversation.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setConversation([]);
                        setAgentResponse(null);
                        setAccumulatedSlots({});
                      }}
                      className="text-xs font-bold text-[#40916C] hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {conversation.length > 0 ? (
                  <div className="mt-4 max-h-72 space-y-2.5 overflow-y-auto pr-1">
                    {conversation.map((msg, i) => (
                      <div
                        key={i}
                        className={`rounded-xl p-3 text-sm ${
                          msg.role === "farmer"
                            ? "ml-6 border border-[#B7E4C7] bg-[#F4F9F2] text-[#132A13]"
                            : "mr-6 bg-[#1B4332] text-white"
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase opacity-75">
                          <span>{msg.role === "farmer" ? `Farmer (${dialect})` : "KisanVaani Agent"}</span>
                          {msg.intent && <span>Intent: {msg.intent}</span>}
                        </div>
                        <p>{msg.text}</p>
                        {msg.role === "agent" && (
                          <button
                            type="button"
                            onClick={() => speakText(msg.text)}
                            className="mt-2 rounded bg-white/15 px-2.5 py-0.5 text-[11px] font-bold hover:bg-white/25"
                          >
                            🔊 Replay Voice
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-8 rounded-xl border border-dashed border-[#B7E4C7] p-6 text-center text-sm text-[#40916C]">
                    Tap <strong>BOLIYE</strong> or click a sample prompt to start a multi-turn dialect conversation. Slots (District, Khasra, Crop) accumulate automatically across turns.
                  </div>
                )}

                {Object.keys(accumulatedSlots).length > 0 && (
                  <div className="mt-4 rounded-xl border border-[#F59E0B] bg-[#FFFBEB] p-3 text-xs">
                    <strong className="text-[#92400E]">Extracted Workflow Slots:</strong>{" "}
                    <code className="text-[#132A13]">{JSON.stringify(accumulatedSlots)}</code>
                  </div>
                )}
              </div>

              {agentResponse?.recommendedTab && agentResponse.recommendedTab !== "boliye" && (
                <button
                  type="button"
                  onClick={() => setActiveTab(agentResponse.recommendedTab)}
                  className="mt-4 w-full rounded-xl bg-[#D97706] py-2.5 text-sm font-bold text-white hover:bg-[#B45309]"
                >
                  Open Recommended Workflow ({agentResponse.recommendedTab.toUpperCase()}) →
                </button>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: FASAL ROG JAANCH (LIVE 15-CLASS CNN) */}
        {activeTab === "triage" && (
          <div className="rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-extrabold text-[#1B4332]">Fasal Rog Jaanch (Live Khety CNN)</h2>
                <p className="text-xs text-[#40916C]">
                  Supports 15 live classes across Pepper (2), Potato (3), and Tomato (10) with ≥65% confidence &amp; ≥20% margin safety gate. Wheat &amp; Paddy expansion proposed.
                </p>
              </div>
              <span className="rounded-full bg-[#D8F3DC] px-3 py-1 text-xs font-bold text-[#1B4332]">
                LIVE ML ENDPOINT: /api/predict
              </span>
            </div>

            <div className="mt-5 grid gap-6 md:grid-cols-2">
              <div>
                <label className="block text-sm font-bold text-[#1B4332]">Upload Affected Leaf Photo</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLeafSelect}
                  className="mt-2 block w-full rounded-xl border border-[#B7E4C7] p-2 text-sm"
                />
                {leafPreview && (
                  <img
                    src={leafPreview}
                    alt="Leaf preview"
                    className="mt-4 h-56 w-full rounded-xl border border-[#B7E4C7] object-cover"
                  />
                )}
                <button
                  type="button"
                  onClick={runLiveCnnTriage}
                  disabled={!leafFile || triageLoading}
                  className="mt-4 w-full rounded-xl bg-[#1B4332] py-3 text-sm font-bold text-white hover:bg-[#2D6A4F] disabled:opacity-50"
                >
                  {triageLoading ? "Analyzing with khety-ml CNN..." : "Run Live Crop Disease Scan"}
                </button>
                {triageError && (
                  <p className="mt-2 rounded-lg bg-[#FEF3C7] p-2 text-xs font-semibold text-[#92400E]">
                    {triageError}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[#B7E4C7] bg-[#F4F9F2] p-5">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#2D6A4F]">
                  CNN Diagnosis &amp; Safety Gate
                </h3>
                {triageResult ? (
                  <div className="mt-3 space-y-3">
                    <div className="text-2xl font-extrabold text-[#1B4332]">{triageResult.disease}</div>
                    <div>
                      <div className="flex justify-between text-xs font-bold text-[#2D6A4F]">
                        <span>Confidence Score</span>
                        <span>{Math.round((triageResult.confidence || 0) * 100)}%</span>
                      </div>
                      <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#D8F3DC]">
                        <div
                          className="h-full bg-[#2D6A4F]"
                          style={{ width: `${Math.min(100, Math.round((triageResult.confidence || 0) * 100))}%` }}
                        />
                      </div>
                      <span className="mt-2 inline-block rounded bg-[#D8F3DC] px-2.5 py-1 text-[11px] font-bold text-[#1B4332]">
                        {triageResult.uncertain
                          ? "⚠ Below Safety Gate — Please Retake Photo or Escalate"
                          : "✓ Safety Gate Passed (≥65% Conf & ≥20% Top-2 Margin)"}
                      </span>
                    </div>
                    {triageResult.recommendation && (
                      <div className="rounded-xl bg-[#1B4332] p-4 text-sm text-white">
                        {triageResult.recommendation}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab("bima")}
                        className="rounded-xl bg-[#D97706] px-4 py-2 text-xs font-bold text-white"
                      >
                        Attach to PMFBY Claim →
                      </button>
                      <button
                        type="button"
                        onClick={handleEscalateExpert}
                        className="rounded-xl border border-[#1B4332] bg-white px-4 py-2 text-xs font-bold text-[#1B4332]"
                      >
                        Escalate to Agri Expert
                      </button>
                    </div>
                    {escalationTicket && (
                      <div className="rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-2.5 text-xs font-semibold text-[#92400E]">
                        Expert Escalation Logged: <strong>{escalationTicket.ticketId}</strong> — {escalationTicket.status}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-[#40916C]">
                    Upload a Pepper, Potato, or Tomato leaf image to run the live TensorFlow CNN model. Uncertain or severe cases can be escalated to agricultural experts.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: MANDI BHAV (TRANSPORT-ADJUSTED ARBITRAGE) */}
        {activeTab === "mandi" && (
          <div className="rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-extrabold text-[#1B4332]">UP Mandi Bhav &amp; Transport Arbitrage</h2>
                <p className="text-xs font-semibold text-[#92400E]">
                  Proposed Capability • Illustrative Simulated Reference Rates (Not Live Agmarknet Feed)
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={mandiCrop}
                  onChange={(e) => {
                    setMandiCrop(e.target.value);
                    loadMandi(e.target.value, mandiDistrict, mandiQty);
                  }}
                  className="rounded-lg border border-[#B7E4C7] px-3 py-1.5 text-sm font-bold"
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
                  className="rounded-lg border border-[#B7E4C7] px-3 py-1.5 text-sm font-bold"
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
                    const q = Number(e.target.value) || 1;
                    setMandiQty(q);
                    loadMandi(mandiCrop, mandiDistrict, q);
                  }}
                  className="w-24 rounded-lg border border-[#B7E4C7] px-3 py-1.5 text-sm font-bold"
                />
              </div>
            </div>

            {mandiLoading ? (
              <p className="mt-6 text-sm text-[#40916C]">Calculating net realization...</p>
            ) : mandiData ? (
              <>
                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  {mandiData.comparisons.map((row, idx) => (
                    <div
                      key={row.mandi}
                      className={`rounded-xl border p-4 ${
                        idx === 0 ? "border-2 border-[#D97706] bg-[#FFFBEB]" : "border-[#B7E4C7] bg-[#F4F9F2]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-base font-extrabold text-[#1B4332]">
                          {row.mandi} ({row.distanceKm} km)
                        </span>
                        {idx === 0 && (
                          <span className="rounded-full bg-[#D97706] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                            ★ BEST NET PROFIT
                          </span>
                        )}
                      </div>
                      <div className="mt-2 text-xs text-[#374151]">
                        Mandi Rate: ₹{row.ratePerQuintal}/q • Transport: -₹{row.transportPerQuintal}/q
                      </div>
                      <div className="mt-2 flex items-baseline justify-between">
                        <span className="text-xl font-extrabold text-[#1B4332]">Net: ₹{row.netPerQuintal}/q</span>
                        <span className="text-xs font-bold text-[#2D6A4F]">
                          Total ({mandiData.quantityQuintal} Qtl): ₹{row.totalNetRevenue}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {bestMandi && localMandi && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F59E0B] bg-[#FEF3C7] p-4">
                    <div className="text-sm font-bold text-[#92400E]">
                      {mandiData.quantityQuintal} Quintal × (₹{bestMandi.netPerQuintal} − ₹{localMandi.netPerQuintal}) ={" "}
                      <strong>+₹{mandiData.extraProfitTotal} extra net profit</strong> at {bestMandi.mandi}
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate("/sell")}
                      className="rounded-xl bg-[#1B4332] px-4 py-2 text-xs font-bold text-white hover:bg-[#2D6A4F]"
                    >
                      🛒 List Directly on Khety Marketplace →
                    </button>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* TAB 4: FASAL BIMA (PMFBY DRAFT PDF + KV-UP ID + TRACKING) */}
        {activeTab === "bima" && (
          <div className="grid gap-6 md:grid-cols-2">
            <form onSubmit={handleSaveClaim} className="rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
              <h2 className="text-xl font-extrabold text-[#1B4332]">Fasal Bima — Voice-Assisted PMFBY Draft</h2>
              <p className="text-xs text-[#92400E]">
                Proposed Workflow: Prepares a draft PDF with an internal KV-UP tracking ID (not direct government portal submission).
              </p>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {[
                  ["farmerName", "Farmer Name"],
                  ["district", "UP District"],
                  ["khasraNumber", "Khasra Number"],
                  ["areaLabel", "Land Area"],
                  ["cropType", "Crop Type"]
                ].map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-xs font-bold text-[#2D6A4F]">{label}</label>
                    <input
                      type="text"
                      value={claimForm[field]}
                      onChange={(e) => setClaimForm({ ...claimForm, [field]: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-[#B7E4C7] px-3 py-2 text-sm"
                      required
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-xs font-bold text-[#2D6A4F]">Estimated Loss (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={claimForm.lossPercentage}
                    onChange={(e) => setClaimForm({ ...claimForm, lossPercentage: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-[#B7E4C7] px-3 py-2 text-sm"
                    required
                  />
                </div>
              </div>

              <label className="mt-4 flex items-start gap-2 rounded-xl border border-[#B7E4C7] bg-[#F4F9F2] p-3 text-xs font-semibold text-[#1B4332]">
                <input
                  type="checkbox"
                  checked={farmerVerified}
                  onChange={(e) => setFarmerVerified(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm that the above farmer, Khasra, and crop details have been verified before generating the draft PDF.
                </span>
              </label>

              {claimError && <p className="mt-2 text-xs font-bold text-red-600">{claimError}</p>}

              <button
                type="submit"
                disabled={claimSubmitting}
                className="mt-4 w-full rounded-xl bg-[#1B4332] py-3 text-sm font-bold text-white hover:bg-[#2D6A4F] disabled:opacity-50"
              >
                {claimSubmitting ? "Generating Draft ID..." : "Verify & Generate Internal KV-UP Tracking ID"}
              </button>
            </form>

            <div className="flex flex-col justify-between rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
              <div>
                <h3 className="text-lg font-extrabold text-[#1B4332]">Draft Summary, Lookup &amp; Export</h3>
                <div className="mt-4 rounded-xl bg-[#1B4332] p-4 text-center text-white">
                  <div className="text-xs uppercase tracking-wider text-[#B7E4C7]">
                    Internal KisanVaani Tracking ID
                  </div>
                  <div className="mt-1 text-2xl font-extrabold text-[#74C69D]">
                    {savedClaim?.trackingId || "KV-UP-2026-PREVIEW"}
                  </div>
                  <div className="mt-1 text-[11px] text-[#D8F3DC]">
                    {savedClaim?.status || "Verify form details to persist draft record"}
                  </div>
                </div>

                {/* Track Existing Draft ID */}
                <div className="mt-4 rounded-xl border border-[#B7E4C7] bg-[#F4F9F2] p-3">
                  <label className="block text-xs font-bold text-[#1B4332]">Track Existing Draft ID</label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      type="text"
                      value={lookupId}
                      onChange={(e) => setLookupId(e.target.value)}
                      placeholder="e.g. KV-UP-2026-992"
                      className="w-full rounded-lg border border-[#B7E4C7] bg-white px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleLookupClaim}
                      className="rounded-lg bg-[#2D6A4F] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Track
                    </button>
                  </div>
                  {lookupResult && (
                    <div className="mt-2 text-xs text-[#1B4332]">
                      {lookupResult.error ? (
                        <span className="text-red-600">{lookupResult.error}</span>
                      ) : (
                        <span>
                          <strong>{lookupResult.farmerName}</strong> ({lookupResult.district}) • {lookupResult.cropType} •{" "}
                          {lookupResult.status}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 space-y-2.5">
                <button
                  type="button"
                  onClick={downloadDraftPdf}
                  className="w-full rounded-xl bg-[#1B4332] py-3 text-sm font-bold text-white hover:bg-[#2D6A4F]"
                >
                  ⬇ Download PMFBY Draft PDF (jsPDF)
                </button>
                <button
                  type="button"
                  onClick={shareOnWhatsApp}
                  className="w-full rounded-xl bg-[#D97706] py-3 text-sm font-bold text-white hover:bg-[#B45309]"
                >
                  📲 Share Draft Summary on WhatsApp
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
