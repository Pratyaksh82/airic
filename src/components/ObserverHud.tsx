import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  GitBranch,
  HelpCircle,
  Radio
} from 'lucide-react';
import { OcularTelemetry, SimulationScenario } from '../engines/ocularKinematics';
import {
  CalibrationBaseline,
  CognitiveFrictionSnapshot
} from '../engines/cognitiveFrictionEngine';
import { ConceptNode } from '../engines/conceptGraph';
import { StateTransitionEvent, VivaState } from '../engines/vivaStateMachine';

interface ObserverHudProps {
  ocular: OcularTelemetry;
  friction: CognitiveFrictionSnapshot;
  frictionHistory: CognitiveFrictionSnapshot[];
  baseline: CalibrationBaseline;
  vivaState: VivaState;
  nodes: ConceptNode[];
  activeNodeIndex: number;
  transitions: StateTransitionEvent[];
  simulation: SimulationScenario;
  onSimulationChange: (scenario: SimulationScenario) => void;
  onExportPdf: () => void;
  webcamVideoRef: React.RefObject<HTMLVideoElement | null>;
  webcamActive: boolean;
}

export const ObserverHud: React.FC<ObserverHudProps> = ({
  ocular,
  friction,
  frictionHistory,
  baseline,
  vivaState,
  nodes,
  activeNodeIndex,
  transitions,
  simulation,
  onSimulationChange,
  onExportPdf,
  webcamVideoRef,
  webcamActive
}) => {
  const pipOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const [hudTab, setHudTab] = useState<'telemetry' | 'audit'>('telemetry');

  const dotX = 60 + Math.max(-1, Math.min(1, ocular.gazeX)) * 44;
  const dotY = 60 + Math.max(-1, Math.min(1, ocular.gazeY)) * 44;

  const isAnomaly =
    ocular.pattern === 'reading_sweep' ||
    ocular.pattern === 'offscreen_dwell' ||
    friction.readingAnomalyScore >= 56;
  const isThinking = ocular.pattern === 'thinking_aversion' && !isAnomaly;

  // Draw live ocular & iris HUD overlay on the Sensor PIP canvas
  useEffect(() => {
    const canvas = pipOverlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!ocular.faceDetected) return;

    const accent = isAnomaly ? '#e11d48' : isThinking ? '#0284c7' : '#0d9488';

    // Eye anchor visualization + gaze vector arrow
    const leftEyeX = w * 0.36;
    const rightEyeX = w * 0.64;
    const eyeY = h * 0.44;
    const gx = ocular.gazeX * 14;
    const gy = ocular.gazeY * 12;

    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.85;

    // Subtle eye frames
    ctx.strokeRect(leftEyeX - 13, eyeY - 7, 26, 14);
    ctx.strokeRect(rightEyeX - 13, eyeY - 7, 26, 14);

    // Iris center dots
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(leftEyeX + gx * 0.45, eyeY + gy * 0.45, 3, 0, Math.PI * 2);
    ctx.arc(rightEyeX + gx * 0.45, eyeY + gy * 0.45, 3, 0, Math.PI * 2);
    ctx.fill();

    // Gaze vector arrow from bridge of nose
    const midX = w * 0.5;
    ctx.beginPath();
    ctx.moveTo(midX, eyeY);
    ctx.lineTo(midX + gx * 2.1, eyeY + gy * 2.1);
    ctx.stroke();
    ctx.restore();
  }, [ocular, isAnomaly, isThinking]);

  const recent = frictionHistory.slice(-28);
  const buildPolyline = (getter: (f: CognitiveFrictionSnapshot) => number) => {
    if (recent.length < 2) return '0,44 260,44';
    return recent
      .map((pt, idx) => {
        const x = (idx / (recent.length - 1)) * 260;
        const y = 46 - (Math.max(0, Math.min(100, getter(pt))) / 100) * 40;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };
  const buildAreaPath = (getter: (f: CognitiveFrictionSnapshot) => number) => {
    const pts = buildPolyline(getter);
    return `M0,50 L${pts.split(' ').join(' L')} L260,50 Z`;
  };
  const lastLoadY =
    recent.length >= 2
      ? 46 - (Math.max(0, Math.min(100, recent[recent.length - 1].cognitiveLoadScore)) / 100) * 40
      : 44;
  const lastAnomalyY =
    recent.length >= 2
      ? 46 - (Math.max(0, Math.min(100, recent[recent.length - 1].readingAnomalyScore)) / 100) * 40
      : 44;

  return (
    <aside className="observer-hud" aria-label="Faculty Observer HUD">
      <div className="hud-header-bar">
        <div className="hud-title-wrap">
          <Radio size={15} className="pulse-dot" />
          <span>Observer HUD</span>
        </div>
        <button type="button" className="btn-export" onClick={onExportPdf}>
          <Download size={13} />
          <span>PDF Audit</span>
        </button>
      </div>

      {/* Interactive HUD View Switcher with Animated Glider */}
      <div className="hud-tabs" role="tablist" aria-label="Observer HUD Views">
        <span
          className="hud-tab-glider"
          aria-hidden="true"
          style={{ transform: hudTab === 'audit' ? 'translateX(100%)' : 'translateX(0%)' }}
        />
        <button
          type="button"
          role="tab"
          aria-selected={hudTab === 'telemetry'}
          className={`hud-tab ${hudTab === 'telemetry' ? 'active' : ''}`}
          onClick={() => setHudTab('telemetry')}
        >
          <Activity size={13} />
          <span>Live Telemetry</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={hudTab === 'audit'}
          className={`hud-tab ${hudTab === 'audit' ? 'active' : ''}`}
          onClick={() => setHudTab('audit')}
        >
          <GitBranch size={13} />
          <span>Concepts &amp; Log</span>
          <span className="tab-count">{transitions.length}</span>
        </button>
      </div>

      {hudTab === 'telemetry' ? (
        <div key="telemetry" className="hud-panel-stack">
          {/* Live Demo Simulator Bar */}
          <div className="hud-card">
            <div className="hud-card-label">
              <span>Telemetry Input</span>
              <span className="mono-chip">{simulation === 'none' ? 'WEBCAM' : 'SIMULATOR'}</span>
            </div>
            <div className="sim-pills">
              {(
                [
                  { id: 'none', label: 'Live Webcam' },
                  { id: 'confident', label: 'Confident' },
                  { id: 'nervous_recall', label: 'Thinking Aversion' },
                  { id: 'reading_offscreen', label: 'Reading Sweep' }
                ] as { id: SimulationScenario; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`sim-pill ${simulation === opt.id ? 'active' : ''} ${
                    opt.id === 'reading_offscreen' ? 'danger' : ''
                  }`}
                  onClick={() => onSimulationChange(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Gaze Reticle + Webcam/Landmark PIP */}
          <div className="hud-row-2">
            <div className="hud-card">
              <div className="hud-card-label">
                <Eye size={13} />
                <span>Gaze Reticle</span>
              </div>
              <div className="reticle-wrap">
                <svg viewBox="0 0 120 120" className="reticle-svg">
                  <circle cx="60" cy="60" r="46" className="reticle-ring" />
                  <rect x="26" y="26" width="68" height="68" rx="8" className="reticle-safe-zone" />
                  <line x1="60" y1="6" x2="60" y2="114" className="reticle-axis" />
                  <line x1="6" y1="60" x2="114" y2="60" className="reticle-axis" />
                  <circle
                    cx={dotX}
                    cy={dotY}
                    r="11"
                    className={`reticle-ping ${
                      isAnomaly ? 'danger' : isThinking ? 'info' : 'ok'
                    }`}
                  />
                  <circle
                    cx={dotX}
                    cy={dotY}
                    r="6.5"
                    className={
                      isAnomaly
                        ? 'reticle-dot danger'
                        : isThinking
                        ? 'reticle-dot info'
                        : 'reticle-dot ok'
                    }
                  />
                </svg>
                <div className="reticle-meta">
                  <span className={`pattern-badge ${isAnomaly ? 'danger' : isThinking ? 'info' : 'ok'}`}>
                    {ocular.pattern.replace('_', ' ')}
                  </span>
                  <span className="mono-sub">
                    Yaw {ocular.headYawDeg}° · Sweeps {ocular.recentReadingSweeps}
                  </span>
                  <span className="mono-sub">
                    Blink Suppr: {ocular.blinkSuppressionSec}s
                  </span>
                </div>
              </div>
            </div>

            <div className="hud-card">
              <div className="hud-card-label">
                <span>Sensor PIP</span>
                <span className="mono-chip">{baseline.calibrated ? 'CALIBRATED' : 'WARM-UP'}</span>
              </div>
              <div className="pip-box">
                <video
                  ref={webcamVideoRef}
                  muted
                  playsInline
                  className={`pip-video ${webcamActive && simulation === 'none' ? 'visible' : 'hidden'}`}
                />
                <canvas
                  ref={pipOverlayRef}
                  width={180}
                  height={120}
                  className="pip-overlay-canvas"
                />
                {(!webcamActive || simulation !== 'none') && (
                  <div className="pip-placeholder">
                    <span>
                      {simulation !== 'none'
                        ? `Sim: ${simulation.replace('_', ' ')}`
                        : 'Camera Off (Local Only)'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Dual-Axis Cognitive Friction Scores + Gradient Area Sparkline */}
          <div className="hud-card">
            <div className="hud-card-label">
              <Activity size={13} />
              <span>Cognitive Friction</span>
              <span className="mono-chip">{friction.quadrant.replace(/_/g, ' ')}</span>
            </div>

            <div className="meter-stack">
              <div className="meter-row">
                <div className="meter-head">
                  <span>Axis X — Recall Effort (Fair)</span>
                  <strong>{friction.cognitiveLoadScore}/100</strong>
                </div>
                <div className="meter-track">
                  <div
                    className="meter-fill cyan"
                    style={{ width: `${friction.cognitiveLoadScore}%` }}
                  />
                </div>
              </div>

              <div className="meter-row">
                <div className="meter-head">
                  <span>Axis Y — Reading Anomaly</span>
                  <strong>{friction.readingAnomalyScore}/100</strong>
                </div>
                <div className="meter-track">
                  <div
                    className={`meter-fill ${friction.readingAnomalyScore >= 56 ? 'rose' : 'amber'}`}
                    style={{ width: `${friction.readingAnomalyScore}%` }}
                  />
                </div>
              </div>
            </div>

            <svg viewBox="0 0 260 52" className="sparkline-svg" aria-label="Friction waveform">
              <defs>
                <linearGradient id="gradLoad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="gradAnomaly" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#e11d48" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#e11d48" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <line x1="0" y1="24" x2="260" y2="24" stroke="rgba(15,23,42,0.08)" strokeDasharray="3 3" />
              <path d={buildAreaPath((f) => f.cognitiveLoadScore)} fill="url(#gradLoad)" />
              <path d={buildAreaPath((f) => f.readingAnomalyScore)} fill="url(#gradAnomaly)" />
              <polyline
                fill="none"
                stroke="#4f46e5"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline((f) => f.cognitiveLoadScore)}
              />
              <polyline
                fill="none"
                stroke="#e11d48"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline((f) => f.readingAnomalyScore)}
              />
              {recent.length >= 2 && (
                <>
                  <circle cx="258" cy={lastLoadY} r="2.6" fill="#4f46e5" />
                  <circle cx="258" cy={lastAnomalyY} r="2.8" fill="#e11d48" />
                </>
              )}
            </svg>

            <div className="driver-chips">
              {friction.drivers.slice(0, 2).map((d, i) => (
                <span key={i} className="driver-chip">
                  {d}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div key="audit" className="hud-panel-stack">
          {/* Concept Dependency Graph */}
          <div className="hud-card">
            <div className="hud-card-label">
              <GitBranch size={13} />
              <span>Concept Graph ({vivaState.replace(/_/g, ' ')})</span>
            </div>
            <div className="node-list">
              {nodes.map((n, idx) => {
                const active = idx === activeNodeIndex;
                return (
                  <div key={n.id} className={`node-item ${active ? 'active' : ''} ${n.status}`}>
                    {n.status === 'verified' ? (
                      <CheckCircle2 size={14} className="icon-emerald" />
                    ) : n.status === 'flagged' ? (
                      <AlertTriangle size={14} className="icon-rose" />
                    ) : (
                      <HelpCircle size={14} className={active ? 'icon-cyan' : 'icon-muted'} />
                    )}
                    <span className="node-name">{n.title}</span>
                    <span className="node-badge">
                      {n.masteryScore > 0 ? `${n.masteryScore}% · ` : ''}
                      {active ? 'ACTIVE' : n.status}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* State Transition Log */}
          <div className="hud-card log-card">
            <div className="hud-card-label">
              <span>State Audit Log</span>
              <span className="mono-chip">{transitions.length} events</span>
            </div>
            <div className="transition-log">
              {transitions.length === 0 ? (
                <div className="log-empty">Waiting for candidate response...</div>
              ) : (
                [...transitions].reverse().map((t) => (
                  <div
                    key={t.id}
                    className={`log-entry ${t.toState === 'COUNTERFACTUAL_CHALLENGE' ? 'alert' : ''}`}
                  >
                    <div className="log-top">
                      <span className="mono-time">{t.elapsedSec}s</span>
                      <strong>{t.toState}</strong>
                    </div>
                    <div className="log-reason">{t.reason}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
