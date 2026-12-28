/**
 * Shared Viva API Core Handler (ESM)
 *
 * Used identically by Vite dev middleware (vivaApiPlugin.ts),
 * standalone production server (server.cjs), and Vitest API tests.
 * Supports Google Gemini 3.5 structured JSON grading + deterministic offline fallback.
 */

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import util from 'util';

const execFileAsync = util.promisify(execFile);

function resolvePythonBin(cwd = process.cwd()) {
  const candidates = [
    path.resolve(cwd, '.venv', 'Scripts', 'python.exe'),
    path.resolve(cwd, '..', '2d model', '.venv', 'Scripts', 'python.exe')
  ];
  return candidates.find((p) => fs.existsSync(p)) || 'python';
}

export async function processTts(body, options = {}) {
  const { text, voice } = body || {};
  if (!text || typeof text !== 'string' || !text.trim()) {
    return { audioUrl: '' };
  }

  const cwd = options.cwd || process.cwd();
  const scriptPath = path.resolve(cwd, 'scripts', 'synthesize_voice.py');
  if (!fs.existsSync(scriptPath)) {
    return { audioUrl: '' };
  }

  const pythonBin = resolvePythonBin(cwd);
  try {
    const args = [scriptPath, text.trim()];
    if (voice && typeof voice === 'string') args.push(voice);
    const { stdout } = await execFileAsync(pythonBin, args, { timeout: 12000 });
    const audioUrl = (stdout.trim().split('\n').pop() || '').trim();
    return { audioUrl: audioUrl.startsWith('/') ? audioUrl : '' };
  } catch (err) {
    console.warn('TTS synthesis fallback (browser speechSynthesis will handle):', err?.message || err);
    return { audioUrl: '' };
  }
}

export function getGeminiKey(cwd = process.cwd()) {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  try {
    const envPath = path.resolve(cwd, '.env.local');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf-8');
      const match = content.match(/GEMINI_API_KEY=["']?([^"'\r\n]+)["']?/);
      if (match && match[1]) return match[1].trim();
    }
  } catch {
    // Ignore read error
  }
  return '';
}

export async function callGeminiText(systemInstruction, userPrompt, apiKey = getGeminiKey()) {
  if (!apiKey) return null;

  const models = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(6500),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.55,
            maxOutputTokens: 512
          }
        })
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text === 'string' && text.trim().length > 0) {
        return text.trim();
      }
    } catch {
      // Fall through to next model tier
    }
  }
  return null;
}

export function parseGeminiJsonReply(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.replace(/```json|```/gi, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim().length > 0) {
      const score = Number(parsed.rubricScore);
      return {
        reply: parsed.reply.trim(),
        rubricScore: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
        feedbackNote: typeof parsed.feedbackNote === 'string' ? parsed.feedbackNote.trim() : ''
      };
    }
  } catch {
    // Plain text fallback if model returned conversational text instead of JSON
    if (cleaned.length > 0 && !cleaned.startsWith('{')) {
      return {
        reply: cleaned,
        rubricScore: null,
        feedbackNote: ''
      };
    }
  }
  return null;
}

