import React, { useEffect, useState } from 'react';
import { 
  FileText, Activity, Users, Cpu, ShieldCheck, 
  Check, Loader2, Sparkles, AlertCircle, ArrowRight
} from 'lucide-react';

const STAGES = [
  {
    id: 1,
    title: 'Document Ingestion & Integrity Check',
    short: 'Ingestion',
    desc: 'Reading REA document stream & verifying digital seal',
    details: 'NRPC Regional Energy Account · Digital timestamp & checksum verified',
    icon: FileText,
  },
  {
    id: 2,
    title: 'Table D2 Availability & Generation Extraction',
    short: 'Table D2',
    desc: 'Parsing Station PAFM % vs Normative Target (NAPAF 85%)',
    details: 'Nathpa Jhakri HEP (1,500 MW) · Rampur HPS (412 MW) · Design Energy',
    icon: Activity,
  },
  {
    id: 3,
    title: 'Multi-State Beneficiary Apportionment',
    short: 'Apportionment',
    desc: 'Resolving statutory state entitlement percentages & schedules',
    details: 'HP, Punjab, Haryana, Rajasthan, UP, Delhi Discoms, J&K & Free Power quota',
    icon: Users,
  },
  {
    id: 4,
    title: 'CERC Two-Part Tariff Calculation Engine',
    short: 'Tariff Engine',
    desc: 'Computing Regulation 42 Capacity Charge & Regulation 43 ECR',
    details: 'Annual Fixed Cost (AFC) monthly recovery · Ex-bus scheduled energy ECR',
    icon: Cpu,
  },
  {
    id: 5,
    title: 'Settlement Inscription & Draft Bill Generation',
    short: 'Draft Bills',
    desc: 'Issuing official draft numbers, Discom ledgers & audit logs',
    details: 'Immutable draft bill serials generated · Ready for Commercial review',
    icon: ShieldCheck,
  },
];

