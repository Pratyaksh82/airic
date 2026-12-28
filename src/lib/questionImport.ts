import { McqQuestion, QuestionDifficulty } from '../types/proctor';

function normalizeDifficulty(raw?: string): QuestionDifficulty | undefined {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'easy' || s === 'medium' || s === 'hard') return s;
  return undefined;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCorrectToken(raw: string, optionCount: number): number {
  const clean = String(raw || '').trim().toUpperCase();
  if (/^[A-D]$/.test(clean)) {
    return Math.min(optionCount - 1, clean.charCodeAt(0) - 65);
  }
  const num = Number(clean);
  if (Number.isFinite(num)) {
    // Support 0-based (0..3) or 1-based (1..4)
    if (num >= 1 && num <= optionCount && clean !== '0') {
      // If string explicitly says 4 on a 4-option question, treat 1..4 as 1-based unless 0 was seen
      return Math.min(optionCount - 1, Math.max(0, num - 1));
    }
    return Math.min(optionCount - 1, Math.max(0, num));
  }
  return 0;
}

export function parseImportedQuestions(rawContent: string, fileName = ''): McqQuestion[] {
  const trimmed = rawContent.trim();
  if (!trimmed) return [];

  // 1. JSON format
  if (fileName.toLowerCase().endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
      return arr
        .filter((q: any) => q && typeof q.prompt === 'string' && q.prompt.trim().length > 0)
        .map((q: any, idx: number) => {
          const opts =
            Array.isArray(q.options) && q.options.length >= 2
              ? q.options.slice(0, 4).map((o: any) => String(o).trim())
              : ['Option A', 'Option B', 'Option C', 'Option D'];
          const rawCorr = q.correctIndex ?? q.correct ?? q.answer ?? 0;
          const corrIdx =
            typeof rawCorr === 'number'
              ? Math.max(0, Math.min(opts.length - 1, rawCorr))
              : parseCorrectToken(String(rawCorr), opts.length);
          return {
            id: String(q.id || `imp-json-${Date.now()}-${idx + 1}`),
            prompt: q.prompt.trim(),
            options: opts,
            correctIndex: corrIdx,
            topic: q.topic ? String(q.topic).trim() : undefined,
            difficulty: normalizeDifficulty(q.difficulty) || 'medium',
            explanation: q.explanation ? String(q.explanation).trim() : undefined
          };
        });
    } catch {
      // Fall through to CSV/Aiken
    }
  }

  // 2. Aiken / Plain-Text Block Format (Question + A./B./C./D. + ANSWER: X)
  if (/(^|\n)\s*ANSWER\s*:/im.test(trimmed)) {
    const blocks = trimmed.split(/\r?\n\s*\r?\n+/);
    const parsed: McqQuestion[] = [];
    blocks.forEach((block, bIdx) => {
      const lines = block
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 3) return;
      const answerLine = lines.find((l) => /^ANSWER\s*:/i.test(l));
      const diffLine = lines.find((l) => /^DIFFICULTY\s*:/i.test(l));
      const optionLines = lines.filter((l) => /^[A-Da-d][).]\s+/.test(l));
      const promptLines = lines.filter(
        (l) =>
          !/^ANSWER\s*:/i.test(l) &&
          !/^DIFFICULTY\s*:/i.test(l) &&
          !/^[A-Da-d][).]\s+/.test(l)
      );
      if (promptLines.length === 0 || optionLines.length < 2) return;

      const options = optionLines
        .slice(0, 4)
        .map((l) => l.replace(/^[A-Da-d][).]\s+/, '').trim());
      const ansToken = answerLine ? answerLine.replace(/^ANSWER\s*:\s*/i, '').trim() : 'A';
      const diffVal = diffLine
        ? normalizeDifficulty(diffLine.replace(/^DIFFICULTY\s*:\s*/i, ''))
        : undefined;
      parsed.push({
        id: `imp-aiken-${Date.now()}-${bIdx + 1}`,
        prompt: promptLines.join(' '),
        options,
        correctIndex: parseCorrectToken(ansToken, options.length),
        difficulty: diffVal || 'medium'
      });
    });
    if (parsed.length > 0) return parsed;
  }

  // 3. CSV Format: prompt,optionA,optionB,optionC,optionD,correct,topic
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader =
    firstCols[0]?.includes('prompt') ||
    firstCols[0]?.includes('question') ||
    firstCols.some((c) => c.includes('option'));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  // Check if numeric answers use 0-based indexing across the sheet
  const usesZeroIndex = dataLines.some((l) => splitCsvLine(l)[5]?.trim() === '0');

  const out: McqQuestion[] = [];
  dataLines.forEach((line, idx) => {
    const cols = splitCsvLine(line);
    if (cols.length < 3 || !cols[0]) return;
    const opts = cols.slice(1, 5).filter((o) => o.length > 0);
    if (opts.length < 2) return;
    const rawAns = cols[5] || 'A';
    let corrIdx = 0;
    if (usesZeroIndex && /^\d+$/.test(rawAns.trim())) {
      corrIdx = Math.max(0, Math.min(opts.length - 1, Number(rawAns.trim())));
    } else {
      corrIdx = parseCorrectToken(rawAns, opts.length);
    }

    out.push({
      id: `imp-csv-${Date.now()}-${idx + 1}`,
      prompt: cols[0],
      options: opts,
      correctIndex: corrIdx,
      topic: cols[6] || undefined,
      difficulty: normalizeDifficulty(cols[7]) || 'medium',
      explanation: cols[8] || undefined
    });
  });

  return out;
}

export const SAMPLE_CSV_TEMPLATE = `prompt,optionA,optionB,optionC,optionD,correct,topic,difficulty
"Which data structure gives O(1) average lookup?","Hash Table","Binary Search Tree","Linked List","Stack","A","Data Structures","easy"
"Which HTTP status code indicates Unauthorized?","200","401","404","500","B","Web Security","medium"
`;
