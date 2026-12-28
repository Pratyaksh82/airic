export class ProctorStore {
  constructor(baseDir?: string);
  listExams(): any[];
  getExamByCodeOrId(codeOrId: string): any | null;
  createExam(input: Record<string, any>): any;
  deleteExam(examId: string): boolean;
  joinExam(codeOrId: string, participantIdRaw: string, participantNameRaw?: string): { exam: any; attempt: any } | null;
  updateAttemptProgress(attemptId: string, payload?: Record<string, any>): { attempt: any; mcqResult: any } | null;
  recordFlag(payload?: Record<string, any>): { flag: any; attempt: any | null };
  attachFlagAudio(flagId: string, audioDataUrl: string): { flag: any; attempt: any } | null;
  getMonitorSnapshot(examIdOrCode?: string): { exam: any | null; attempts: any[] };
  resolveEvidenceFile(examSegment: string, participantSegment: string, fileName: string): string | null;
}

export const globalProctorStore: ProctorStore;
