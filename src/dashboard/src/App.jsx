import { useState, useEffect, useRef } from "react";
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, Cell,
} from "recharts";
import "./index.css";

const S3_BASE   = process.env.REACT_APP_S3_BASE_URL || "";
const THRESHOLD = 250;
const GREEN_MAX = 150;


const WHITE_TEXT = "rgba(255,255,255,0.72)";



const REGION_LABELS = {
  "us-east-1":      "US East — Virginia",
  "us-east-2":      "US East — Ohio",
  "us-west-1":      "US West — N. California",
  "us-west-2":      "US West — Oregon",
  "eu-west-1":      "EU West — Ireland",
  "eu-west-2":      "EU West — London",
  "eu-central-1":   "EU Central — Frankfurt",
  "eu-north-1":     "EU North — Stockholm",
  "ap-southeast-1": "AP — Singapore",
  "ap-southeast-2": "AP — Sydney",
  "ap-south-1":     "AP — Mumbai",
  "ap-northeast-1": "AP — Tokyo",
  "ca-central-1":   "Canada Central",
  "sa-east-1":      "SA — São Paulo",
};

const TECH_STACK = [
  { layer: "Decision Engine",  name: "Python 3.13",       detail: "CarbonScheduler evaluates real-time grid intensity and returns DEPLOY_NOW, HOLD or OVERRIDE." },
  { layer: "Carbon Data",      name: "Electricity Maps",  detail: "REST API providing live gCO₂/kWh readings for every AWS region's power grid zone." },
  { layer: "Job Queue",        name: "AWS SQS",           detail: "Held deployments are pushed to an SQS queue and re-checked every 30 minutes by Lambda." },
  { layer: "Serverless Poller",name: "AWS Lambda",        detail: "EventBridge triggers Lambda on a schedule; it re-evaluates carbon and re-triggers GitHub Actions." },
  { layer: "CI / CD Gate",     name: "GitHub Actions",    detail: "A reusable composite action runs the scheduler before every deploy step in your workflow." },
  { layer: "Infrastructure",   name: "Terraform",         detail: "One terraform apply provisions SQS, Lambda, EventBridge, S3 and IAM roles end-to-end." },
  { layer: "Storage",          name: "AWS S3",            detail: "Every scheduling decision is persisted as a JSON record for audit, replay and dashboard use." },
  { layer: "Dashboard",        name: "React + Recharts",  detail: "This UI — reads carbon records from S3 and visualises intensity trends and CO₂ savings." },
];

const FLOW_STEPS = [
  { icon: "⚙", name: "Git Push" },
  { icon: "🔍", name: "Carbon\nCheck" },
  { icon: "✓",  name: "Green?\nDeploy" },
  { icon: "⏸",  name: "Dirty?\nQueue" },
  { icon: "🔄", name: "Lambda\nRe-polls" },
  { icon: "🚀", name: "Deploy\nWhen Clean" },
  { icon: "📦", name: "Log to S3" },
];

/* ── Helpers ─────────────────────────── */
function ciClass(ci) {
  if (ci < GREEN_MAX) return "ci-g";
  if (ci < THRESHOLD) return "ci-a";
  return "ci-r";
}

function ciColor(ci) {
  if (ci < GREEN_MAX) return "#6ee7b7";
  if (ci < THRESHOLD) return "#fbbf24";
  return "#f87171";
}