export function buildDeterministicQuestion(body) {
  const { nextState, node, nextNode, studentAnswer = '', friction, languageMode = 'english' } = body;
  const target = nextState === 'VERIFIED_ADVANCE' && nextNode ? nextNode : node;
  const title = target?.title || 'this module';
  const tradeoff = target?.keyTradeoff || 'latency vs reliability';
  const edgeCase = target?.edgeCase || 'an unexpected dependency failure';
  const variant = ((target?.askedQuestions?.length || 0) + studentAnswer.length) % 3;
  const isHinglish = languageMode === 'hinglish';

  switch (nextState) {
    case 'CALIBRATION':
      return isHinglish
        ? 'Namaste! Main Chetana hoon, aapki project defense examiner. Shuru karne se pehle, apne project ka main goal do line me batayein.'
        : 'Namaste! I am Chetana, your project defense examiner. Before we inspect your code, briefly introduce your project in two sentences.';
    case 'BASELINE_ASK':
      if (isHinglish) {
        return `"${title}" ko dekhte hue batayein ki is snippet me sabse pehle kya execute hota hai aur aapne ye design kyun chuna?`;
      }
      if (variant === 0) {
        return `Let's examine "${title}". Looking at your snippet, walk me through what executes first and why you structured it this way.`;
      }
      if (variant === 1) {
        return `In "${title}", how does your implementation behave on the happy path versus when inputs are missing or malformed?`;
      }
      return `Explain the core responsibility of "${title}" in your architecture and what data passes through it.`;
    case 'DEEP_PROBE':
      if (isHinglish) {
        return `Achha explanation hai. Ab thoda deep chalte hain—"${title}" me aapne ${tradeoff.toLowerCase()} ko kaise balance kiya?`;
      }
      if (variant === 0) {
        return `Good overview. Now go deeper on "${title}": how did you balance ${tradeoff.toLowerCase()} in your design?`;
      }
      return `If traffic to "${title}" jumps 10x tomorrow, which exact line in your snippet becomes the bottleneck first and why?`;
    case 'COGNITIVE_SCAFFOLD':
      return isHinglish
        ? `Koi baat nahi, aaram se sochein. Bas "${title}" me ${edgeCase.toLowerCase()} par dhyan dein—return karne se pehle ek safety check kya hoga?`
        : `Take a calm moment—no rush. Focus just on "${title}": think about ${edgeCase.toLowerCase()}. What single safeguard would you want right before returning a result?`;
    case 'COUNTERFACTUAL_CHALLENGE':
      return isHinglish
        ? `Ek minute rukiye—live what-if test karte hain "${title}" par. Maan lijiye ${edgeCase.toLowerCase()} abhi ho jaye, toh aapke code me sabse pehle kya fail hoga?`
        : `Hold right there—let's test a live what-if scenario on "${title}". Suppose ${edgeCase.toLowerCase()} happens mid-execution. Looking directly at your snippet, what breaks first and how would you patch it right now?`;
    case 'VERIFIED_ADVANCE':
      return isHinglish
        ? `Bahut badhiya, "${title}" clear hai. Ab aage badhte hain—"${nextNode?.title || 'next module'}" me main tradeoff kaise handle kiya gaya hai?`
        : `That's clear—"${title}" makes sense. Moving forward to the next part of your project: how does "${nextNode?.title || 'the next component'}" handle its main design tradeoff?`;
    case 'SESSION_COMPLETE':
      return isHinglish
        ? 'Dhanyavaad! Aapke project ke sabhi core modules cover ho gaye hain. Aapka scorecard aur PDF audit report taiyaar hai.'
        : 'Thank you! We have covered all core modules of your project. Your mastery scorecard and cognitive authenticity PDF report are ready.';
    default:
      return `Walk me through the critical logic in "${title}" and its main failure mode (Friction ${friction?.compositeFrictionScore ?? 0}/100).`;
  }
}

