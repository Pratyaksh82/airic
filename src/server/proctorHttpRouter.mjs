/**
 * Shared Proctoring HTTP + SSE Router (ESM)
 * Mounted identically by Vite dev middleware (vivaApiPlugin.ts) and production server.cjs.
 */

import fs from 'fs';
import { globalProctorStore } from './proctorStore.mjs';
import { extractDocumentText, processGenerateMcqs } from './vivaCoreHandler.mjs';

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export async function handleProctorRoute(req, res, store = globalProctorStore) {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (!urlPath.startsWith('/api/proctor')) {
    return false;
  }

  const method = (req.method || 'GET').toUpperCase();

  // 1. Real-time SSE stream for Conductor Live Monitor
  if (urlPath === '/api/proctor/stream' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const unsubscribe = store.subscribeSse(res);
    req.on('close', unsubscribe);
    return true;
  }

  // 2. Evidence screenshot download / inline display
  const evidenceMatch = urlPath.match(/^\/api\/proctor\/evidence\/([^/]+)\/([^/]+)\/([^/]+)$/);
  if (evidenceMatch && method === 'GET') {
    const [, examSeg, pidSeg, fileSeg] = evidenceMatch;
    const fullPath = store.resolveEvidenceFile(examSeg, pidSeg, fileSeg);
    if (!fullPath) {
      sendJson(res, 404, { error: 'Screenshot not found' });
      return true;
    }
    const mime = fullPath.endsWith('.png')
      ? 'image/png'
      : fullPath.endsWith('.webm')
      ? 'audio/webm'
      : fullPath.endsWith('.ogg')
      ? 'audio/ogg'
      : fullPath.endsWith('.m4a')
      ? 'audio/mp4'
      : fullPath.endsWith('.wav')
      ? 'audio/wav'
      : 'image/jpeg';
    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(fullPath).pipe(res);
    return true;
  }

  // 3. List or Create Exams
  if (urlPath === '/api/proctor/exams') {
    if (method === 'GET') {
      sendJson(res, 200, { exams: store.listExams() });
      return true;
    }
    if (method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const exam = store.createExam(body);
        sendJson(res, 201, { exam });
      } catch (err) {
        sendJson(res, 400, { error: err?.message || 'Invalid exam payload' });
      }
      return true;
    }
  }

  // 4. AI MCQ Generation & PDF/DOCX Document Text Extraction
  if (urlPath === '/api/proctor/extract-document' && method === 'POST') {
    try {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const extracted = await extractDocumentText(body.fileName, body.base64Data);
      sendJson(res, 200, { ...extracted, fileName: body.fileName || 'document' });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Failed to extract document text' });
    }
    return true;
  }

  if (urlPath === '/api/proctor/generate-mcqs' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await processGenerateMcqs(body);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { error: err?.message || 'Failed to generate MCQs' });
    }
    return true;
  }

  // 5. Join Exam by Code
  const joinMatch = urlPath.match(/^\/api\/proctor\/exams\/([^/]+)\/join$/);
  if (joinMatch && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const joined = store.joinExam(joinMatch[1], body.participantId, body.participantName);
      if (!joined) {
        sendJson(res, 404, { error: 'Exam code not found' });
        return true;
      }
      sendJson(res, 200, joined);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Invalid join payload' });
    }
    return true;
  }

  // 6. Monitor snapshot for an Exam (or all)
  const monitorMatch = urlPath.match(/^\/api\/proctor\/exams\/([^/]+)\/monitor$/);
  if (monitorMatch && method === 'GET') {
    const snap = store.getMonitorSnapshot(monitorMatch[1] === 'all' ? '' : monitorMatch[1]);
    sendJson(res, 200, snap);
    return true;
  }

  // 7. Single Exam Lookup / Delete
  const examMatch = urlPath.match(/^\/api\/proctor\/exams\/([^/]+)$/);
  if (examMatch) {
    if (method === 'GET') {
      const exam = store.getExamByCodeOrId(examMatch[1]);
      if (!exam) {
        sendJson(res, 404, { error: 'Exam not found' });
        return true;
      }
      sendJson(res, 200, { exam });
      return true;
    }
    if (method === 'DELETE') {
      const removed = store.deleteExam(examMatch[1]);
      sendJson(res, removed ? 200 : 404, { ok: removed });
      return true;
    }
  }

  // 8. Attempt Progress / Submit
  const progressMatch = urlPath.match(/^\/api\/proctor\/attempts\/([^/]+)\/progress$/);
  if (progressMatch && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const updated = store.updateAttemptProgress(progressMatch[1], body);
      if (!updated) {
        sendJson(res, 404, { error: 'Attempt not found' });
        return true;
      }
      sendJson(res, 200, updated);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Invalid progress payload' });
    }
    return true;
  }

  // 9. Attach delayed 3.5s audio snippet to an existing flag
  const flagAudioMatch = urlPath.match(/^\/api\/proctor\/flags\/([^/]+)\/audio$/);
  if (flagAudioMatch && method === 'POST') {
    try {
      const body = await readJsonBody(req, 8 * 1024 * 1024);
      const updated = store.attachFlagAudio(flagAudioMatch[1], body.audioDataUrl);
      if (!updated) {
        sendJson(res, 404, { error: 'Flag or audio payload invalid' });
        return true;
      }
      sendJson(res, 200, updated);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Invalid audio payload' });
    }
    return true;
  }

  // 10. Record Flag + Screenshot Evidence
  if (urlPath === '/api/proctor/flags' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = store.recordFlag(body);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Invalid flag payload' });
    }
    return true;
  }

  sendJson(res, 404, { error: 'Unknown proctor endpoint' });
  return true;
}
