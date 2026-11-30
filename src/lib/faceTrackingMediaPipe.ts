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

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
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
  private isLoaded = false;

  public currentMetrics: FaceTrackingMetrics = {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    leftEyeBlink: 0,
    rightEyeBlink: 0,
    jawOpen: 0,
    mouthSmile: 0,
    isFaceDetected: false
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
        numFaces: 1
      });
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

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false
      });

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

  private startTrackingLoop(): void {
    let lastVideoTime = -1;

    const processFrame = () => {
      if (!this.isRunning || !this.videoElement) return;

      if (this.videoElement.readyState >= 2 && this.faceLandmarker) {
        const now = performance.now();

        if (this.videoElement.currentTime !== lastVideoTime) {
          lastVideoTime = this.videoElement.currentTime;

          try {
            const results = this.faceLandmarker.detectForVideo(this.videoElement, now);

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
                rawOcular
              };
            } else {
              this.currentMetrics = {
                ...this.currentMetrics,
                isFaceDetected: false,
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