export async function processNextTurn(body, options = {}) {
  const {
    nextState,
    node,
    nextNode,
    studentAnswer = '',
    friction,
    reason = '',
    languageMode = 'english',
    proactiveInterrupt = false
  } = body || {};

  const activeNode = nextState === 'VERIFIED_ADVANCE' && nextNode ? nextNode : node;
  const previouslyAsked = activeNode?.askedQuestions || [];

  const langRule =
    languageMode === 'hinglish'
      ? 'Respond in warm, natural academic Hinglish (Romanized Hindi + English technical terms).'
      : 'Respond in crisp, natural spoken academic English.';

  const sysPrompt = `You are Chetana, an intelligent, calm, fair AI Oral Viva Examiner conducting a real-time Project & Code Defense.
Current State Machine Transition: ${nextState} (${reason})
Proactive Mid-Answer Interrupt: ${proactiveInterrupt ? 'YES (Candidate was reading off-screen before submitting)' : 'NO'}
Active Project Concept: ${activeNode?.title || 'Project Module'}
Code Snippet:\n${activeNode?.codeSnippet || 'N/A'}
Key Tradeoff: ${activeNode?.keyTradeoff || 'Correctness vs Latency'}
Edge Case: ${activeNode?.edgeCase || 'Dependency Failure'}
Live Telemetry: Cognitive Load=${friction?.cognitiveLoadScore ?? 0}/100, Reading Anomaly=${friction?.readingAnomalyScore ?? 0}/100.
Previously Asked Questions (DO NOT REPEAT OR PARAPHRASE THESE): ${JSON.stringify(previouslyAsked)}

RULES:
- ${langRule}
- Return ONLY valid JSON (no markdown fences) with exact keys:
  {"reply": "2 concise spoken sentences (max 45 words)", "rubricScore": <integer 0-100 grading candidate answer accuracy>, "feedbackNote": "<short 6-12 word evaluator note>"}
- Never mention "camera", "eyeball", "friction score", or accuse the student of cheating.
- If state is COUNTERFACTUAL_CHALLENGE: pose an immediate live "what-if" perturbation on their exact code snippet that cannot be answered from static notes.
- If state is COGNITIVE_SCAFFOLD: be encouraging and narrow the question to one simple intuitive step.
- If state is DEEP_PROBE: challenge their design tradeoff or scale bottleneck.`;

  const userPrompt = studentAnswer
    ? `Candidate just answered: "${studentAnswer}"\nGrade it and generate Chetana's immediate next viva response JSON.`
    : `Generate Chetana's immediate prompt JSON for state ${nextState}.`;

  const llmFn = options.callGeminiFn || callGeminiText;
  const geminiRaw = await llmFn(sysPrompt, userPrompt);
  const parsed = parseGeminiJsonReply(geminiRaw);

  if (parsed) {
    return {
      reply: parsed.reply,
      rubricScore: parsed.rubricScore,
      feedbackNote: parsed.feedbackNote,
      source: 'gemini'
    };
  }

  return {
    reply: buildDeterministicQuestion(body || {}),
    rubricScore: null,
    feedbackNote: proactiveInterrupt ? 'Live gaze-triggered counterfactual pivot' : 'Deterministic rubric fallback',
    source: 'deterministic'
  };
}

export async function processIngest(body, options = {}) {
  const { title = 'Submitted Project', rawText = '' } = body || {};
  const sysPrompt = `Extract 4 distinct technical Concept Nodes from this student project for an oral code defense viva.
Return ONLY valid JSON array of 4 objects with keys: "title", "summary", "codeSnippet", "keyTradeoff", "edgeCase". No markdown fences.`;

  const llmFn = options.callGeminiFn || callGeminiText;
  const geminiOut = await llmFn(sysPrompt, `Project: ${title}\n\n${String(rawText).slice(0, 6000)}`);

  let parsedNodes = null;
  if (geminiOut) {
    try {
      const cleaned = geminiOut.replace(/```json|```/gi, '').trim();
      const arr = JSON.parse(cleaned);
      if (Array.isArray(arr) && arr.length > 0) {
        parsedNodes = arr.slice(0, 5).map((n, idx) => ({
          id: `gemini-node-${idx + 1}`,
          title: String(n.title || `Concept ${idx + 1}`),
          summary: String(n.summary || ''),
          codeSnippet: String(n.codeSnippet || ''),
          keyTradeoff: String(n.keyTradeoff || ''),
          edgeCase: String(n.edgeCase || ''),
          status: 'untested',
          attempts: 0,
          askedQuestions: [],
          masteryScore: 0
        }));
      }
    } catch {
      parsedNodes = null;
    }
  }

  return { nodes: parsedNodes };
}