function fmtTime(ts) {
  return new Date(ts).toLocaleString("en-IN", {
    month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function fmtDay(ts) {
  return new Date(ts).toLocaleDateString("en-IN", { month: "short", day: "numeric" });
}

/* ── Animated counter ───────────────── */
function useCountUp(target, ms = 900) {
  const [v, setV] = useState(0);
  const r = useRef();
  useEffect(() => {
    const t0 = performance.now();
    function tick(now) {
      const p = Math.min((now - t0) / ms, 1);
      const e = 1 - Math.pow(1 - p, 4);
      setV(Math.round(target * e));
      if (p < 1) r.current = requestAnimationFrame(tick);
    }
    r.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(r.current);
  }, [target, ms]);
  return v;
}

/* ── Stat ───────────────────────────── */
function Stat({ label, value, unit, note, colour, delay }) {
  const v = useCountUp(typeof value === "number" ? Math.round(value) : 0);
  return (
    <div className={`stat ${colour} fu d${delay}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-num">
        {typeof value === "number" ? v : value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  );
}

/* ── Badge ──────────────────────────── */
function Badge({ d }) {
  if (d === "DEPLOY_NOW") return <span className="badge b-green">Deployed</span>;
  if (d === "HOLD")       return <span className="badge b-gold">Held</span>;
  return                         <span className="badge b-red">Override</span>;
}

/* ── Tooltips ───────────────────────── */
function CarbonTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const ci = payload[0].payload["Carbon"];
  return (
    <div style={{ background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.16)", borderRadius:8, padding:"10px 14px", fontFamily:"Inter,sans-serif", fontSize:12 }}>
      <div style={{ color:"rgba(255,255,255,0.72)", marginBottom:5, fontSize:11 }}>{label}</div>
      <div style={{ color: ciColor(ci), fontWeight:600, fontFamily:"IBM Plex Mono,monospace" }}>{ci} gCO₂/kWh</div>
    </div>
  );
}


function CO2Tip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background:"rgba(255,255,255,0.06)", border:"1px solid rgba(31,191,116,0.35)", borderRadius:8, padding:"10px 14px", fontFamily:"Inter,sans-serif", fontSize:12 }}>
      <div style={{ color:"rgba(255,255,255,0.72)", marginBottom:5, fontSize:11 }}>{label}</div>
      <div style={{ color:"#6ee7b7", fontWeight:600 }}>{payload[0].value} g CO₂ avoided</div>
    </div>
  );
}


/* ══════════════════════════════════════
   MAIN APP
══════════════════════════════════════ */
export default function App() {
  const [records,   setRecords]   = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState(null);

  const AXIS_TICK = WHITE_TEXT;

  const [region,    setRegion]    = useState("all");
  const [decision,  setDecision]  = useState("all");
  const [clock,     setClock]     = useState(new Date());
  
  // Tab control
  const [activeTab, setActiveTab] = useState("dashboard"); // "dashboard" | "simulator"

  // Simulator states
  const [simIntensity, setSimIntensity] = useState(320);
  const [simRegion, setSimRegion]       = useState("us-east-1");
  const [simJobType, setSimJobType]     = useState("deploy");
  const [simUrgency, setSimUrgency]     = useState(false);
  const [simLogs, setSimLogs]           = useState([]);
  const [simPipelineStep, setSimPipelineStep] = useState("idle"); // "idle", "push", "check", "decide", "held", "deploying", "success"
  const [heldJob, setHeldJob]           = useState(null);

  const logEndRef = useRef(null);

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    fetch(`${S3_BASE}/sample-data.json`)
      .then(r => r.json())
      .then(d => setRecords(d.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))))
      .catch(() => setError("Could not load carbon records."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [simLogs]);

  if (loading) return <div className="loader-screen"><div className="spinner" /><span>Loading…</span></div>;
  if (error)   return <div className="loader-screen" style={{ color:"#f59e0b" }}>{error}</div>;

  /* ── Derived ───────────────────────── */
  const allRegions  = ["all", ...new Set(records.map(r => r.aws_region))];
  const allDecisions= ["all", "DEPLOY_NOW", "HOLD", "OVERRIDE"];

  const rows = records.filter(r =>
    (region   === "all" || r.aws_region === region) &&
    (decision === "all" || r.decision   === decision)
  );

  const total      = rows.length;
  const deployed   = rows.filter(r => r.decision !== "HOLD").length;
  const held       = rows.filter(r => r.decision === "HOLD").length;
  const heldMin    = rows.reduce((s, r) => s + (r.held_minutes || 0), 0);
  const co2Saved   = rows.reduce((s, r) => r.decision === "HOLD" ? s + (r.estimated_co2_kg || 0) : s, 0);
  const avgCi      = total ? Math.round(rows.reduce((s, r) => s + r.carbon_intensity, 0) / total) : 0;
  const deployRate = total ? Math.round((deployed / total) * 100) : 0;

  const chartData  = rows.slice(-30).map(r => ({ time: fmtDay(r.timestamp), "Carbon": Math.round(r.carbon_intensity) }));

  const byDay = {};
  rows.forEach(r => {
    const d = fmtDay(r.timestamp);
    if (!byDay[d]) byDay[d] = 0;
    if (r.decision === "HOLD") byDay[d] += (r.estimated_co2_kg || 0);
  });
  const co2Data = Object.entries(byDay).map(([day, kg]) => ({ day, "CO₂ (g)": +(kg * 1000).toFixed(2) }));

  const clockStr = clock.toLocaleTimeString("en-IN", { hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false });

  const addLog = (msg) => {
    const time = new Date().toLocaleTimeString("en-IN", { hour12: false });
    setSimLogs(prev => [...prev, `[${time}] ${msg}`]);
  };

  const runPipeline = () => {
    if (simPipelineStep === "push" || simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying") return;
    
    setSimPipelineStep("push");
    setSimLogs([]);
    
    addLog("🚀 Git push detected on branch 'main'. Initiating GitHub Actions workflow...");

    setTimeout(() => {
      setSimPipelineStep("check");
      addLog(`🔍 Composite Action [carbon-gate] started. Target: ${simRegion} (${REGION_LABELS[simRegion] || simRegion}).`);
      addLog(`📡 Contacting Electricity Maps API to check carbon intensity...`);
    }, 1000);

    setTimeout(() => {
      addLog(`⚡ Grid carbon intensity response: ${simIntensity} gCO₂/kWh.`);
      addLog(`📊 Configured Gate Threshold: ${THRESHOLD} gCO₂/kWh.`);
    }, 2200);

    setTimeout(() => {
      setSimPipelineStep("decide");
      
      let finalDecision = "DEPLOY_NOW";
      let reason = "";

      if (simUrgency) {
        finalDecision = "OVERRIDE";
        reason = "Urgent hotfix flag set. Bypassing carbon scheduler check.";
      } else if (simJobType === "rollback") {
        finalDecision = "OVERRIDE";
        reason = "Rollback action detected. Deploying immediately for system reliability.";
      } else if (simIntensity >= THRESHOLD) {
        finalDecision = "HOLD";
        reason = `Carbon intensity of ${simIntensity} exceeds the threshold of ${THRESHOLD}.`;
      } else {
        reason = `Carbon intensity of ${simIntensity} is below threshold. OK to deploy.`;
      }

      addLog(`⚖️ Gate Decision: ${finalDecision}.`);
      addLog(`📝 Reason: ${reason}`);

      setTimeout(() => {
        if (finalDecision === "HOLD") {
          setSimPipelineStep("held");
          addLog("⏸️ Action: HOLD deployment.");
          addLog("📦 Serializing context and enqueuing job into AWS SQS...");
          addLog("📥 Enqueued in SQS queue: https://sqs.aws.amazonaws.com/carbon-scheduler-queue");
          addLog("⏳ Job suspended. Lambda poller will check grid status every 30 minutes.");
          setHeldJob({
            region: simRegion,
            intensity: simIntensity,
            jobType: simJobType,
            queuedAt: new Date().toISOString()
          });
        } else {
          setSimPipelineStep("deploying");
          addLog("🚀 Action: DEPLOY_NOW. Initializing deployment runner on target region...");
          
          setTimeout(() => {
            setSimPipelineStep("success");
            const energy = simJobType === "release" ? 0.003 : 0.002;
            const co2 = ((simIntensity * energy) / 1000).toFixed(5);
            addLog("✅ Deployment complete! Live traffic routed to target container.");
            addLog(`🍃 Carbon impact of this deployment: ${co2} kg CO₂.`);
          }, 1500);
        }
      }, 800);
    }, 3200);
  };

  const triggerCleanUp = () => {
    if (simPipelineStep !== "held" || !heldJob) return;

    const targetIntensity = 110;
    setSimIntensity(targetIntensity);
    
    addLog(`☀️ [SIMULATION] Grid carbon intensity dropped to ${targetIntensity} gCO₂/kWh.`);
    
    setTimeout(() => {
      addLog("🔄 AWS EventBridge triggered AWS Lambda poller...");
      addLog(`🔍 Poller checking SQS queue: 1 message found.`);
      addLog(`⚡ Querying Electricity Maps for region ${heldJob.region}: ${targetIntensity} gCO₂/kWh.`);
    }, 800);

    setTimeout(() => {
      addLog(`✅ Grid is now clean! ${targetIntensity} gCO₂/kWh < threshold (${THRESHOLD}).`);
      addLog("🔗 Triggering GitHub Actions rerun endpoint via API: api.github.com/repos/.../rerun");
      setSimPipelineStep("deploying");
    }, 2000);

    setTimeout(() => {
      setSimPipelineStep("success");
      const originalCO2 = (heldJob.intensity * 0.002) / 1000;
      const currentCO2 = (targetIntensity * 0.002) / 1000;
      const savedG = ((originalCO2 - currentCO2) * 1000).toFixed(2);
      
      addLog("🚀 Rerun workflow completed. Deployment active!");
      addLog(`🍃 Saved ${savedG} grams of CO₂ by waiting.`);
      setHeldJob(null);
    }, 3500);
  };

  const resetSimulator = () => {
    setSimIntensity(320);
    setSimRegion("us-east-1");
    setSimJobType("deploy");
    setSimUrgency(false);
    setSimLogs([]);
    setSimPipelineStep("idle");
    setHeldJob(null);
  };

  return (
    <div>
      {/* ── TOP BAR ───────────────────── */}
      <nav className="topbar">
        <div className="topbar-brand">Carbon-Aware Deployment Scheduler</div>
        <div className="topbar-right">
          <div className="live-indicator"><span className="live-dot" />Simulated Live</div>
          <div className="topbar-tag">{clockStr} IST</div>
          <div className="topbar-tag">Threshold {THRESHOLD} gCO₂/kWh</div>
        </div>
      </nav>

      <div className="page">
        {/* Navigation Tabs */}
        <div style={{ display: "flex", gap: 15, marginBottom: 30, borderBottom: "1px solid var(--border)", paddingBottom: 10, marginTop: 20 }}>
          <button 
            onClick={() => setActiveTab("dashboard")}
            style={{
              background: "none", border: "none", color: activeTab === "dashboard" ? "var(--green-lt)" : "var(--text-3)",
              fontSize: 15, fontWeight: 600, cursor: "pointer", padding: "10px 20px", borderBottom: activeTab === "dashboard" ? "2px solid var(--green-lt)" : "none",
              transition: "all 0.2s", outline: "none"
            }}
          >
            📊 Monitoring Dashboard
          </button>
          <button 
            onClick={() => setActiveTab("simulator")}
            style={{
              background: "none", border: "none", color: activeTab === "simulator" ? "var(--green-lt)" : "var(--text-3)",
              fontSize: 15, fontWeight: 600, cursor: "pointer", padding: "10px 20px", borderBottom: activeTab === "simulator" ? "2px solid var(--green-lt)" : "none",
              transition: "all 0.2s", outline: "none"
            }}
          >
            ⚡ Interactive Live Simulator
          </button>
        </div>

        {activeTab === "dashboard" ? (
          <div>
            {/* ══════════════════════════════
                SECTION 1 — PROJECT OVERVIEW
            ══════════════════════════════ */}
            <section className="hero fu" style={{ padding: "30px 0 60px" }}>
              <div className="hero-tag">◆ Project Overview</div>

              <h1 className="hero-title">
                Carbon-Aware<br /><span>Deployment Scheduler</span>
              </h1>

              <p className="hero-body">
                A production-ready system that automatically gates CI/CD deployments based on
                real-time electricity grid carbon intensity. When the power grid is running on
                dirty energy (coal, gas), deployments are queued and held. When the grid shifts
                to clean energy (wind, solar, hydro), they are automatically released and deployed.
                The result: the same software ships — just at the greenest possible moment.
              </p>

              {/* What it does */}
              <div className="section-label">What It Does</div>
              <div className="what-grid">
                <div className="what-card">
                  <div className="what-icon">🔍</div>
                  <div className="what-title">Reads Real-Time Carbon Data</div>
                  <div className="what-desc">
                    Queries the Electricity Maps API to get live gCO₂/kWh readings for the
                    power grid zone of your target AWS region — updated every hour.
                  </div>
                </div>
                <div className="what-card">
                  <div className="what-icon">⚖</div>
                  <div className="what-title">Makes a Deployment Decision</div>
                  <div className="what-desc">
                    Compares current carbon intensity against your configured threshold.
                    Returns DEPLOY_NOW when clean, HOLD when dirty, or OVERRIDE for
                    urgent rollbacks that can never wait.
                  </div>
                </div>
                <div className="what-card">
                  <div className="what-icon">🔄</div>
                  <div className="what-title">Auto-Releases When Grid Cleans Up</div>
                  <div className="what-desc">
                    Held jobs sit in an SQS queue. A Lambda function re-evaluates every
                    30 minutes and re-triggers your GitHub Actions workflow the moment
                    carbon drops below the threshold.
                  </div>
                </div>
                <div className="what-card">
                  <div className="what-icon">📊</div>
                  <div className="what-title">Tracks Every Decision</div>
                  <div className="what-desc">
                    Each scheduling decision is persisted to S3 as a structured JSON record —
                    carbon intensity, renewable %, decision, estimated CO₂, time held —
                    giving you a full audit trail.
                  </div>
                </div>
                <div className="what-card">
                  <div className="what-icon">🌍</div>
                  <div className="what-title">Covers 14 AWS Regions</div>
                  <div className="what-desc">
                    Maps every major AWS region to its real electrical grid zone:
                    PJM, CAISO, MISO, Ireland, UK, Germany, Sweden, Singapore,
                    Sydney, Mumbai, Tokyo, Ontario, São Paulo.
                  </div>
                </div>
                <div className="what-card">
                  <div className="what-icon">🔌</div>
                  <div className="what-title">Zero Lock-in</div>
                  <div className="what-desc">
                    Plugs into any GitHub Actions workflow with a single composite action step.
                    No agents to run, no always-on servers. Fully serverless on AWS.
                    Threshold is configurable via environment variable.
                  </div>
                </div>
              </div>

              {/* Tech Stack */}
              <div className="section-label" style={{ marginTop: 40 }}>Technology Stack</div>
              <div className="tech-grid">
                {TECH_STACK.map((t, i) => (
                  <div className="tech-card" key={i}>
                    <div className="tech-layer">{t.layer}</div>
                    <div className="tech-name">{t.name}</div>
                    <div className="tech-detail">{t.detail}</div>
                  </div>
                ))}
              </div>

              {/* Architecture Flow */}
              <div className="section-label" style={{ marginTop: 40 }}>How It Works — Request Flow</div>
              <div className="flow">
                {FLOW_STEPS.map((s, i) => (
                  <div key={i} style={{ display:"flex", alignItems:"center" }}>
                    <div className="flow-step">
                      <div className="flow-bubble">{s.icon}</div>
                      <div className="flow-name" style={{ whiteSpace:"pre" }}>{s.name}</div>
                    </div>
                    {i < FLOW_STEPS.length - 1 && <div className="flow-arrow" />}
                  </div>
                ))}
              </div>
            </section>

            {/* ══════════════════════════════
                SECTION 2 — LIVE METRICS
            ══════════════════════════════ */}
            <div className="section-label">Live Metrics</div>
            <div className="stats-row" style={{ marginBottom: 40 }}>
              <Stat delay={1} colour="s-gold"  label="Total Jobs"     value={total}                        unit=" jobs"     note={`across ${allRegions.length - 1} regions`} />
              <Stat delay={2} colour="s-green" label="Deployed"       value={deployed}                     unit=" jobs"     note={`${deployRate}% green-pass rate`} />
              <Stat delay={3} colour="s-gold"  label="Held for Grid"  value={held}                         unit=" jobs"     note="queued until carbon drops" />
              <Stat delay={4} colour="s-red"   label="Hold Duration"  value={heldMin}                      unit=" min"      note="total time deferred" />
              <Stat delay={5} colour="s-green" label="CO₂ Avoided"    value={+(co2Saved * 1000).toFixed(1)} unit=" g"      note="emissions prevented" />
              <Stat delay={6} colour="s-gold"  label="Avg Intensity"  value={avgCi}                        unit=" gCO₂/kWh" note={avgCi < THRESHOLD ? "within threshold" : "above threshold"} />
            </div>

            {/* ══════════════════════════════
                SECTION 3 — FILTERS
            ══════════════════════════════ */}
            <div className="section-label">Filter Deployments</div>
            <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:40 }}>
              <div className="filter-block">
                <div className="filter-label">Region</div>
                <div className="chips">
                  {allRegions.map(r => (
                    <button key={r} className={`chip ${region === r ? "active" : ""}`} onClick={() => setRegion(r)}>
                      {r === "all" ? "All Regions" : r}
                    </button>
                  ))}
                </div>
              </div>
              <div className="filter-block">
                <div className="filter-label">Decision</div>
                <div className="chips">
                  {allDecisions.map(d => (
                    <button key={d} className={`chip ${decision === d ? "active" : ""}`} onClick={() => setDecision(d)}>
                      {d === "all" ? "All" : d === "DEPLOY_NOW" ? "Deployed" : d === "HOLD" ? "Held" : "Override"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* ══════════════════════════════
                SECTION 4 — CARBON CHART
            ══════════════════════════════ */}
            <div className="section-label">Carbon Intensity — Last 30 Deployments</div>
            <div className="chart-panel" style={{ marginBottom:32 }}>
              <div className="chart-header">
                <div>
                  <div className="chart-title">Grid Carbon Intensity per Deployment</div>
                  <div className="chart-subtitle">gCO₂eq / kWh — coloured by outcome</div>
                </div>
                <div className="legend">
                  <div className="leg-item"><div className="leg-dot" style={{ background:"#6ee7b7" }} />Below {GREEN_MAX} — Clean</div>
                  <div className="leg-item"><div className="leg-dot" style={{ background:"#fbbf24" }} />{GREEN_MAX}–{THRESHOLD} — Acceptable</div>
                  <div className="leg-item"><div className="leg-dot" style={{ background:"#f59e0b" }} />Above {THRESHOLD} — Held</div>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={chartData} margin={{ top:4, right:12, bottom:0, left:0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke="rgba(255,255,255,0.04)" />
                  <XAxis dataKey="time" tick={{ fontSize:11, fill:AXIS_TICK }} axisLine={{ stroke:"rgba(255,255,255,0.06)" }} tickLine={false} />
                  <YAxis tick={{ fontSize:11, fill:AXIS_TICK }} axisLine={false} tickLine={false} unit=" g" />
                  <Tooltip content={<CarbonTip />} />
                  <ReferenceLine y={THRESHOLD} stroke="#f59e0b" strokeDasharray="6 3" strokeOpacity={0.6}
                    label={{ value:`Hold at ${THRESHOLD}`, position:"insideTopRight", fontSize:10, fill:"#fbbf24" }} />
                  <ReferenceLine y={GREEN_MAX}  stroke="#1fbf74" strokeDasharray="6 3" strokeOpacity={0.45}
                    label={{ value:`Very clean ${GREEN_MAX}`, position:"insideTopRight", fontSize:10, fill:"#6ee7b7" }} />
                  <Line type="monotone" dataKey="Carbon" stroke="rgba(255,255,255,0.72)" strokeWidth={1.5}
                    dot={({ payload, cx, cy }) => (
                      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={4}
                        fill={ciColor(payload["Carbon"])} stroke="#161614" strokeWidth={2} />
                    )}
                    activeDot={{ r:6, fill:"#fbbf24", stroke:"rgba(0,0,0,0.2)", strokeWidth:2 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* ══════════════════════════════
                SECTION 5 — CO2 CHART
            ══════════════════════════════ */}
            <div className="section-label">CO₂ Avoided — Emissions Deferred by Holding</div>
            <div className="chart-panel" style={{ marginBottom:32 }}>
              <div className="chart-header">
                <div>
                  <div className="chart-title">Grams of CO₂ prevented per day</div>
                  <div className="chart-subtitle">Cumulative emissions avoided by deferring dirty-grid deployments</div>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={co2Data} margin={{ top:4, right:12, bottom:0, left:0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke="rgba(255,255,255,0.04)" />
                  <XAxis dataKey="day" tick={{ fontSize:11, fill:AXIS_TICK }} axisLine={{ stroke:"rgba(255,255,255,0.06)" }} tickLine={false} />
                  <YAxis tick={{ fontSize:11, fill:AXIS_TICK }} axisLine={false} tickLine={false} unit="g" />
                  <Tooltip content={<CO2Tip />} />
                  <Bar dataKey="CO₂ (g)" radius={[4,4,0,0]} maxBarSize={44}>
                    {co2Data.map((_, i) => (
                      <Cell key={i} fill={i % 2 === 0 ? "#1fbf74" : "rgba(31,191,116,0.55)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* ══════════════════════════════
                SECTION 6 — TABLE
            ══════════════════════════════ */}
            <div className="section-label">Deployment Log — {rows.length} Records</div>
            <div className="tbl-wrap" style={{ marginBottom: 40 }}>
              <table>
                <thead>
                  <tr>
                    {["Timestamp","Region","Zone","Carbon (gCO₂/kWh)","Renewables","Decision","CO₂ (g)","Held (min)"].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...rows].reverse().slice(0, 20).map((r, i) => (
                    <tr key={i}>
                      <td style={{ fontFamily:"IBM Plex Mono,monospace", fontSize:11.5, color:"#5e5a54" }}>
                        {fmtTime(r.timestamp)}
                      </td>
                      <td>
                        <div style={{ fontWeight:500 }}>{REGION_LABELS[r.aws_region] || r.aws_region}</div>
                      </td>
                      <td style={{ fontFamily:"IBM Plex Mono,monospace", fontSize:11, color:"#3a3835" }}>
                        {r.zone}
                      </td>
                      <td>
                        <span className={ciClass(r.carbon_intensity)}>{r.carbon_intensity?.toFixed(0)}</span>
                      </td>
                      <td>
                        <div className="r-bar">
                          <div className="r-track">
                            <div className="r-fill" style={{ width:`${r.renewable_percentage}%` }} />
                          </div>
                          <span style={{ fontSize:12, color:"#9a9388" }}>{r.renewable_percentage?.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td><Badge d={r.decision} /></td>
                      <td style={{ fontFamily:"IBM Plex Mono,monospace", fontSize:12, color:"#5e5a54" }}>
                        {((r.estimated_co2_kg || 0) * 1000).toFixed(3)}
                      </td>
                      <td style={{ fontFamily:"IBM Plex Mono,monospace", fontSize:12, color: r.held_minutes > 0 ? "#fbbf24" : "rgba(255,255,255,0.6)" }}>
                        {r.held_minutes || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* ══════════════════════════════
              INTERACTIVE SIMULATOR PANEL
          ══════════════════════════════ */
          <div>
            <div className="hero fu" style={{ padding: "10px 0 40px", borderBottom: "1px solid var(--border)" }}>
              <div className="hero-tag">◆ Interactive Live Demo</div>
              <h2 className="hero-title" style={{ fontSize: 32, marginBottom: 15 }}>
                CI/CD Carbon Gate <span>Simulator</span>
              </h2>
              <p className="hero-body" style={{ fontSize: 14, marginBottom: 20 }}>
                Test the carbon gating pipeline. Drag the carbon slider to simulate green or dirty grid conditions.
                Click "Run Pipeline" to watch details move through SQS, Lambda, and GitHub APIs.
              </p>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "400px 1fr", gap: 30, marginTop: 30, alignItems: "start" }}>
              {/* Controls Column */}
              <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 24 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                  🕹️ Pipeline Controls
                </h3>

                {/* Slider */}
                <div style={{ marginBottom: 25 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <span style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 500 }}>Grid Carbon Intensity</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: ciColor(simIntensity) }}>
                      {simIntensity} gCO₂/kWh
                    </span>
                  </div>
                  <input 
                    type="range" 
                    min="50" 
                    max="600" 
                    value={simIntensity}
                    onChange={(e) => setSimIntensity(parseInt(e.target.value))}
                    disabled={simPipelineStep === "push" || simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying"}
                    style={{ width: "100%", height: 6, borderRadius: 3, outline: "none", cursor: "pointer", accentColor: ciColor(simIntensity) }}
                  />
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 10, color: "var(--text-4)" }}>
                    <span>50 (Very Green)</span>
                    <span>250 (Threshold)</span>
                    <span>600 (Dirty)</span>
                  </div>
                </div>

                {/* Region */}
                <div style={{ marginBottom: 20 }}>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-3)", marginBottom: 6, fontWeight: 500 }}>Target Cloud Region</label>
                  <select 
                    value={simRegion}
                    onChange={(e) => setSimRegion(e.target.value)}
                    disabled={simPipelineStep !== "idle" && simPipelineStep !== "success" && simPipelineStep !== "held"}
                    style={{ width: "100%", padding: "10px", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", outline: "none" }}
                  >
                    <option value="us-east-1">US East (Virginia) — Zone: US-MIDA-PJM</option>
                    <option value="us-west-2">US West (Oregon) — Zone: US-NW-PACW</option>
                    <option value="eu-central-1">EU Central (Germany) — Zone: DE</option>
                    <option value="ap-south-1">Asia Pacific (Mumbai) — Zone: IN-SO</option>
                    <option value="ap-southeast-1">Asia Pacific (Singapore) — Zone: SG</option>
                  </select>
                </div>

                {/* Job Type */}
                <div style={{ marginBottom: 20 }}>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-3)", marginBottom: 6, fontWeight: 500 }}>CI/CD Workload Type</label>
                  <select 
                    value={simJobType}
                    onChange={(e) => setSimJobType(e.target.value)}
                    disabled={simPipelineStep !== "idle" && simPipelineStep !== "success" && simPipelineStep !== "held"}
                    style={{ width: "100%", padding: "10px", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", outline: "none" }}
                  >
                    <option value="deploy"> ECS / EC2 Deployment (Medium Load)</option>
                    <option value="release"> Full Release Build (High Load)</option>
                    <option value="rollback"> System Rollback (Always Deploys)</option>
                    <option value="smoke-test"> Automated Smoke Test (Low Load)</option>
                  </select>
                </div>

                {/* Overrides */}
                <div style={{ marginBottom: 25, display: "flex", alignItems: "center", gap: 8 }}>
                  <input 
                    type="checkbox" 
                    id="urgency"
                    checked={simUrgency}
                    onChange={(e) => setSimUrgency(e.target.checked)}
                    disabled={simPipelineStep !== "idle" && simPipelineStep !== "success" && simPipelineStep !== "held"}
                    style={{ width: 15, height: 15, accentColor: "var(--orange-lt)" }}
                  />
                  <label htmlFor="urgency" style={{ fontSize: 12, color: "var(--text-2)", cursor: "pointer", fontWeight: 500 }}>
                    🚨 Set Urgency Override Flag (Hotfix)
                  </label>
                </div>

                {/* Action Buttons */}
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <button 
                    onClick={runPipeline}
                    disabled={simPipelineStep === "push" || simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying"}
                    style={{
                      width: "100%", padding: "12px", background: "var(--green)", border: "none", borderRadius: 8,
                      color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer", transition: "opacity 0.2s",
                      opacity: (simPipelineStep === "push" || simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying") ? 0.4 : 1
                    }}
                  >
                    🚀 Trigger Pipeline Run
                  </button>

                  {simPipelineStep === "held" && (
                    <button 
                      onClick={triggerCleanUp}
                      style={{
                        width: "100%", padding: "12px", background: "var(--orange)", border: "none", borderRadius: 8,
                        color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer", animation: "pulse 1.5s infinite"
                      }}
                    >
                      ☀️ Simulate Grid Clean-up
                    </button>
                  )}

                  <button 
                    onClick={resetSimulator}
                    style={{
                      width: "100%", padding: "10px", background: "none", border: "1px solid var(--border)", borderRadius: 8,
                      color: "var(--text-2)", fontWeight: 600, fontSize: 13, cursor: "pointer"
                    }}
                  >
                    🔄 Reset Simulator
                  </button>
                </div>
              </div>

              {/* Visualizer & Logs Column */}
              <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
                {/* Visual Architecture Flow */}
                <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 24 }}>
                  <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 20, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                    📦 Pipeline Architecture Visualizer
                  </h3>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", position: "relative", padding: "10px 0" }}>
                    
                    {/* Node 1: Workstation */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 80, zIndex: 2 }}>
                      <div style={{
                        width: 50, height: 50, borderRadius: 12, background: simPipelineStep === "push" ? "var(--orange-dim)" : "var(--card)",
                        border: `1px solid ${simPipelineStep === "push" ? "var(--orange-lt)" : "var(--border)"}`,
                        display: "flex", alignItems: "center", fontSize: 22, justifyContent: "center",
                        boxShadow: simPipelineStep === "push" ? "0 0 15px var(--orange-bd)" : "none"
                      }}>
                        💻
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, marginTop: 8, color: simPipelineStep === "push" ? "var(--orange-lt)" : "var(--text-3)" }}>
                        Git Push
                      </span>
                    </div>

                    {/* Arrow 1 */}
                    <div style={{
                      flex: 1, height: 2, background: simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying" || simPipelineStep === "held" || simPipelineStep === "success" ? "var(--green)" : "var(--border)",
                      position: "relative", bottom: 10
                    }}>
                      <div style={{
                        position: "absolute", right: 0, top: -4, width: 0, height: 0,
                        borderLeft: `8px solid ${simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "deploying" || simPipelineStep === "held" || simPipelineStep === "success" ? "var(--green)" : "var(--border)"}`,
                        borderTop: "5px solid transparent", borderBottom: "5px solid transparent"
                      }} />
                    </div>

                    {/* Node 2: Github Actions Gate */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 90, zIndex: 2 }}>
                      <div style={{
                        width: 50, height: 50, borderRadius: 12, 
                        background: (simPipelineStep === "check" || simPipelineStep === "decide") ? "var(--orange-dim)" : (simPipelineStep === "held" ? "var(--orange-dim)" : (simPipelineStep === "deploying" || simPipelineStep === "success" ? "var(--green-dim)" : "var(--card)")),
                        border: `1px solid ${(simPipelineStep === "check" || simPipelineStep === "decide" || simPipelineStep === "held") ? "var(--orange-lt)" : (simPipelineStep === "deploying" || simPipelineStep === "success" ? "var(--green)" : "var(--border)")}`,
                        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22,
                        boxShadow: (simPipelineStep === "check" || simPipelineStep === "decide") ? "0 0 15px var(--orange-bd)" : "none"
                      }}>
                        🛡️
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, marginTop: 8, color: (simPipelineStep === "check" || simPipelineStep === "decide") ? "var(--orange-lt)" : "var(--text-3)", textAlign: "center" }}>
                        Carbon Gate
                      </span>
                    </div>

                    {/* Arrow 2 (Splits to Held/SQS or Target) */}
                    <div style={{
                      flex: 1, height: 2, 
                      background: simPipelineStep === "held" ? "var(--orange)" : (simPipelineStep === "deploying" || simPipelineStep === "success" ? "var(--green)" : "var(--border)"),
                      position: "relative", bottom: 10
                    }}>
                      <div style={{
                        position: "absolute", right: 0, top: -4, width: 0, height: 0,
                        borderLeft: `8px solid ${simPipelineStep === "held" ? "var(--orange)" : (simPipelineStep === "deploying" || simPipelineStep === "success" ? "var(--green)" : "var(--border)")}`,
                        borderTop: "5px solid transparent", borderBottom: "5px solid transparent"
                      }} />
                    </div>

                    {/* Node 3: SQS Queue */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 85, zIndex: 2 }}>
                      <div style={{
                        width: 50, height: 50, borderRadius: 12, 
                        background: simPipelineStep === "held" ? "var(--orange-dim)" : "var(--card)",
                        border: `1px solid ${simPipelineStep === "held" ? "var(--orange-lt)" : "var(--border)"}`,
                        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22,
                        boxShadow: simPipelineStep === "held" ? "0 0 15px var(--orange-bd)" : "none"
                      }}>
                        📥
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, marginTop: 8, color: simPipelineStep === "held" ? "var(--orange-lt)" : "var(--text-3)" }}>
                        AWS SQS {heldJob ? "(1 held)" : ""}
                      </span>
                    </div>

                    {/* Arrow 3 (SQS to Lambda to Target) */}
                    <div style={{
                      flex: 1, height: 2, 
                      background: (simPipelineStep === "deploying" && !heldJob) || simPipelineStep === "success" ? "var(--green)" : "var(--border)",
                      position: "relative", bottom: 10
                    }}>
                      <div style={{
                        position: "absolute", right: 0, top: -4, width: 0, height: 0,
                        borderLeft: `8px solid ${((simPipelineStep === "deploying" && !heldJob) || simPipelineStep === "success") ? "var(--green)" : "var(--border)"}`,
                        borderTop: "5px solid transparent", borderBottom: "5px solid transparent"
                      }} />
                    </div>

                    {/* Node 4: Lambda Poller */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 80, zIndex: 2 }}>
                      <div style={{
                        width: 50, height: 50, borderRadius: 12, 
                        background: (simPipelineStep === "deploying" && heldJob) ? "var(--green-dim)" : "var(--card)",
                        border: `1px solid ${(simPipelineStep === "deploying" && heldJob) ? "var(--green)" : "var(--border)"}`,
                        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22
                      }}>
                        🔄
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, marginTop: 8, color: (simPipelineStep === "deploying" && heldJob) ? "var(--green-lt)" : "var(--text-3)", textAlign: "center" }}>
                        Lambda Poller
                      </span>
                    </div>

                    {/* Arrow 5 */}
                    <div style={{
                      flex: 1, height: 2, 
                      background: simPipelineStep === "success" ? "var(--green)" : "var(--border)",
                      position: "relative", bottom: 10
                    }}>
                      <div style={{
                        position: "absolute", right: 0, top: -4, width: 0, height: 0,
                        borderLeft: `8px solid ${simPipelineStep === "success" ? "var(--green)" : "var(--border)"}`,
                        borderTop: "5px solid transparent", borderBottom: "5px solid transparent"
                      }} />
                    </div>

                    {/* Node 5: Target Region Cloud */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 90, zIndex: 2 }}>
                      <div style={{
                        width: 50, height: 50, borderRadius: 12, 
                        background: simPipelineStep === "success" ? "var(--green-dim)" : "var(--card)",
                        border: `1px solid ${simPipelineStep === "success" ? "var(--green)" : "var(--border)"}`,
                        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22,
                        boxShadow: simPipelineStep === "success" ? "0 0 15px var(--green-bd)" : "none"
                      }}>
                        ☁️
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 600, marginTop: 8, color: simPipelineStep === "success" ? "var(--green-lt)" : "var(--text-3)", textAlign: "center" }}>
                        AWS Region {simRegion}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Shell Logs Terminal */}
                <div style={{ background: "#050a08", border: "1px solid var(--border)", borderRadius: 12, padding: 20 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 15, borderBottom: "1px solid rgba(255,255,255,0.06)", paddingBottom: 10 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <div style={{ width: 10, height: 10, borderRadius: "50%", background: "#ef4444" }} />
                      <div style={{ width: 10, height: 10, borderRadius: "50%", background: "#f59e0b" }} />
                      <div style={{ width: 10, height: 10, borderRadius: "50%", background: "#10b981" }} />
                    </div>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--text-4)" }}>carbon-gate-pipeline.sh</span>
                  </div>

                  <div style={{
                    height: 200, overflowY: "auto", fontFamily: "var(--font-mono)", fontSize: 12,
                    color: "#adbac7", lineHeight: "1.7", display: "flex", flexDirection: "column", gap: 4
                  }}>
                    {simLogs.length === 0 ? (
                      <span style={{ color: "var(--text-4)", fontStyle: "italic" }}>
                        Console idle. Click "Trigger Pipeline Run" to begin logging actions...
                      </span>
                    ) : (
                      simLogs.map((log, idx) => {
                        let color = "#adbac7";
                        if (log.includes("[INFO]")) color = "#58a6ff";
                        if (log.includes("[WARNING]")) color = "#f0883e";
                        if (log.includes("DEPLOY_NOW") || log.includes("successful") || log.includes("Saved")) color = "#39d353";
                        if (log.includes("HOLD") || log.includes("HELD") || log.includes("SUSPENDED")) color = "#daaa3f";
                        if (log.includes("OVERRIDE")) color = "#f7786b";
                        
                        return (
                          <div key={idx} style={{ color }}>
                            {log}
                          </div>
                        );
                      })
                    )}
                    <div ref={logEndRef} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
