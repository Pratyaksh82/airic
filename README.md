# Chetana VivaGuard — AIRIC AI Viva Assessment & Cognitive Authentication System

Closed-loop Project & Code Defense oral examination system linking real-time ocular kinematics, acoustic speech biomarkers, a Dual-Axis Cognitive Friction Engine, a Gaze-Triggered State Machine, and the Chetana 2D Examiner stage.

## Architecture (4 Patent-Aligned Layers)
1. **Vision & Acoustic Kinematics (`src/engines/ocularKinematics.ts`, `src/lib/faceTrackingMediaPipe.ts`, `src/engines/acousticVivaTracker.ts`):**
   - Local MediaPipe `FaceLandmarker` (478 landmarks + iris centers `468–477` + ARKit gaze/blink blendshapes + 4×4 head pose) running 100% in browser RAM.
   - `OneEuroFilter1D` smoothing + I-DT fixation segmentation separating natural upward thinking aversion from horizontal reading-sweeps and sustained off-screen dwells.
   - Acoustic VAD onset latency, pause ratio, and vocal tremor tracking via `emo-voice`.
2. **Dual-Axis Cognitive Friction Engine (`src/engines/cognitiveFrictionEngine.ts`):**
   - **Axis X (`cognitiveLoadScore`)**: Recall effort & hesitation → triggers fair conceptual scaffolding.
   - **Axis Y (`readingAnomalyScore`)**: Horizontal reading-sweeps, off-screen dwell, and blink suppression → triggers live counterfactual challenges.
3. **Zero-Repeat Concept Graph & Gaze State Machine (`src/engines/conceptGraph.ts`, `src/engines/vivaStateMachine.ts`, `src/server/vivaCoreHandler.mjs`):**
   - Extracts Concept Nodes from uploaded source files or pasted project notes (TypeScript, Python, Java, Markdown) — zero static question banks.
   - Proactive mid-answer interruption when sustained reading anomalies occur, plus Gemini 3.5 structured rubric grading with offline fallback.
4. **Chetana 2D Examiner & Faculty Observer HUD (`src/components/`):**
   - 60 FPS Kyoto-style 2D avatar stage with English/Hinglish voice synthesis, live Gaze Reticle, Sensor PIP landmark overlay, State Audit Log, Session History, and PDF Cognitive Authenticity Audit export.

## Quick Start
```bash
npm install
# Optional: add GEMINI_API_KEY=... inside .env.local for live Gemini 3.5 probing
npm run dev
```
Open `http://localhost:5175` in Chrome or Edge.

## Production Server & Tests
```bash
npm test          # Run Vitest unit, API, and UI component test suites
npm run build     # Type-check and build optimized production chunks into dist/
npm start         # Run standalone Node production server on port 5175 (0.0.0.0)
```

## Deploying on Render
1. Push this repository to GitHub (`.env.local` and `*.pdf` are ignored).
2. In Render, choose **New + -> Blueprint** (uses `render.yaml`) or **Web Service** targeting this repository:
   - **Build Command:** `npm install --include=dev && npm run build`
   - **Start Command:** `npm start`
3. Under **Environment**, add `GEMINI_API_KEY` (copied from `.env.example` locally, never committed to Git).