export function buildDeterministicMcqs(rawText = '', count = 5, title = 'Course Topic') {
  const sentences = String(rawText)
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24);

  const items = [];
  const limit = Math.max(1, Math.min(15, Number(count) || 5));

  for (let i = 0; i < limit; i++) {
    const src = sentences[i % Math.max(1, sentences.length)] || `${title} relies on modular verification and edge-case handling`;
    const words = src.split(/\s+/).filter((w) => w.length > 4);
    const keyConcept = words[Math.min(words.length - 1, 2)]?.replace(/[^a-zA-Z0-9_-]/g, '') || `Component ${i + 1}`;
    const diffs = ['easy', 'medium', 'hard'];
    items.push({
      id: `gen-q-${i + 1}`,
      prompt: `Regarding "${title}", which statement accurately reflects ${keyConcept} behavior?`,
      options: [
        src.length > 120 ? `${src.slice(0, 117)}...` : src,
        `It bypasses all validation checks to maximize throughput under ${keyConcept}`,
        `It disables error logging and retries indefinitely without backoff`,
        `It stores unencrypted credentials inside client-side static markup`
      ],
      correctIndex: 0,
      topic: keyConcept,
      difficulty: diffs[i % diffs.length],
      explanation: `Derived from submitted material: ${src.slice(0, 100)}`
    });
  }
  return items;
}

export async function processGenerateMcqs(body, options = {}) {
  const { title = 'Assessment Topic', rawText = '', count = 5 } = body || {};
  const targetCount = Math.max(1, Math.min(20, Number(count) || 5));

  const sysPrompt = `You are an engineering professor creating rigorous multiple-choice exam questions.
Generate ${targetCount} distinct technical MCQs grounded strictly in the provided material, spanning easy, medium, and hard difficulty.
Return ONLY a valid JSON array (no markdown fences) of objects with keys:
"prompt" (string), "options" (array of 4 strings), "correctIndex" (integer 0-3), "topic" (short string), "difficulty" ("easy"|"medium"|"hard"), "explanation" (1 sentence).`;

  const llmFn = options.callGeminiFn || callGeminiText;
  const geminiOut = await llmFn(
    sysPrompt,
    `Topic: ${title}\n\nSource Material:\n${String(rawText).slice(0, 7000)}`
  );

  if (geminiOut) {
    try {
      const cleaned = geminiOut.replace(/```json|```/gi, '').trim();
      const arr = JSON.parse(cleaned);
      if (Array.isArray(arr) && arr.length > 0) {
        const questions = arr.slice(0, targetCount).map((q, idx) => ({
          id: `ai-q-${Date.now()}-${idx + 1}`,
          prompt: String(q.prompt || `Question ${idx + 1}`),
          options:
            Array.isArray(q.options) && q.options.length >= 2
              ? q.options.slice(0, 4).map((o) => String(o))
              : ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex) || 0)),
          topic: String(q.topic || title),
          difficulty: ['easy', 'medium', 'hard'].includes(String(q.difficulty || '').toLowerCase())
            ? String(q.difficulty).toLowerCase()
            : idx % 3 === 0
            ? 'easy'
            : idx % 3 === 1
            ? 'medium'
            : 'hard',
          explanation: String(q.explanation || '')
        }));
        return { questions, source: 'gemini' };
      }
    } catch {
      // Fall through to deterministic extraction
    }
  }

  return {
    questions: buildDeterministicMcqs(rawText, targetCount, title),
    source: 'deterministic'
  };
}

export async function extractDocumentText(fileName = '', base64Data = '') {
  const cleanB64 = String(base64Data).includes(',') ? String(base64Data).split(',')[1] : String(base64Data);
  const buffer = Buffer.from(cleanB64, 'base64');
  const lower = String(fileName || '').toLowerCase();

  if (lower.endsWith('.pdf')) {
    const { extractText } = await import('unpdf');
    const res = await extractText(new Uint8Array(buffer), { mergePages: true });
    return { text: String(res?.text || '').trim(), pages: res?.totalPages || 1 };
  }

  if (lower.endsWith('.docx')) {
    const mammoth = await import('mammoth');
    const fn = mammoth.extractRawText || mammoth.default?.extractRawText;
    const res = await fn({ buffer });
    return { text: String(res?.value || '').trim() };
  }

  return { text: buffer.toString('utf-8').trim() };
}
