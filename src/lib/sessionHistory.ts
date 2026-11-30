/**
 * LocalStorage Persistence for Completed Viva Sessions (Faculty Review History)
 */

import { ConceptNode } from '../engines/conceptGraph';
import { StateTransitionEvent } from '../engines/vivaStateMachine';

export interface SavedVivaSession {
  id: string;
  candidateName: string;
  projectTitle: string;
  completedAtIso: string;
  durationSec: number;
  overallMastery: number;
  meanCognitiveLoad: number;
  meanReadingAnomaly: number;
  counterfactualCount: number;
  authenticityVerdict: 'High Authenticity' | 'Verified with Scaffolding' | 'Needs Manual Review';
  nodes: ConceptNode[];
  transitions: StateTransitionEvent[];
}

const STORAGE_KEY = 'chetana_vivaguard_sessions_v1';

export function computeAuthenticityVerdict(
  meanReadingAnomaly: number,
  counterfactualCount: number,
  overallMastery: number
): SavedVivaSession['authenticityVerdict'] {
  if (meanReadingAnomaly >= 52 || (counterfactualCount >= 2 && overallMastery < 55)) {
    return 'Needs Manual Review';
  }
  if (counterfactualCount >= 1 || overallMastery < 70) {
    return 'Verified with Scaffolding';
  }
  return 'High Authenticity';
}

export function loadVivaSessions(): SavedVivaSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVivaSession(session: SavedVivaSession): SavedVivaSession[] {
  const existing = loadVivaSessions().filter((s) => s.id !== session.id);
  const next = [session, ...existing].slice(0, 20);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
  return next;
}

export function clearVivaSessions(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}
