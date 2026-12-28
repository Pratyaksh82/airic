/**
 * Local MediaPipe FaceLandmarker Bridge (AIRIC AI Viva Assessment System)
 *
 * Uses @mediapipe/tasks-vision with local /models/wasm and /models/face_landmarker.task
 * (100% on-device in browser RAM — zero video leaves the device).
 * Extracts:
 *  - 3D Head Pose (yawDeg, pitchDeg, rollDeg) from 4x4 transformation matrix
 *  - Normalized Iris-in-Eye Gaze Vectors (landmarks 468-477 vs eye corners)
 *  - ARKit Gaze & Blink Blendshapes
 */

import { FaceLandmarker, FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import { RawOcularSample } from '../engines/ocularKinematics';

export interface FaceTrackingMetrics {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  leftEyeBlink: number;
  rightEyeBlink: number;
  jawOpen: number;
  mouthSmile: number;
  isFaceDetected: boolean;
  faceCount?: number;
  personCount?: number;
  detectedObjects?: string[];
  cameraObstructed?: boolean;
  rawOcular?: RawOcularSample;
}

export type TrackingCallback = (metrics: FaceTrackingMetrics) => void;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class MediaPipeFaceTracker {
  private videoElement: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private isRunning = false;
  private animFrameId: number | null = null;
  private onMetricsUpdate: TrackingCallback | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private objectDetector: ObjectDetector | null = null;
  private isLoaded = false;
  private lastObjectCheckMs = 0;
  private lastLumaCheckMs = 0;
  private latestDetectedObjects: string[] = [];
  private latestPersonCount = 0;
  private latestCameraObstructed = false;
  private lumaCanvas: HTMLCanvasElement | null = null;

  public currentMetrics: FaceTrackingMetrics = {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    leftEyeBlink: 0,
    rightEyeBlink: 0,
    jawOpen: 0,
    mouthSmile: 0,
    isFaceDetected: false,
    faceCount: 0,
    personCount: 0,
    detectedObjects: [],
    cameraObstructed: false
  };

  public async loadMediaPipe(): Promise<boolean> {
    if (this.isLoaded && this.faceLandmarker) return true;
    try {
      const filesetResolver = await FilesetResolver.forVisionTasks('/models/wasm');
      this.faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
        baseOptions: {
          modelAssetPath: '/models/face_landmarker.task',
          delegate: 'CPU'
        },
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        runningMode: 'VIDEO',
        numFaces: 3
      });

      try {
        this.objectDetector = await ObjectDetector.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: '/models/efficientdet_lite0.tflite',
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          scoreThreshold: 0.42,
          maxResults: 6
        });
      } catch (objErr) {
        console.warn('ObjectDetector optional load skipped:', objErr);
      }

      this.isLoaded = true;
      return true;
    } catch (e) {
      console.warn('MediaPipe local WASM fallback:', e);
      return false;
    }
  }

  public async startWebcam(
    videoEl: HTMLVideoElement,
    callback: TrackingCallback
  ): Promise<boolean> {
    this.videoElement = videoEl;
    this.onMetricsUpdate = callback;

    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    try {
      const hasLiveStream =
        this.stream &&
        this.stream.getVideoTracks().some((track) => track.readyState === 'live');

      if (!hasLiveStream) {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false
        });
      }

      this.videoElement.srcObject = this.stream;
      await this.videoElement.play();
      this.isRunning = true;

      await this.loadMediaPipe();
      this.startTrackingLoop();
      return true;
    } catch (err) {
      console.error('Webcam permission error or camera not found:', err);
      return false;
    }
  }

  public stopWebcam(): void {
    this.isRunning = false;
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoElement) {
      this.videoElement.srcObject = null;
    }
    this.currentMetrics = {
      ...this.currentMetrics,
      isFaceDetected: false,
      rawOcular: {
        timestampMs: performance.now(),
        faceDetected: false,
        headPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
        irisGaze: { x: 0, y: 0 },
        blendshapes: {
          lookInLeft: 0,
          lookOutLeft: 0,
          lookInRight: 0,
          lookOutRight: 0,
          lookUp: 0,
          lookDown: 0,
          blinkLeft: 0,
          blinkRight: 0
        }
      }
    };
    if (this.onMetricsUpdate) {
      this.onMetricsUpdate(this.currentMetrics);
    }
  }

  /**
   * Computes normalized iris-in-eye position [-1, +1] using MediaPipe 478 landmarks:
   *  - Right eye (subject's right): corners 33 (outer), 133 (inner), lids 159 (top), 145 (bottom), iris center 468
   *  - Left eye (subject's left): corners 362 (inner), 263 (outer), lids 386 (top), 374 (bottom), iris center 473
   */
  private extractIrisRatio(landmarks: { x: number; y: number }[]): { x: number; y: number } {
    if (!landmarks || landmarks.length < 474) {
      return { x: 0, y: 0 };
    }

    const computeEye = (
      leftCornerIdx: number,
      rightCornerIdx: number,
      topLidIdx: number,
      bottomLidIdx: number,
      irisIdx: number
    ) => {
      const cL = landmarks[leftCornerIdx];
      const cR = landmarks[rightCornerIdx];
      const tL = landmarks[topLidIdx];
      const bL = landmarks[bottomLidIdx];
      const iris = landmarks[irisIdx];

      const minX = Math.min(cL.x, cR.x);
      const maxX = Math.max(cL.x, cR.x);
      const width = Math.max(1e-4, maxX - minX);
      const centerX = (minX + maxX) * 0.5;
      const rx = ((iris.x - centerX) / (width * 0.5));

      const minY = Math.min(tL.y, bL.y);
      const maxY = Math.max(tL.y, bL.y);
      const height = Math.max(1e-4, maxY - minY);
      const centerY = (minY + maxY) * 0.5;
      const ry = ((iris.y - centerY) / (height * 0.5));

      return {
        x: clamp(rx * 1.4, -1, 1),
        y: clamp(ry * 1.2, -1, 1)
      };
    };

    const rightEye = computeEye(33, 133, 159, 145, 468);
    const leftEye = computeEye(362, 263, 386, 374, 473);

    // Mirror X for natural user-space direction (left = negative, right = positive)
    return {
      x: clamp(-((rightEye.x + leftEye.x) * 0.5), -1, 1),
      y: clamp((rightEye.y + leftEye.y) * 0.5, -1, 1)
    };
  }

  private checkCameraObstruction(video: HTMLVideoElement): boolean {
    if (typeof document === 'undefined' || video.videoWidth === 0) return false;
    if (!this.lumaCanvas) {
      this.lumaCanvas = document.createElement('canvas');
      this.lumaCanvas.width = 32;
      this.lumaCanvas.height = 24;
    }
    const ctx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    let sumSq = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += luma;
      sumSq += luma * luma;
    }
    const mean = sum / pixels;
    const variance = sumSq / pixels - mean * mean;
    return mean < 12 || variance < 12;
  }

  private startTrackingLoop(): void {
    let lastVideoTime = -1;

    const processFrame = () => {
      if (!this.isRunning || !this.videoElement) return;

      if (this.videoElement.readyState >= 2 && this.faceLandmarker) {
        const now = performance.now();

        if (this.videoElement.currentTime !== lastVideoTime) {
          lastVideoTime = this.videoElement.currentTime;

          // Periodic throttled ObjectDetector (~1.4 FPS) for devices/books/extra people
          if (this.objectDetector && now - this.lastObjectCheckMs >= 720) {
            this.lastObjectCheckMs = now;
            try {
              const objRes = this.objectDetector.detectForVideo(this.videoElement, now);
              const labels: string[] = [];
              let pCount = 0;
              for (const det of objRes.detections || []) {
                const cat = det.categories?.[0];
                if (!cat) continue;
                const label = (cat.categoryName || '').toLowerCase();
                if (label === 'person') pCount++;
                if (['cell phone', 'laptop', 'book', 'tv', 'remote', 'keyboard'].includes(label)) {
                  if (!labels.includes(label)) labels.push(label);
                }
              }
              this.latestDetectedObjects = labels;
              this.latestPersonCount = pCount;
            } catch {
              // Ignore transient object detector error
            }
          }

          if (now - this.lastLumaCheckMs >= 1000) {
            this.lastLumaCheckMs = now;
            this.latestCameraObstructed = this.checkCameraObstruction(this.videoElement);
          }

          try {
            const results = this.faceLandmarker.detectForVideo(this.videoElement, now);
            const faceCount = results?.faceLandmarks?.length ?? 0;

            if (results && results.faceBlendshapes && results.faceBlendshapes.length > 0) {
              const blendshapes = results.faceBlendshapes[0].categories;
              const bMap = new Map<string, number>();
              blendshapes.forEach((b) => bMap.set(b.categoryName, b.score));

              const eyeBlinkLeft = bMap.get('eyeBlinkLeft') || 0;
              const eyeBlinkRight = bMap.get('eyeBlinkRight') || 0;
              const jawOpen = bMap.get('jawOpen') || 0;
              const mouthSmile =
                ((bMap.get('mouthSmileLeft') || 0) + (bMap.get('mouthSmileRight') || 0)) * 0.5;

              const lookInLeft = bMap.get('eyeLookInLeft') || 0;
              const lookOutLeft = bMap.get('eyeLookOutLeft') || 0;
              const lookInRight = bMap.get('eyeLookInRight') || 0;
              const lookOutRight = bMap.get('eyeLookOutRight') || 0;
              const lookUp =
                ((bMap.get('eyeLookUpLeft') || 0) + (bMap.get('eyeLookUpRight') || 0)) * 0.5;
              const lookDown =
                ((bMap.get('eyeLookDownLeft') || 0) + (bMap.get('eyeLookDownRight') || 0)) * 0.5;

              let yawDeg = 0;
              let pitchDeg = 0;
              let rollDeg = 0;

              if (results.facialTransformationMatrixes && results.facialTransformationMatrixes.length > 0) {
                const matrix = results.facialTransformationMatrixes[0].data;
                pitchDeg = -Math.asin(clamp(matrix[6], -1, 1)) * (180 / Math.PI);
                yawDeg = Math.atan2(matrix[2], matrix[10]) * (180 / Math.PI);
                rollDeg = Math.atan2(matrix[4], matrix[5]) * (180 / Math.PI);
              }

              const clampedYaw = clamp(yawDeg, -35, 35);
              const clampedPitch = clamp(pitchDeg, -30, 30);
              const clampedRoll = clamp(rollDeg, -25, 25);

              const landmarks = results.faceLandmarks?.[0] || [];
              const irisGaze = this.extractIrisRatio(landmarks);

              const rawOcular: RawOcularSample = {
                timestampMs: now,
                faceDetected: true,
                headPose: {
                  yawDeg: clampedYaw,
                  pitchDeg: clampedPitch,
                  rollDeg: clampedRoll
                },
                irisGaze,
                blendshapes: {
                  lookInLeft,
                  lookOutLeft,
                  lookInRight,
                  lookOutRight,
                  lookUp,
                  lookDown,
                  blinkLeft: eyeBlinkLeft,
                  blinkRight: eyeBlinkRight
                }
              };

              this.currentMetrics = {
                yawDeg: clampedYaw,
                pitchDeg: clampedPitch,
                rollDeg: clampedRoll,
                leftEyeBlink: eyeBlinkLeft,
                rightEyeBlink: eyeBlinkRight,
                jawOpen,
                mouthSmile,
                isFaceDetected: true,
                faceCount,
                personCount: this.latestPersonCount,
                detectedObjects: this.latestDetectedObjects,
                cameraObstructed: this.latestCameraObstructed,
                rawOcular
              };
            } else {
              this.currentMetrics = {
                ...this.currentMetrics,
                isFaceDetected: false,
                faceCount: 0,
                personCount: this.latestPersonCount,
                detectedObjects: this.latestDetectedObjects,
                cameraObstructed: this.latestCameraObstructed,
                rawOcular: {
                  timestampMs: now,
                  faceDetected: false,
                  headPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
                  irisGaze: { x: 0, y: 0 },
                  blendshapes: {
                    lookInLeft: 0,
                    lookOutLeft: 0,
                    lookInRight: 0,
                    lookOutRight: 0,
                    lookUp: 0,
                    lookDown: 0,
                    blinkLeft: 0,
                    blinkRight: 0
                  }
                }
              };
            }
          } catch {
            // Frame skip on transient decode hiccup
          }
        }
      }

      if (this.onMetricsUpdate) {
        this.onMetricsUpdate(this.currentMetrics);
      }

      this.animFrameId = requestAnimationFrame(processFrame);
    };

    this.animFrameId = requestAnimationFrame(processFrame);
  }
}

export const globalFaceTracker = new MediaPipeFaceTracker();
