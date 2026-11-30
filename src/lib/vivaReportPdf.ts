/**
 * Exportable PDF Cognitive Authenticity & Mastery Audit Report
 * Powered by jspdf + jspdf-autotable.
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ConceptNode } from '../engines/conceptGraph';
import { StateTransitionEvent } from '../engines/vivaStateMachine';
import { CognitiveFrictionSnapshot } from '../engines/cognitiveFrictionEngine';

export interface VivaAuditReportInput {
  candidateName: string;
  projectTitle: string;
  startedAtIso: string;
  durationSec: number;
  nodes: ConceptNode[];
  transitions: StateTransitionEvent[];
  frictionHistory: CognitiveFrictionSnapshot[];
}

export function exportVivaAuditPdf(input: VivaAuditReportInput): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text('Chetana VivaGuard — Cognitive Authenticity Audit', 14, 14);
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Candidate: ${input.candidateName || 'Anonymous Candidate'}  |  Project: ${input.projectTitle}  |  Duration: ${Math.round(input.durationSec)}s`,
    14,
    23
  );

  const avgLoad =
    input.frictionHistory.length > 0
      ? Math.round(
          input.frictionHistory.reduce((s, f) => s + f.cognitiveLoadScore, 0) /
            input.frictionHistory.length
        )
      : 0;
  const avgAnomaly =
    input.frictionHistory.length > 0
      ? Math.round(
          input.frictionHistory.reduce((s, f) => s + f.readingAnomalyScore, 0) /
            input.frictionHistory.length
        )
      : 0;
  const counterfactualCount = input.transitions.filter(
    (t) => t.toState === 'COUNTERFACTUAL_CHALLENGE'
  ).length;
  const verifiedNodes = input.nodes.filter((n) => n.status === 'verified').length;

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11.5);
  doc.text('1. Executive Session Telemetry', 14, 42);

  autoTable(doc, {
    startY: 45,
    head: [['Metric', 'Observed Value', 'Assessment Interpretation']],
    body: [
      ['Concepts Verified', `${verifiedNodes} / ${input.nodes.length}`, 'Project coverage across extracted concept graph'],
      ['Mean Cognitive Load (Axis X)', `${avgLoad} / 100`, 'Normal recall effort & thinking latency'],
      ['Mean Reading Anomaly (Axis Y)', `${avgAnomaly} / 100`, 'Off-screen anchor dwell & horizontal sweep index'],
      ['Counterfactual Pivots Triggered', `${counterfactualCount}`, 'Live what-if challenges issued by Gaze State Machine']
    ],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 41, 59] }
  });

  const afterSummaryY = (doc as any).lastAutoTable.finalY + 8;
  doc.setFontSize(11.5);
  doc.text('2. Concept Node Defense Breakdown', 14, afterSummaryY);

  autoTable(doc, {
    startY: afterSummaryY + 3,
    head: [['Concept Node', 'Status', 'Mastery', 'Questions Asked']],
    body: input.nodes.map((n) => [
      n.title,
      n.status.toUpperCase(),
      `${n.masteryScore}%`,
      `${n.askedQuestions.length}`
    ]),
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [30, 41, 59] }
  });

  const afterNodesY = (doc as any).lastAutoTable.finalY + 8;
  doc.setFontSize(11.5);
  doc.text('3. Closed-Loop State Transition Log', 14, afterNodesY);

  autoTable(doc, {
    startY: afterNodesY + 3,
    head: [['Time', 'Transition', 'Load / Anomaly', 'Trigger Reason']],
    body: input.transitions.map((t) => [
      `${t.elapsedSec}s`,
      `${t.fromState} -> ${t.toState}`,
      `${t.cognitiveLoadScore} / ${t.readingAnomalyScore}`,
      t.reason
    ]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [30, 41, 59] }
  });

  doc.save(`Chetana_Viva_Audit_${Date.now()}.pdf`);
}
