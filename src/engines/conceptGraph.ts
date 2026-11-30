/**
 * Artifact-Grounded Concept Graph Engine (Layer 3 — AIRIC AI Viva System)
 *
 * Eliminates static/repeated question banks by ingesting a candidate's
 * project code, README, or architecture notes and extracting 4-6 testable
 * Concept Nodes with code snippets, design tradeoffs, and edge cases.
 */

export type ConceptNodeStatus = 'untested' | 'probing' | 'verified' | 'flagged';

export interface ConceptNode {
  id: string;
  title: string;
  summary: string;
  codeSnippet: string;
  keyTradeoff: string;
  edgeCase: string;
  status: ConceptNodeStatus;
  attempts: number;
  askedQuestions: string[];
  masteryScore: number; // 0-100
}

export interface ProjectArtifact {
  id: string;
  title: string;
  domain: string;
  rawText: string;
  nodes: ConceptNode[];
}

export const SAMPLE_PROJECTS: ProjectArtifact[] = [
  {
    id: 'redis-auth-cache',
    title: 'Distributed Auth & Redis Cache Service',
    domain: 'Backend Systems & Security',
    rawText: `Express/TypeScript authentication gateway using JWT access tokens, Redis session cache, and PostgreSQL fallback.`,
    nodes: [
      {
        id: 'node-cache-fallback',
        title: 'Cache-Aside Fallback & Failover',
        summary: 'Reads user session from Redis before querying PostgreSQL on cache miss.',
        codeSnippet: `async function getSession(userId: string) {
  const cached = await redis.get(\`sess:\${userId}\`);
  if (cached) return JSON.parse(cached);
  const dbRow = await pg.query('SELECT * FROM sessions WHERE user_id = $1', [userId]);
  await redis.setEx(\`sess:\${userId}\`, 300, JSON.stringify(dbRow.rows[0]));
  return dbRow.rows[0];
}`,
        keyTradeoff: 'TTL freshness vs. database read load (thundering herd on expiry).',
        edgeCase: 'Redis server crashes or dbRow.rows[0] is undefined (null caching).',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-jwt-revocation',
        title: 'JWT Statelessness vs. Instant Revocation',
        summary: 'Balances stateless JWT verification with Redis token blocklist for logouts.',
        codeSnippet: `export async function verifyAuth(token: string) {
  const payload = jwt.verify(token, process.env.JWT_SECRET!);
  const isBlocked = await redis.get(\`bl:\${payload.jti}\`);
  if (isBlocked) throw new Error('Token revoked');
  return payload;
}`,
        keyTradeoff: 'Pure stateless speed vs. extra Redis lookup per protected request.',
        edgeCase: 'Clock skew across distributed nodes or missing jti claim.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-rate-limit',
        title: 'Sliding-Window Login Rate Limiter',
        summary: 'Protects /login against brute-force attacks using atomic Redis counters.',
        codeSnippet: `const count = await redis.incr(\`rl:\${ip}\`);
if (count === 1) await redis.expire(\`rl:\${ip}\`, 60);
if (count > 10) return res.status(429).json({ error: 'Too many attempts' });`,
        keyTradeoff: 'Fixed-window boundary burst vs. Redis sorted-set sliding window cost.',
        edgeCase: 'Process crash between INCR and EXPIRE leaving a permanent key.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-sql-safety',
        title: 'Parameterized Queries & Error Leakage',
        summary: 'Prevents SQL injection and hides internal stack traces from API responses.',
        codeSnippet: `try {
  return await pg.query('SELECT id, role FROM users WHERE email = $1', [email]);
} catch (err) {
  logger.error({ err, emailHash: hash(email) });
  throw new PublicApiError(500, 'Authentication unavailable');
}`,
        keyTradeoff: 'Detailed debugging logs vs. zero PII/schema exposure.',
        edgeCase: 'Connection pool exhaustion under concurrent login spikes.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      }
    ]
  },
  {
    id: 'realtime-vision-pipeline',
    title: 'Real-Time Edge Vision & Audio Pipeline',
    domain: 'AI / Computer Vision Engineering',
    rawText: `Browser WASM facial landmark tracker fused with Web Audio pitch/VAD analysis and deterministic state control.`,
    nodes: [
      {
        id: 'node-frame-budget',
        title: '30 FPS Camera Sampling & Filtering',
        summary: 'Processes webcam frames in browser RAM and smooths jitter with One-Euro filtering.',
        codeSnippet: `const cutoff = minCutoff + beta * Math.abs(velocity);
const alpha = 1 / (1 + (1 / (2 * Math.PI * cutoff)) / dt);
filtered = alpha * raw + (1 - alpha) * prev;`,
        keyTradeoff: 'Noise smoothing vs. response latency on sudden eye shifts.',
        edgeCase: 'Frame drops when CPU load spikes or tab loses focus.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-head-decouple',
        title: 'Head-Pose Decoupled Gaze Vector',
        summary: 'Subtracts 3D head yaw/pitch rotation so head nods do not fake eye sweeps.',
        codeSnippet: `const yawComp = clamp(headYawDeg / 45, -0.5, 0.5);
const gazeX = clamp(irisRatioX + yawComp * 0.35, -1, 1);`,
        keyTradeoff: 'Robustness to posture changes vs. extreme-angle landmark loss.',
        edgeCase: 'Spectacles glare or dim backlighting obscuring the iris.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-vad-gating',
        title: 'Adaptive Noise Floor & VAD Gating',
        summary: 'Calibrates ambient room noise in the first second to avoid false vocal tremor.',
        codeSnippet: `const isVoiced = rawRms > noiseFloor * 2.5 && zcr > 0.02 && zcr < 0.45;
if (!isVoiced) silenceFrames++;`,
        keyTradeoff: 'Filtering fan/AC noise vs. clipping soft-spoken candidates.',
        edgeCase: 'Sudden background speech or microphone auto-gain shifts.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-deterministic-guard',
        title: 'Deterministic State Guardrails vs. Raw LLM',
        summary: 'Uses explicit thresholds rather than letting an LLM guess integrity flags.',
        codeSnippet: `if (readingAnomalyScore >= 58) return 'COUNTERFACTUAL_CHALLENGE';
if (cognitiveLoadScore >= 60) return 'COGNITIVE_SCAFFOLD';`,
        keyTradeoff: 'Auditable fairness & reproducibility vs. nuanced edge flexibility.',
        edgeCase: 'Threshold boundary oscillation around 58–60 without EMA smoothing.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      }
    ]
  },
  {
    id: 'python-ml-attendance',
    title: 'Smart Attendance & Anti-Spoof Classifier (Python)',
    domain: 'Python ML & Computer Vision',
    rawText: `Python FastAPI service running face embeddings, blink-based liveness detection, and SQLite attendance logging.`,
    nodes: [
      {
        id: 'node-liveness-ear',
        title: 'Eye Aspect Ratio (EAR) Blink Liveness',
        summary: 'Detects genuine human blinking to block printed photo spoofing attacks.',
        codeSnippet: `def eye_aspect_ratio(eye):
    A = dist.euclidean(eye[1], eye[5])
    B = dist.euclidean(eye[2], eye[4])
    C = dist.euclidean(eye[0], eye[3])
    return (A + B) / (2.0 * C)`,
        keyTradeoff: 'Low EAR threshold false negatives with glasses vs. spoof rejection.',
        edgeCase: 'Replay video attack on a high-brightness phone screen.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-embedding-match',
        title: 'Cosine Similarity & Unknown Thresholding',
        summary: 'Matches 128-D face vectors against enrolled students using normalized cosine distance.',
        codeSnippet: `scores = np.dot(known_vecs, query_vec)
best_idx = int(np.argmax(scores))
if scores[best_idx] < 0.62:
    return {"match": "UNKNOWN", "confidence": float(scores[best_idx])}`,
        keyTradeoff: 'Strict threshold (0.62) security vs. lighting variation tolerance.',
        edgeCase: 'Identical twins or low-light webcam motion blur.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      },
      {
        id: 'node-idempotent-log',
        title: 'Idempotent Attendance Deduplication',
        summary: 'Prevents duplicate database inserts when a student stands in front of the camera for 10s.',
        codeSnippet: `INSERT INTO attendance (student_id, session_date, marked_at)
VALUES (?, ?, ?)
ON CONFLICT(student_id, session_date) DO NOTHING;`,
        keyTradeoff: 'Single-table unique constraint simplicity vs. multi-lecture periods.',
        edgeCase: 'SQLite write lock contention when 5 cameras flush simultaneously.',
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      }
    ]
  }
];

/**
 * Deterministic local parser that converts any user-pasted code, README,
 * or project description into 4 structured Concept Nodes (fallback when offline
 * or starting instantaneously before Gemini enrichment).
 */
export function buildLocalConceptGraph(title: string, rawText: string): ProjectArtifact {
  const cleaned = rawText.trim();
  const blocks = cleaned
    .split(/\n{2,}|(?=^(?:function |async function |export |class |def |#{1,3} ))/m)
    .map((b) => b.trim())
    .filter((b) => b.length > 24);

  const selected = blocks.slice(0, 4);
  if (selected.length === 0) {
    selected.push(cleaned || 'Core system architecture and data flow.');
  }

  const nodes: ConceptNode[] = selected.map((block, idx) => {
    const firstLine = block.split('\n')[0].replace(/^[#*`\s]+/, '').slice(0, 56);
    const snippetLines = block.split('\n').slice(0, 8).join('\n');
    return {
      id: `custom-node-${idx + 1}`,
      title: firstLine || `Core Module ${idx + 1}`,
      summary: `Submitted artifact segment ${idx + 1} covering ${firstLine || 'implementation logic'}.`,
      codeSnippet: snippetLines,
      keyTradeoff: 'Correctness, latency, and maintainability under real inputs.',
      edgeCase: 'Null/empty input, concurrency race, or dependency failure.',
      status: 'untested',
      attempts: 0,
      askedQuestions: [],
      masteryScore: 0
    };
  });

  return {
    id: `custom-${Date.now()}`,
    title: title.trim() || 'Submitted Student Project',
    domain: 'Custom Project Defense',
    rawText: cleaned,
    nodes
  };
}
