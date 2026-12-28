export function getGeminiKey(cwd?: string): string;

export function callGeminiText(
  systemInstruction: string,
  userPrompt: string,
  apiKey?: string
): Promise<string | null>;

export function parseGeminiJsonReply(rawText: string | null): {
  reply: string;
  rubricScore: number | null;
  feedbackNote: string;
} | null;

export function buildDeterministicQuestion(body: Record<string, any>): string;

export function processNextTurn(
  body: Record<string, any>,
  options?: { callGeminiFn?: (sys: string, usr: string) => Promise<string | null> }
): Promise<{
  reply: string;
  rubricScore: number | null;
  feedbackNote: string;
  source: 'gemini' | 'deterministic';
}>;

export function processIngest(
  body: Record<string, any>,
  options?: { callGeminiFn?: (sys: string, usr: string) => Promise<string | null> }
): Promise<{ nodes: any[] | null }>;

export function processTts(
  body: Record<string, any>,
  options?: { cwd?: string }
): Promise<{ audioUrl: string }>;

export function processGenerateMcqs(
  body: Record<string, any>,
  options?: { callGeminiFn?: (sys: string, usr: string) => Promise<string | null> }
): Promise<{ questions: any[]; source: 'gemini' | 'deterministic' }>;

export function extractDocumentText(
  fileName?: string,
  base64Data?: string
): Promise<{ text: string; pages?: number }>;
