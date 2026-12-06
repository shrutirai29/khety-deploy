import { useEffect, useState } from "react";
import { jsPDF } from "jspdf";
import { apiFetch } from "../lib/api";

const DIALECTS = [
  { id: "bhojpuri", label: "Bhojpuri (भोजपुरी)", greeting: "Namaste! Kahiye, ka madad kari?" },
  { id: "awadhi", label: "Awadhi (अवधी)", greeting: "Ram-Ram! Kahiye, ka sahayata kari?" },
  { id: "bundeli", label: "Bundeli (बुन्देली)", greeting: "Ram-Ram! Boliye, ka madad chahiye?" },
  { id: "braj", label: "Braj (ब्रज)", greeting: "Radhe-Radhe! Boliye, ka seva karein?" },
  { id: "hi", label: "Hindi (हिन्दी)", greeting: "Namaste! Kahiye, kya madad karein?" }
];

const SAMPLE_PROMPTS = [
  { label: "Leaf Disease (Bhojpuri)", text: "Hamar tamatar ke patti par daag aur peela pan ba, ka rog ba?" },
  { label: "Mandi Rate (Barabanki)", text: "Barabanki se Lucknow mandi mein 10 quintal gehu ka bhav batai" },
  { label: "PMFBY Draft (Voice)", text: "Barabanki Khasra 412, 2 bigha gehu nuksan ba, bima claim taiyaar kara" }
];

const UP_DISTRICTS = ["Barabanki", "Lucknow", "Varanasi", "Kanpur", "Gorakhpur"];
const MANDI_CROPS = ["Wheat", "Tomato", "Potato", "Paddy"];

