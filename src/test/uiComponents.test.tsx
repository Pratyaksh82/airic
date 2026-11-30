import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ConsentModal } from '../components/ConsentModal';
import { ProjectSetupModal } from '../components/ProjectSetupModal';
import { VivaSummaryModal } from '../components/VivaSummaryModal';
import { SessionHistoryModal } from '../components/SessionHistoryModal';
import { ObserverHud } from '../components/ObserverHud';
import { SAMPLE_PROJECTS } from '../engines/conceptGraph';

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    clearRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn()
  })) as any;
});

afterEach(() => {
  cleanup();
});

describe('UI Components', () => {
  it('ConsentModal captures candidate name and triggers simulator or live consent', () => {
    const onAccept = vi.fn();
    const onDemo = vi.fn();
    render(<ConsentModal onAccept={onAccept} onStartDemoOnly={onDemo} />);

    const input = screen.getByPlaceholderText(/Enter your name/i);
    fireEvent.change(input, { target: { value: 'Riya Sharma' } });

    fireEvent.click(screen.getByText(/Run Simulator Mode/i));
    expect(onDemo).toHaveBeenCalledWith('Riya Sharma');

    fireEvent.click(screen.getByText(/I Consent & Enable Live Sensors/i));
    expect(onAccept).toHaveBeenCalledWith('Riya Sharma');
  });

  it('ProjectSetupModal lists 3 samples and lets user select one', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <ProjectSetupModal
        activeProject={SAMPLE_PROJECTS[0]}
        onSelectProject={onSelect}
        onClose={onClose}
      />
    );

    expect(screen.getByText(/Smart Attendance & Anti-Spoof Classifier/i)).toBeTruthy();
    fireEvent.click(screen.getByText(/Real-Time Edge Vision & Audio Pipeline/i));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('VivaSummaryModal displays KPI scores and triggers export/restart', () => {
    const onExport = vi.fn();
    const onNew = vi.fn();
    render(
      <VivaSummaryModal
        session={{
          id: 's1',
          candidateName: 'Pratyush',
          projectTitle: 'Distributed Auth',
          completedAtIso: new Date().toISOString(),
          durationSec: 95,
          overallMastery: 88,
          meanCognitiveLoad: 18,
          meanReadingAnomaly: 9,
          counterfactualCount: 0,
          authenticityVerdict: 'High Authenticity',
          nodes: SAMPLE_PROJECTS[0].nodes,
          transitions: []
        }}
        onExportPdf={onExport}
        onStartNew={onNew}
        onClose={() => {}}
      />
    );

    expect(screen.getByText('88%')).toBeTruthy();
    expect(screen.getByText(/High Authenticity/i)).toBeTruthy();

    fireEvent.click(screen.getByText(/Download Full PDF Audit/i));
    expect(onExport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText(/Start New Defense/i));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('SessionHistoryModal renders empty state cleanly', () => {
    render(
      <SessionHistoryModal
        sessions={[]}
        onExportSession={() => {}}
        onClearAll={() => {}}
        onClose={() => {}}
      />
    );
    expect(screen.getByText(/No completed viva sessions saved yet/i)).toBeTruthy();
  });

  it('ObserverHud switches simulation mode and triggers PDF audit export', () => {
    const onSim = vi.fn();
    const onExport = vi.fn();
    const videoRef = React.createRef<HTMLVideoElement>();

    render(
      <ObserverHud
        ocular={{
          timestampMs: 1000,
          faceDetected: true,
          gazeX: 0.4,
          gazeY: 0.1,
          headYawDeg: 5,
          headPitchDeg: 1,
          headRollDeg: 0,
          gazeZone: 'offscreen_right',
          pattern: 'reading_sweep',
          currentFixationMs: 200,
          offscreenDwellMs: 650,
          thinkingAversionMs: 0,
          recentReadingSweeps: 2,
          blinkRatePerMin: 12,
          blinkSuppressionSec: 5.1,
          gazeDispersion: 0.03
        }}
        friction={{
          timestampMs: 1000,
          cognitiveLoadScore: 25,
          readingAnomalyScore: 84,
          compositeFrictionScore: 65,
          quadrant: 'smooth_reading_assist',
          drivers: ['Horizontal reading-sweep pattern detected (2x)']
        }}
        frictionHistory={[]}
        baseline={{
          calibrated: true,
          sampleCount: 30,
          meanBlinkRatePerMin: 15,
          meanGazeDispersion: 0.05,
          meanOnsetLatencyMs: 1000
        }}
        vivaState="COUNTERFACTUAL_CHALLENGE"
        nodes={SAMPLE_PROJECTS[0].nodes}
        activeNodeIndex={0}
        transitions={[
          {
            id: 'tx1',
            timestampIso: new Date().toISOString(),
            elapsedSec: 12.4,
            fromState: 'BASELINE_ASK',
            toState: 'COUNTERFACTUAL_CHALLENGE',
            nodeId: 'node-cache-fallback',
            nodeTitle: 'Cache-Aside Fallback & Failover',
            reason: 'Reading anomaly crossed threshold',
            cognitiveLoadScore: 25,
            readingAnomalyScore: 84
          }
        ]}
        simulation="reading_offscreen"
        onSimulationChange={onSim}
        onExportPdf={onExport}
        webcamVideoRef={videoRef}
        webcamActive={false}
      />
    );

    expect(screen.getByText('84/100')).toBeTruthy();
    fireEvent.click(screen.getByText('Thinking Aversion'));
    expect(onSim).toHaveBeenCalledWith('nervous_recall');

    fireEvent.click(screen.getByText('PDF Audit'));
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});