export default function ReaDraftingCorridor3D({
  running,
  stageIndex = 1,
  progressText = '',
  result = null,
  error = null,
  mode = 'FETCH',
  fileName = '',
  onReset = null,
}) {
  const [animatedStage, setAnimatedStage] = useState(stageIndex);
  const [logs, setLogs] = useState([]);

  // Auto-advance simulated stage animation when running to create an engaging visual flow
  useEffect(() => {
    if (!running) {
      if (result) {
        setAnimatedStage(5);
      }
      return;
    }

    setAnimatedStage(1);
    const startTs = new Date().toLocaleTimeString('en-IN', { hour12: false });
    setLogs([
      `[${startTs}] Initializing REA processing corridor in ${mode === 'UPLOAD' ? 'Document Upload' : 'Online RPC Link'} mode…`,
      `[${startTs}] Ingesting document: ${fileName || 'NRPC Regional Energy Account'}...`,
    ]);

    const timer1 = setTimeout(() => {
      setAnimatedStage(2);
      const ts = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setLogs((prev) => [
        `[${ts}] Reading Table D2: Parsing gross scheduled generation, PAFM and free power…`,
        ...prev,
      ]);
    }, 1200);

    const timer2 = setTimeout(() => {
      setAnimatedStage(3);
      const ts = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setLogs((prev) => [
        `[${ts}] Calculating multi-beneficiary entitlement matrix across 9 Northern Region Discoms…`,
        ...prev,
      ]);
    }, 2500);

    const timer3 = setTimeout(() => {
      setAnimatedStage(4);
      const ts = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setLogs((prev) => [
        `[${ts}] Executing CERC Tariff Engine: Capacity Charge (Reg 42) & ECR (Reg 43)…`,
        ...prev,
      ]);
    }, 4000);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
    };
  }, [running, mode, fileName]);

  // When result arrives or stageIndex updates from real job
  useEffect(() => {
    if (result) {
      setAnimatedStage(5);
      const ts = new Date().toLocaleTimeString('en-IN', { hour12: false });
      // Only the stations that actually came back with a bill number: the rest
      // were skipped or held, and saying they were inscribed is not true.
      const outcomes = (result.months || []).flatMap((m) => m.bills || []).concat(result.bills || []);
      const billsCount = outcomes.filter((b) => b && b.bill_no).length;
      const heldCount = outcomes.length - billsCount;
      setLogs((prev) => [
        `[${ts}] Settlement complete: ${billsCount} draft bill(s) successfully inscribed`
        + `${heldCount ? `; ${heldCount} station(s) not drafted.` : '.'}`,
        ...prev,
      ]);
    } else if (error) {
      const ts = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setLogs((prev) => [
        `[${ts}] ERROR: ${error}`,
        ...prev,
      ]);
    }
  }, [result, error]);

  const currentStage = result ? 5 : running ? Math.max(animatedStage, stageIndex) : stageIndex;
  const progressPercent = result ? 100 : Math.min(100, Math.round((currentStage / 5) * 100));
  // A month's `bills` lists every station the run considered, not every bill it
  // raised: a station whose earlier months are unbilled comes back SKIPPED, and
  // one whose account looks like a re-read of another month comes back HELD.
  // Counting those as drafted told the desk two bills had been raised when the
  // run had raised none.
  const stationOutcomes = (result?.months || []).flatMap((m) => m.bills || []).concat(result?.bills || []);
  const billsCreated = stationOutcomes.filter((b) => b && b.bill_no);
  const billsNotDrafted = stationOutcomes.filter((b) => b && !b.bill_no);

  return (
    <div style={{
      background: 'linear-gradient(135deg, var(--viz3d-panel-rea-1) 0%, var(--viz3d-panel-rea-2) 60%, var(--viz3d-panel-rea-3) 100%)',
      borderRadius: '16px',
      padding: '24px',
      color: 'var(--viz3d-text-strong)',
      border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 30%, transparent)',
      boxShadow: '0 12px 32px color-mix(in srgb, var(--viz3d-shade) 45%, transparent)',
      marginBottom: '20px',
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Background cyber lighting flare */}
      <div style={{
        position: 'absolute',
        top: -60,
        right: -40,
        width: '260px',
        height: '260px',
        borderRadius: '50%',
        background: 'radial-gradient(circle, color-mix(in srgb, var(--viz3d-blue-500) 18%, transparent) 0%, color-mix(in srgb, var(--viz3d-well) 0%, transparent) 70%)',
        pointerEvents: 'none',
      }} />

      {/* Header bar with live status badge */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px',
        marginBottom: '16px',
        borderBottom: '1px solid color-mix(in srgb, var(--viz3d-line) 10%, transparent)',
        paddingBottom: '16px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            background: 'linear-gradient(135deg, var(--viz3d-blue-600), var(--viz3d-sky-600))',
            padding: '8px',
            borderRadius: '10px',
            display: 'flex',
            boxShadow: '0 0 16px color-mix(in srgb, var(--viz3d-blue-600) 50%, transparent)',
          }}>
            <Sparkles size={20} color="var(--viz3d-on-accent)" />
          </div>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--viz3d-blue-300)', textTransform: 'uppercase' }}>
              CERC Hydro Settlement Pipeline
            </div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--viz3d-text)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>REA Document-to-Draft-Bill Corridor</span>
              {mode === 'UPLOAD' && (
                <span style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: '4px',
                  background: 'color-mix(in srgb, var(--viz3d-sky-500) 20%, transparent)',
                  color: 'var(--viz3d-sky-400)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-sky-500) 40%, transparent)',
                }}>
                  REA PDF Upload Corridor
                </span>
              )}
            </div>
            {fileName && (
              <div style={{ fontSize: '15px', color: 'var(--viz3d-text-muted)', marginTop: '2px' }}>
                File: <span style={{ color: 'var(--viz3d-text-bright)', fontWeight: 600 }}>{fileName}</span>
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: '20px',
            fontSize: '15px',
            fontWeight: 700,
            background: running ? 'color-mix(in srgb, var(--viz3d-blue-500) 20%, transparent)' : result ? 'color-mix(in srgb, var(--viz3d-green-500) 20%, transparent)' : error ? 'color-mix(in srgb, var(--viz3d-red-500) 20%, transparent)' : 'color-mix(in srgb, var(--viz3d-text-muted) 20%, transparent)',
            color: running ? 'var(--viz3d-blue-400)' : result ? 'var(--viz3d-green-400)' : error ? 'var(--viz3d-red-300)' : 'var(--viz3d-text-soft)',
            border: `1px solid ${running ? 'color-mix(in srgb, var(--viz3d-blue-500) 50%, transparent)' : result ? 'color-mix(in srgb, var(--viz3d-green-500) 50%, transparent)' : error ? 'color-mix(in srgb, var(--viz3d-red-500) 50%, transparent)' : 'color-mix(in srgb, var(--viz3d-text-muted) 30%, transparent)'}`,
          }}>
            {running && <Loader2 size={13} className="animate-spin" style={{ animation: 'spin 1.5s linear infinite' }} />}
            {result && <Check size={13} strokeWidth={3} />}
            {error && <AlertCircle size={13} strokeWidth={3} />}
            <span>{running ? 'Processing REA Pipeline…' : result ? 'Drafting Complete' : error ? 'Processing Error' : 'Corridor Ready'}</span>
          </div>

          {onReset && !running && (
            <button
              type="button"
              onClick={onReset}
              style={{
                background: 'color-mix(in srgb, var(--viz3d-line) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--viz3d-line) 20%, transparent)',
                color: 'var(--viz3d-text-bright)',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '15px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reset View
            </button>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div style={{
          background: 'color-mix(in srgb, var(--viz3d-red-500) 15%, transparent)',
          border: '1px solid color-mix(in srgb, var(--viz3d-red-500) 40%, transparent)',
          borderRadius: '10px',
          padding: '12px 16px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          color: 'var(--viz3d-red-300)',
        }}>
          <AlertCircle size={20} color="var(--viz3d-red-500)" style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, fontSize: '15px' }}>
            <div style={{ fontWeight: 700, color: 'var(--viz3d-red-400)' }}>Processing Interrupted</div>
            <div>{error}</div>
          </div>
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              style={{
                background: 'color-mix(in srgb, var(--viz3d-red-500) 25%, transparent)',
                border: '1px solid color-mix(in srgb, var(--viz3d-red-500) 50%, transparent)',
                color: 'var(--viz3d-text-strong)',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '15px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Dismiss & Try Again
            </button>
          )}
        </div>
      )}

      {/* Completion Summary Card */}
      {result && (
        <div style={{
          background: 'color-mix(in srgb, var(--viz3d-emerald-500) 12%, transparent)',
          border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 40%, transparent)',
          borderRadius: '10px',
          padding: '14px 16px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ background: 'var(--viz3d-emerald-600)', padding: '6px', borderRadius: '50%', display: 'flex' }}>
              <Check size={16} color="var(--viz3d-on-accent)" strokeWidth={3} />
            </div>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--viz3d-emerald-400)', fontSize: '15px' }}>
                REA Ingestion & Draft Generation Complete
              </div>
              <div style={{ fontSize: '15px', color: 'var(--viz3d-text-soft)' }}>
                {billsCreated.length} Draft Bills Generated
                {billsCreated.length > 0 && ` (${billsCreated.map((b) => b.bill_no).join(', ')})`}
              </div>
              {billsNotDrafted.map((b, i) => (
                <div key={`${b.contract_no || b.station_name || i}`} style={{ fontSize: '15px', color: 'var(--viz3d-amber-300)', marginTop: '4px' }}>
                  {b.station_name || b.contract_no} — {String(b.status || 'not drafted').toLowerCase()}
                  {(b.reason || b.error) ? `: ${b.reason || b.error}` : ''}
                </div>
              ))}
            </div>
          </div>
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              style={{
                background: 'color-mix(in srgb, var(--viz3d-emerald-500) 25%, transparent)',
                border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 50%, transparent)',
                color: 'var(--viz3d-text-strong)',
                padding: '6px 14px',
                borderRadius: '6px',
                fontSize: '15px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Process Another REA Document
            </button>
          )}
        </div>
      )}

      {/* Dynamic Progress Indicator Bar */}
      <div style={{ marginBottom: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '15px', color: 'var(--viz3d-text-soft)', marginBottom: '8px', fontWeight: 600 }}>
          <span>Execution Progress ({progressPercent}%)</span>
          <span style={{ color: 'var(--viz3d-blue-300)' }}>
            {progressText || (result ? 'All 5 calculation and billing stages finalized' : `Stage ${currentStage} of 5 Active`)}
          </span>
        </div>
        <div style={{
          height: '6px',
          width: '100%',
          background: 'color-mix(in srgb, var(--viz3d-line) 10%, transparent)',
          borderRadius: '4px',
          overflow: 'hidden',
          position: 'relative',
        }}>
          <div style={{
            height: '100%',
            width: `${progressPercent}%`,
            background: 'linear-gradient(90deg, var(--viz3d-blue-500), var(--viz3d-cyan-500), var(--viz3d-emerald-500))',
            borderRadius: '4px',
            transition: 'width 0.4s ease-out',
            boxShadow: '0 0 12px color-mix(in srgb, var(--viz3d-cyan-500) 80%, transparent)',
          }} />
        </div>
      </div>

      {/* 5-Stage Visual Stepper Grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: '12px',
        marginBottom: '20px',
      }}>
        {STAGES.map((st) => {
          const Icon = st.icon;
          const isDone = st.id < currentStage || (st.id === 5 && result);
          const isActive = st.id === currentStage && running && !result;
          const isPending = st.id > currentStage && !result;

          return (
            <div
              key={st.id}
              style={{
                background: isActive 
                  ? 'linear-gradient(180deg, color-mix(in srgb, var(--viz3d-blue-600) 25%, transparent) 0%, color-mix(in srgb, var(--viz3d-card) 60%, transparent) 100%)' 
                  : isDone 
                    ? 'color-mix(in srgb, var(--viz3d-emerald-500) 8%, transparent)' 
                    : 'color-mix(in srgb, var(--viz3d-card) 45%, transparent)',
                border: isActive 
                  ? '1px solid var(--viz3d-sky-400)' 
                  : isDone 
                    ? '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 40%, transparent)' 
                    : '1px solid color-mix(in srgb, var(--viz3d-line) 8%, transparent)',
                borderRadius: '12px',
                padding: '14px',
                position: 'relative',
                transition: 'color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease, opacity 0.3s ease, transform 0.3s ease, filter 0.3s ease, outline-color 0.3s ease, fill 0.3s ease, stroke 0.3s ease',
                boxShadow: isActive ? '0 0 16px color-mix(in srgb, var(--viz3d-sky-400) 25%, transparent)' : 'none',
              }}
            >
              {/* Top Node Indicator */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <div style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isActive 
                    ? 'var(--viz3d-sky-600)' 
                    : isDone 
                      ? 'var(--viz3d-emerald-600)' 
                      : 'color-mix(in srgb, var(--viz3d-line) 8%, transparent)',
                  boxShadow: isActive ? '0 0 10px var(--viz3d-sky-400)' : 'none',
                  transition: 'color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease, opacity 0.3s ease, transform 0.3s ease, filter 0.3s ease, outline-color 0.3s ease, fill 0.3s ease, stroke 0.3s ease',
                }}>
                  {isActive ? (
                    <Loader2 size={16} color="var(--viz3d-on-accent)" style={{ animation: 'spin 1.5s linear infinite' }} />
                  ) : isDone ? (
                    <Check size={16} color="var(--viz3d-on-accent)" strokeWidth={2.5} />
                  ) : (
                    <Icon size={16} color="var(--viz3d-text-muted)" />
                  )}
                </div>

                <span style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  color: isActive ? 'var(--viz3d-sky-400)' : isDone ? 'var(--viz3d-emerald-400)' : 'var(--viz3d-text-dim)',
                }}>
                  Stage {st.id}
                </span>
              </div>

              {/* Title & Desc */}
              <div style={{
                fontSize: '15px',
                fontWeight: 700,
                color: isActive ? 'var(--viz3d-text-strong)' : isDone ? 'var(--viz3d-text-bright)' : 'var(--viz3d-text-muted)',
                marginBottom: '4px',
                lineHeight: 1.25,
              }}>
                {st.title}
              </div>

              <div style={{
                fontSize: '15px',
                color: isActive ? 'var(--viz3d-text-soft)' : 'var(--viz3d-text-dim)',
                lineHeight: 1.35,
                marginBottom: '8px',
              }}>
                {st.desc}
              </div>

              {/* Small Detail Tag */}
              <div style={{
                fontSize: '15px',
                color: isDone ? 'var(--viz3d-emerald-300)' : isActive ? 'var(--viz3d-blue-300)' : 'var(--slate-600)',
                borderTop: '1px solid color-mix(in srgb, var(--viz3d-line) 6%, transparent)',
                paddingTop: '6px',
              }}>
                {st.details}
              </div>
            </div>
          );
        })}
      </div>

      {/* Real-time Diagnostics Log Box */}
      <div style={{
        background: 'color-mix(in srgb, var(--viz3d-well) 75%, transparent)',
        border: '1px solid color-mix(in srgb, var(--viz3d-line) 10%, transparent)',
        borderRadius: '10px',
        padding: '12px 14px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: '15px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', color: 'var(--viz3d-text-muted)', fontSize: '15px', fontWeight: 600, letterSpacing: '0.05em' }}>
          <span>LIVE EXECUTION TELEMETRY LOG</span>
          <span>{running ? 'STREAMING ACTIVE' : result ? 'EXECUTION COMPLETED' : 'IDLE'}</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '110px', overflowY: 'auto' }}>
          {logs.length > 0 ? (
            logs.map((log, i) => (
              <div key={i} style={{ color: i === 0 && running ? 'var(--viz3d-sky-400)' : i === 0 && result ? 'var(--viz3d-emerald-400)' : 'var(--viz3d-text-muted)', display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                <span style={{ color: 'var(--viz3d-sky-400)', fontSize: '15px' }}>&gt;</span>
                <span>{log}</span>
              </div>
            ))
          ) : (
            <div style={{ color: 'var(--viz3d-text-dim)' }}>Ready to run. Select REA PDF or paste links to trigger the drafting pipeline.</div>
          )}
        </div>
      </div>
    </div>
  );
}