export default function KisanVaani() {
  const [activeTab, setActiveTab] = useState("boliye");
  const [dialect, setDialect] = useState("bhojpuri");
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentResponse, setAgentResponse] = useState(null);

  // Crop Triage state (connects to existing Khety /api/predict)
  const [leafFile, setLeafFile] = useState(null);
  const [leafPreview, setLeafPreview] = useState("");
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageResult, setTriageResult] = useState(null);
  const [triageError, setTriageError] = useState("");

  // Mandi Arbitrage state
  const [mandiDistrict, setMandiDistrict] = useState("Barabanki");
  const [mandiCrop, setMandiCrop] = useState("Wheat");
  const [mandiQty, setMandiQty] = useState(10);
  const [mandiData, setMandiData] = useState(null);
  const [mandiLoading, setMandiLoading] = useState(false);

  // PMFBY Draft Form state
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
    try {
      const res = await apiFetch("/api/kisanvaani/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: clean, dialect })
      });
      setAgentResponse(res);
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
      setAgentResponse({
        ok: false,
        reply: err.message || "Could not reach KisanVaani agent."
      });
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
  };

  const runLiveCnnTriage = async () => {
    if (!leafFile) return;
    setTriageLoading(true);
    setTriageError("");
    try {
      const fd = new FormData();
      fd.append("image", leafFile);
      const data = await apiFetch("/api/predict", {
        method: "POST",
        body: fd
      });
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

  const downloadDraftPdf = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const doc = new jsPDF();
    doc.setFillColor(27, 67, 50);
    doc.rect(0, 0, 210, 32, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text("KisanVaani — PMFBY Draft Claim Summary", 14, 15);
    doc.setFontSize(10);
    doc.text("Voice-Assisted Preparation Draft (Not an Official Govt Submission Receipt)", 14, 24);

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
    lines.forEach((line, idx) => doc.text(line, 14, 48 + idx * 11));
    doc.save(`${c.trackingId}_PMFBY_Draft.pdf`);
  };

  const shareOnWhatsApp = () => {
    const c = savedClaim || { ...claimForm, trackingId: "KV-UP-2026-DRAFT" };
    const msg = encodeURIComponent(
      `KisanVaani PMFBY Draft\nTracking ID: ${c.trackingId}\nFarmer: ${c.farmerName}\nDistrict: ${c.district}, UP\nKhasra: ${c.khasraNumber} (${c.areaLabel})\nCrop: ${c.cropType} (${c.lossPercentage}% loss)`
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-screen bg-[#F4F9F2] px-4 py-8 text-[#132A13]">
      <div className="mx-auto max-w-6xl">
        {/* Hero Header */}
        <div className="mb-6 rounded-2xl border border-[#B7E4C7] bg-gradient-to-r from-[#1B4332] to-[#2D6A4F] p-6 text-white shadow-lg">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <span className="inline-block rounded-full border border-[#F59E0B] bg-[#78350F]/60 px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#FEF3C7]">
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
              <div className={`text-xs ${activeTab === id ? "text-[#D8F3DC]" : "text-[#40916C]"}`}>
                {sub}
              </div>
            </button>
          ))}
        </div>

        {/* TAB 1: BOLIYE DIALECT VOICE HUB */}
        {activeTab === "boliye" && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#B7E4C7] bg-white p-6 text-center shadow-sm">
              <p className="text-lg font-extrabold text-[#1B4332]">{currentDialectObj.greeting}</p>
              <p className="mt-1 text-xs font-semibold text-[#40916C]">
                Speak naturally in {currentDialectObj.label}
              </p>

              <button
                type="button"
                onClick={startListening}
                className={`my-6 flex h-36 w-36 flex-col items-center justify-center rounded-full border-4 font-extrabold text-white shadow-xl transition ${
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
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-[#B7E4C7] bg-white p-6 shadow-sm">
              <div>
                <h2 className="text-lg font-extrabold text-[#1B4332]">Agent Response &amp; Tool Routing</h2>
                <p className="text-xs text-[#40916C]">
                  Extracts intent &amp; slots (District, Khasra, Crop) and routes to the right workflow.
                </p>

                {agentResponse ? (
                  <div className="mt-4 space-y-3">
                    <div className="rounded-xl bg-[#1B4332] p-4 text-white">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#95D5B2]">
                        Spoken Reply ({agentResponse.dialect}) • {agentResponse.orchestrator}
                      </div>
                      <p className="mt-1 text-base font-medium leading-relaxed">{agentResponse.reply}</p>
                      <button
                        type="button"
                        onClick={() => speakText(agentResponse.reply)}
                        className="mt-3 rounded-lg bg-white/15 px-3 py-1 text-xs font-bold hover:bg-white/25"
                      >
                        🔊 Replay Voice
                      </button>
                    </div>

                    <div className="rounded-xl border border-[#B7E4C7] bg-[#F4F9F2] p-3 text-xs">
                      <div>
                        <strong>Detected Intent:</strong>{" "}
                        <span className="rounded bg-[#D8F3DC] px-2 py-0.5 font-bold text-[#1B4332]">
                          {agentResponse.intent}
                        </span>
                      </div>
                      {agentResponse.slots && Object.keys(agentResponse.slots).length > 0 && (
                        <div className="mt-2">
                          <strong>Extracted Slots:</strong>{" "}
                          <code className="text-[#1B4332]">{JSON.stringify(agentResponse.slots)}</code>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="mt-8 rounded-xl border border-dashed border-[#B7E4C7] p-6 text-center text-sm text-[#40916C]">
                    Tap <strong>BOLIYE</strong> or pick a sample dialect prompt to see intent detection, slot
                    extraction, and spoken reply.
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("triage")}
                  className="rounded-lg border border-[#2D6A4F] px-3 py-1.5 text-xs font-bold text-[#1B4332]"
                >
                  Open Crop Triage →
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("mandi")}
                  className="rounded-lg border border-[#D97706] px-3 py-1.5 text-xs font-bold text-[#92400E]"
                >
                  Open Mandi Bhav →
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("bima")}
                  className="rounded-lg border border-[#1B4332] bg-[#1B4332] px-3 py-1.5 text-xs font-bold text-white"
                >
                  Open Fasal Bima →
                </button>
              </div>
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
                    <div className="text-sm font-bold text-[#2D6A4F]">
                      Confidence: {Math.round((triageResult.confidence || 0) * 100)}%{" "}
                      {triageResult.uncertain && "(Below Safety Gate — Escalate to Expert)"}
                    </div>
                    {triageResult.recommendation && (
                      <div className="rounded-xl bg-[#1B4332] p-4 text-sm text-white">
                        {triageResult.recommendation}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab("bima")}
                      className="rounded-xl bg-[#D97706] px-4 py-2 text-xs font-bold text-white"
                    >
                      Attach to PMFBY Draft Claim →
                    </button>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-[#40916C]">
                    Upload a Pepper, Potato, or Tomato leaf image to run the live TensorFlow CNN model. Uncertain or severe cases escalate to agricultural experts.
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
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {mandiData.comparisons.map((row, idx) => (
                  <div
                    key={row.mandi}
                    className={`rounded-xl border p-4 ${
                      idx === 0
                        ? "border-2 border-[#D97706] bg-[#FFFBEB]"
                        : "border-[#B7E4C7] bg-[#F4F9F2]"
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
                      <span className="text-xl font-extrabold text-[#1B4332]">
                        Net: ₹{row.netPerQuintal}/q
                      </span>
                      <span className="text-xs font-bold text-[#2D6A4F]">
                        Total ({mandiData.quantityQuintal} Qtl): ₹{row.totalNetRevenue}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {/* TAB 4: FASAL BIMA (PMFBY DRAFT PDF + KV-UP ID) */}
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
                <h3 className="text-lg font-extrabold text-[#1B4332]">Draft Summary &amp; Export</h3>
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
              </div>

              <div className="mt-6 space-y-3">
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
