/**
 * Exportable PDF Cognitive Authenticity & Mastery Audit Report
 * Powered by jspdf + jspdf-autotable.
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ConceptNode } from '../engines/conceptGraph';
import { StateTransitionEvent } from '../engines/vivaStateMachine';
import { CognitiveFrictionSnapshot } from '../engines/cognitiveFrictionEngine';
import { ExamConfig, ParticipantAttempt } from '../types/proctor';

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

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function exportProctorEvidencePdf(
  exam: ExamConfig,
  attempt: ParticipantAttempt
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text('Chetana VivaGuard — Proctored Exam Evidence Audit', 14, 14);
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Participant ID: ${attempt.participantId} (${attempt.participantName}) | Exam: ${exam.title} [${exam.code}]`,
    14,
    24
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11.5);
  doc.text('1. Assessment & Integrity Summary', 14, 44);

  autoTable(doc, {
    startY: 47,
    head: [['Metric', 'Recorded Value', 'Policy / Status']],
    body: [
      ['Exam Mode', exam.mode.toUpperCase(), exam.timerMode === 'per_question' ? `${exam.perQuestionSec}s/question` : `${Math.round(exam.durationSec / 60)}m global`],
      ['MCQ Score', attempt.mcqTotal ? `${attempt.mcqScore ?? 0} / ${attempt.mcqTotal}` : 'N/A', attempt.status.replace('_', ' ').toUpperCase()],
      ['AI Viva Mastery', typeof attempt.vivaMastery === 'number' ? `${attempt.vivaMastery}%` : 'N/A', attempt.authenticityVerdict || 'Pending'],
      ['Total Flags Logged', `${attempt.flagCount} / ${attempt.maxFlags}`, attempt.flagLimitReached ? 'FLAG LIMIT EXCEEDED (REVIEW)' : 'Within Allowed Threshold']
    ],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [79, 70, 229] }
  });

  const afterTableY = (doc as any).lastAutoTable.finalY + 9;
  doc.setFontSize(11.5);
  doc.text(`2. Flagged Events & Evidence Log (${attempt.flags.length})`, 14, afterTableY);

  autoTable(doc, {
    startY: afterTableY + 3,
    head: [['Time', 'Severity', 'Type', 'Reason']],
    body:
      attempt.flags.length > 0
        ? attempt.flags.map((f) => [
            `${f.elapsedSec}s`,
            f.severity.toUpperCase(),
            f.type,
            f.reason
          ])
        : [['—', 'NONE', 'clean', 'No suspicious events flagged during session']],
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [30, 41, 59] }
  });

  // Embed captured JPEG evidence screenshots
  const flagsWithImages = attempt.flags.filter((f) => f.screenshotUrl).slice(0, 12);
  if (flagsWithImages.length > 0) {
    doc.addPage();
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Captured Webcam Forensic Screenshots', 14, 18);

    let y = 26;
    let col = 0;
    for (const flag of flagsWithImages) {
      const dataUrl = flag.screenshotUrl ? await fetchImageAsDataUrl(flag.screenshotUrl) : null;
      if (!dataUrl) continue;
      const x = col === 0 ? 14 : 110;
      doc.addImage(dataUrl, 'JPEG', x, y, 86, 64);
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(`${flag.type.toUpperCase()} (${flag.elapsedSec}s) — ${flag.reason.slice(0, 44)}`, x, y + 69);

      if (col === 1) {
        col = 0;
        y += 78;
        if (y > 220) {
          doc.addPage();
          y = 18;
        }
      } else {
        col = 1;
      }
    }
  }

  doc.save(`Proctor_Audit_${attempt.participantId}_${exam.code}.pdf`);
}
