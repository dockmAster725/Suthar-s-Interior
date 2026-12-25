/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {MotionConfig} from 'motion/react';
import {ArrowUpRight, Mail, Menu, MessageCircle, Phone, X} from 'lucide-react';
import {ConsultationModal} from './components/ConsultationModal';
import {LegalModal, type LegalDocType} from './components/LegalModal';
import {ModularTeaserSection} from './components/ModularTeaserSection';
import {TestimonialsAndMapSection} from './components/TestimonialsAndMapSection';
import {WhatWeOfferSection} from './components/WhatWeOfferSection';
import {WhyModularPage} from './components/WhyModularPage';
import {OFFERINGS, OFFERING_TITLES, PROCESS_STEPS, STUDIO_CONTACT} from './data/siteData';
import {FRAME_PATHS_HD, FRAME_PATHS_MOBILE} from './frames';
import {
  CLEAN_CORRIDOR_END,
  CLEAN_ENTRY_END,
  CLEAN_FRAME_COUNT,
  CLEAN_ORIG_INDICES,
} from './walkthroughMeta';

type PageRoute = 'home' | 'modular';

const NAV_ITEMS: ReadonlyArray<{id: PageRoute; label: string; href: string}> = [
  {id: 'home', label: 'Home', href: '#home'},
  {id: 'modular', label: 'Why Modular Furniture', href: '#why-modular'},
] as const;

const CURRENT_YEAR = new Date().getFullYear();
const YEARS_OF_CRAFT = Math.max(13, CURRENT_YEAR - 2013);

const STUDIO_PILLARS = [
  'Master Joinery',
  'Spatial Balance',
  'Turnkey Execution',
] as const;

const IMMEDIATE_NEXT_URLS: readonly string[] = [
  '/assets/modular/slide-1-kitchen.webp',
  '/assets/modular/slide-2-edge-banded.webp',
  '/assets/modular/slide-2-carpenter-cut.webp',
] as const;

const PREFETCH_ASSET_URLS: readonly string[] = Array.from(
  new Set([
    ...OFFERINGS.map((o) => o.image),
    ...PROCESS_STEPS.map((p) => p.photo),
    '/assets/opt/villa-fluted-hearth.webp',
    '/assets/opt/villa-courtyard-cta.webp',
    '/assets/opt/ahmedabad-vector-map.webp',
    '/assets/opt/studio-logo.webp?v=2',
  ]),
);

type LoadedFrame = ImageBitmap | HTMLImageElement;

function getFrameSize(frame: LoadedFrame): {width: number; height: number} {
  if ('naturalWidth' in frame) {
    return {width: frame.naturalWidth, height: frame.naturalHeight};
  }
  return {width: frame.width, height: frame.height};
}

function progressToCleanIndex(progress: number): number {
  const maxIdx = Math.max(0, CLEAN_FRAME_COUNT - 1);
  if (progress <= 0.78) {
    return (progress / 0.78) * CLEAN_ENTRY_END;
  }
  if (progress <= 0.91) {
    return CLEAN_ENTRY_END + ((progress - 0.78) / 0.13) * (CLEAN_CORRIDOR_END - CLEAN_ENTRY_END);
  }
  return CLEAN_CORRIDOR_END + ((progress - 0.91) / 0.09) * (maxIdx - CLEAN_CORRIDOR_END);
}

function getMobileFocalPan(progress: number): number {
  // Subtle balanced camera pan keeping doorway, seating core, dining turn, kitchen arch, and suite corridor centered
  if (progress < 0.25) return 0.5;
  if (progress < 0.55) {
    const t = (progress - 0.25) / 0.3;
    return 0.5 - 0.04 * Math.sin(t * Math.PI);
  }
  if (progress < 0.8) {
    const t = (progress - 0.55) / 0.25;
    return 0.5 + 0.04 * Math.sin(t * Math.PI);
  }
  return 0.5;
}

function computeCoverCrop(
  imgW: number,
  imgH: number,
  canvasWidth: number,
  canvasHeight: number,
  progress: number,
) {
  const canvasRatio = canvasWidth / canvasHeight;
  const imgRatio = imgW / imgH;

  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;

  if (imgRatio > canvasRatio) {
    sw = imgH * canvasRatio;
    const focalPan = canvasRatio < 1 ? getMobileFocalPan(progress) : 0.5;
    sx = (imgW - sw) * focalPan;
  } else {
    sh = imgW / canvasRatio;
    sy = (imgH - sh) * 0.5;
  }

  return {sx, sy, sw, sh, uOffset: sx / imgW, vOffset: sy / imgH, uScale: sw / imgW, vScale: sh / imgH};
}

interface GpuFrameRenderer {
  draw(key: string, frame: LoadedFrame, canvasW: number, canvasH: number, progress: number): void;
  resize(canvasW: number, canvasH: number): void;
  dispose(): void;
}

function createGpuFrameRenderer(
  canvas: HTMLCanvasElement,
  maxGpuTextures: number,
): GpuFrameRenderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  const vsSrc = `#version 300 es
    in vec2 a_pos;
    uniform vec2 u_uvOffset;
    uniform vec2 u_uvScale;
    out vec2 v_uv;
    void main() {
      vec2 rawUv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      v_uv = u_uvOffset + rawUv * u_uvScale;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }`;
  const fsSrc = `#version 300 es
    precision mediump float;
    uniform sampler2D u_tex;
    in vec2 v_uv;
    out vec4 outColor;
    void main() {
      outColor = texture(u_tex, v_uv);
    }`;

  const compile = (type: number, src: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }

  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(prog, 'a_pos');
  const uUvOffset = gl.getUniformLocation(prog, 'u_uvOffset');
  const uUvScale = gl.getUniformLocation(prog, 'u_uvScale');
  const uTex = gl.getUniformLocation(prog, 'u_tex');

  gl.useProgram(prog);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(uTex, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);

  const texCache = new Map<string, WebGLTexture>();

  const getTexture = (key: string, frame: LoadedFrame): WebGLTexture | null => {
    const cached = texCache.get(key);
    if (cached) {
      texCache.delete(key);
      texCache.set(key, cached);
      return cached;
    }

    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);

    texCache.set(key, tex);
    while (texCache.size > maxGpuTextures) {
      const oldest = texCache.keys().next().value;
      if (oldest === undefined) break;
      const oldTex = texCache.get(oldest);
      texCache.delete(oldest);
      if (oldTex) gl.deleteTexture(oldTex);
    }
    return tex;
  };

  return {
    draw(key, frame, canvasW, canvasH, progress) {
      const {width: imgW, height: imgH} = getFrameSize(frame);
      if (!imgW || !imgH || !canvasW || !canvasH) return;
      const tex = getTexture(key, frame);
      if (!tex) return;

      const {uOffset, vOffset, uScale, vScale} = computeCoverCrop(imgW, imgH, canvasW, canvasH, progress);
      gl.viewport(0, 0, canvasW, canvasH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform2f(uUvOffset, uOffset, vOffset);
      gl.uniform2f(uUvScale, uScale, vScale);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    resize(canvasW, canvasH) {
      gl.viewport(0, 0, canvasW, canvasH);
    },
    dispose() {
      for (const tex of texCache.values()) gl.deleteTexture(tex);
      texCache.clear();
      if (quadBuf) gl.deleteBuffer(quadBuf);
      gl.deleteProgram(prog);
    },
  };
}

function drawCoverFrame2D(
  ctx: CanvasRenderingContext2D,
  frame: LoadedFrame,
  canvasWidth: number,
  canvasHeight: number,
  progress: number,
) {
  const {width: imgW, height: imgH} = getFrameSize(frame);
  if (!imgW || !imgH || !canvasWidth || !canvasHeight) return;
  const {sx, sy, sw, sh} = computeCoverCrop(imgW, imgH, canvasWidth, canvasHeight, progress);
  ctx.drawImage(frame, Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh), 0, 0, canvasWidth, canvasHeight);
}

function findNearestFrame(
  fastFrames: Array<LoadedFrame | null>,
  targetIndex: number,
): {index: number; frame: LoadedFrame} | null {
  const exact = fastFrames[targetIndex];
  if (exact) return {index: targetIndex, frame: exact};

  for (let offset = 1; offset < fastFrames.length; offset++) {
    const prev = targetIndex - offset;
    if (prev >= 0 && fastFrames[prev]) {
      return {index: prev, frame: fastFrames[prev]!};
    }
    const next = targetIndex + offset;
    if (next < fastFrames.length && fastFrames[next]) {
      return {index: next, frame: fastFrames[next]!};
    }
  }
  return null;
}

interface WalkthroughStageProps {
  onExploreServices: () => void;
  reducedMotionRef: React.MutableRefObject<boolean>;
}

function WalkthroughStage({onExploreServices, reducedMotionRef}: WalkthroughStageProps) {
  const walkthroughRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);

  const {initialFrameSrc, useMobilePack, packTag, allowHdSettle} = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        initialFrameSrc: FRAME_PATHS_HD[0],
        useMobilePack: false,
        packTag: 'hd' as const,
        allowHdSettle: true,
      };
    }
    const conn = (
      navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}
    ).connection;
    const lowBandwidth =
      Boolean(conn?.saveData) ||
      conn?.effectiveType === '2g' ||
      conn?.effectiveType === 'slow-2g' ||
      conn?.effectiveType === '3g';
    const isMobileScreen = window.innerWidth < 768;
    const useMob = lowBandwidth || isMobileScreen;
    return {
      initialFrameSrc: useMob ? FRAME_PATHS_MOBILE[0] : FRAME_PATHS_HD[0],
      useMobilePack: useMob,
      packTag: useMob ? ('mob' as const) : ('hd' as const),
      allowHdSettle: !lowBandwidth,
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const walkthrough = walkthroughRef.current;
    if (!canvas || !walkthrough) return;

    const maxGpuTextures = useMobilePack ? 52 : 84;
    const gpuRenderer = createGpuFrameRenderer(canvas, maxGpuTextures);
    const ctx2d = gpuRenderer ? null : canvas.getContext('2d', {alpha: false});
    if (!gpuRenderer && !ctx2d) return;

    const totalFrames = CLEAN_FRAME_COUNT;
    const frameBlobs: Array<Blob | null> = new Array(totalFrames).fill(null);
    const fastFrames: Array<LoadedFrame | null> = new Array(totalFrames).fill(null);
    const decodingFlags = new Uint8Array(totalFrames);
    const decodedSet = new Set<number>();
    const maxLiveBitmaps = useMobilePack ? 80 : 140;

    // Upgrade settled keyframes from 1440x810 masters only after scrolling stops cleanly
    const hdPaths = FRAME_PATHS_HD;
    const hdCache = new Map<number, LoadedFrame>();
    const maxHdCache = useMobilePack ? 4 : 12;
    let hdAbort: AbortController | null = null;
    let settleTimer: number | null = null;
    let scrollIdleTimer: number | null = null;
    let warmTimer: number | null = null;

    const streamAbort = new AbortController();
    let activeDecodes = 0;

    let disposed = false;
    let walkthroughTop = 0;
    let scrollableHeight = 1;
    let lastViewportWidth = window.innerWidth;
    let lastDrawnIndex = -1;
    let lastDrawnProgress = -1;
    let lastDrawnIsHd = false;
    let rafId: number | null = null;
    let hasPaintedOnce = false;
    let isPortrait = window.innerHeight > window.innerWidth;

    let targetProgress = 0;
    let displayProgress = 0;
    let lastTickMs = 0;
    let lastTargetProgress = 0;
    let scrollDir = 1;
    let isActivelyScrolling = false;
    let warmupStarted = false;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = reducedMotionQuery.matches;

    if (ctx2d) {
      ctx2d.imageSmoothingEnabled = true;
      ctx2d.imageSmoothingQuality = 'low';
    }

    const measureLayout = () => {
      const rect = walkthrough.getBoundingClientRect();
      walkthroughTop = rect.top + window.scrollY;
      scrollableHeight = Math.max(1, walkthrough.offsetHeight - window.innerHeight);
      isPortrait = window.innerHeight > window.innerWidth;
    };

    const getProgress = () => {
      const scrolledInside = Math.min(Math.max(window.scrollY - walkthroughTop, 0), scrollableHeight);
      return Math.min(Math.max(scrolledInside / scrollableHeight, 0), 1);
    };

    const touchHdCache = (index: number, frame: LoadedFrame) => {
      if (hdCache.has(index)) hdCache.delete(index);
      hdCache.set(index, frame);
      while (hdCache.size > maxHdCache) {
        const oldestKey = hdCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldFrame = hdCache.get(oldestKey);
        hdCache.delete(oldestKey);
        if (oldFrame && 'close' in oldFrame) oldFrame.close();
      }
    };

    const evictDistantBitmaps = (centerIdx: number) => {
      if (decodedSet.size <= maxLiveBitmaps) return;
      let farthestIdx = -1;
      let farthestDist = -1;
      for (const idx of decodedSet) {
        // Keep opening 24 frames resident for instant return-to-top
        if (idx < 24) continue;
        const dist = Math.abs(idx - centerIdx);
        if (dist > farthestDist) {
          farthestDist = dist;
          farthestIdx = idx;
        }
      }
      if (farthestIdx >= 0 && farthestDist > 35) {
        const old = fastFrames[farthestIdx];
        fastFrames[farthestIdx] = null;
        decodedSet.delete(farthestIdx);
        if (old && 'close' in old) old.close();
      }
    };

    const paint = (progress: number, allowHd: boolean, force = false) => {
      const clamped = Math.min(Math.max(progress, 0), 1);
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${clamped})`;
      }

      const targetIdx = Math.min(
        Math.max(Math.round(progressToCleanIndex(clamped)), 0),
        totalFrames - 1,
      );
      const hdMatch = allowHd ? hdCache.get(targetIdx) : undefined;
      const panChanged = isPortrait && Math.abs(clamped - lastDrawnProgress) >= 0.002;

      if (!force && !panChanged && targetIdx === lastDrawnIndex) {
        if (!hdMatch || lastDrawnIsHd) return;
      }

      const match = hdMatch
        ? {index: targetIdx, frame: hdMatch}
        : findNearestFrame(fastFrames, targetIdx);
      if (!match) return;

      const isHd = Boolean(hdMatch);
      if (gpuRenderer) {
        const key = `${isHd ? 'hd' : 'f'}-${match.index}`;
        gpuRenderer.draw(key, match.frame, canvas.width, canvas.height, clamped);
      } else if (ctx2d) {
        drawCoverFrame2D(ctx2d, match.frame, canvas.width, canvas.height, clamped);
      }

      lastDrawnIndex = match.index;
      lastDrawnProgress = clamped;
      lastDrawnIsHd = isHd;

      if (!hasPaintedOnce) {
        hasPaintedOnce = true;
        setCanvasReady(true);
      }
    };

    const scheduleHdUpgrade = (targetIndex: number) => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (hdAbort) {
        hdAbort.abort();
        hdAbort = null;
      }
      const origIdx = CLEAN_ORIG_INDICES[targetIndex];
      if (!allowHdSettle || origIdx === undefined || origIdx < 0 || hdCache.has(targetIndex)) {
        return;
      }

      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        if (disposed || isActivelyScrolling) return;

        const url = hdPaths[origIdx];
        if (!url) return;

        const controller = new AbortController();
        hdAbort = controller;

        if (typeof createImageBitmap === 'function') {
          fetch(url, {signal: controller.signal})
            .then((res) => {
              if (!res.ok) throw new Error(`HD fetch ${res.status}`);
              return res.blob();
            })
            .then((blob) => createImageBitmap(blob))
            .then((bitmap) => {
              if (disposed || controller.signal.aborted || isActivelyScrolling) {
                bitmap.close();
                return;
              }
              touchHdCache(targetIndex, bitmap);
              const nowIdx = Math.round(progressToCleanIndex(targetProgress));
              if (nowIdx === targetIndex) {
                paint(displayProgress, true, true);
              }
            })
            .catch(() => {});
        } else {
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
          img.onload = () => {
            if (disposed || controller.signal.aborted) return;
            touchHdCache(targetIndex, img);
            const nowIdx = Math.round(progressToCleanIndex(targetProgress));
            if (nowIdx === targetIndex) {
              paint(displayProgress, true, true);
            }
          };
        }
      }, 360);
    };

    const pickNextDecodeIndex = (): number => {
      const centerIdx = Math.min(
        Math.max(Math.round(progressToCleanIndex(targetProgress)), 0),
        totalFrames - 1,
      );

      // Urgently prioritize exact active frame & immediate lookahead
      const lookMax = isActivelyScrolling ? 10 : 32;
      for (let step = 0; step <= lookMax; step++) {
        const ahead = centerIdx + step * scrollDir;
        if (ahead >= 0 && ahead < totalFrames && frameBlobs[ahead] && !fastFrames[ahead] && !decodingFlags[ahead]) {
          return ahead;
        }
        const behind = centerIdx - step * scrollDir;
        if (behind >= 0 && behind < totalFrames && frameBlobs[behind] && !fastFrames[behind] && !decodingFlags[behind]) {
          return behind;
        }
      }

      // While user is scrolling actively, NEVER saturate background threads with distant frames
      if (isActivelyScrolling) return -1;

      // Quiet fill of remaining buffered frames
      for (let i = 0; i < totalFrames; i++) {
        if (frameBlobs[i] && !fastFrames[i] && !decodingFlags[i]) {
          return i;
        }
      }
      return -1;
    };

    const pumpDecodes = () => {
      if (disposed) return;
      const limit = isActivelyScrolling ? 2 : hasPaintedOnce ? 2 : 3;
      while (activeDecodes < limit) {
        const index = pickNextDecodeIndex();
        if (index < 0) break;
        const blob = frameBlobs[index];
        if (!blob) break;

        decodingFlags[index] = 1;
        activeDecodes++;

        if (typeof createImageBitmap === 'function') {
          createImageBitmap(blob)
            .then((bitmap) => {
              activeDecodes--;
              decodingFlags[index] = 0;
              if (disposed) {
                bitmap.close();
                return;
              }
              const old = fastFrames[index];
              if (old && 'close' in old) old.close();
              fastFrames[index] = bitmap;
              decodedSet.add(index);

              const activeIdx = Math.round(progressToCleanIndex(displayProgress));
              evictDistantBitmaps(activeIdx);

              if (!hasPaintedOnce || Math.abs(index - activeIdx) <= 2) {
                paint(displayProgress, !isActivelyScrolling, true);
              }
              pumpDecodes();
            })
            .catch(() => {
              activeDecodes--;
              decodingFlags[index] = 0;
              pumpDecodes();
            });
        } else {
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            URL.revokeObjectURL(url);
            activeDecodes--;
            decodingFlags[index] = 0;
            if (disposed) return;
            fastFrames[index] = img;
            decodedSet.add(index);
            if (!hasPaintedOnce) paint(displayProgress, true, true);
            pumpDecodes();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            activeDecodes--;
            decodingFlags[index] = 0;
            pumpDecodes();
          };
          img.src = url;
        }
      }
    };

    const scheduleTick = () => {
      if (disposed || rafId !== null) return;
      rafId = requestAnimationFrame(renderTick);
    };

    const renderTick = (nowMs: number) => {
      rafId = null;
      if (disposed) return;

      const dt = lastTickMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - lastTickMs) / 1000)) : 1 / 60;
      lastTickMs = nowMs;

      targetProgress = getProgress();
      const diff = targetProgress - displayProgress;

      // High-stiffness ease (rate=34) keeps touch/trackpad instant while turning wheel clicks into crisp 60/120fps motion
      if (reducedMotionRef.current || Math.abs(diff) <= 0.00025) {
        displayProgress = targetProgress;
        paint(displayProgress, true);
        const settledIdx = Math.min(
          Math.max(Math.round(progressToCleanIndex(displayProgress)), 0),
          totalFrames - 1,
        );
        scheduleHdUpgrade(settledIdx);
        return;
      }

      const alpha = 1 - Math.exp(-34 * dt);
      displayProgress += diff * alpha;
      paint(displayProgress, false);

      // Pre-decode up to 6 frames ahead of scroll before the camera lands on them
      const curIdx = Math.min(
        Math.max(Math.round(progressToCleanIndex(displayProgress)), 0),
        totalFrames - 1,
      );
      const lookIdx = Math.min(Math.max(curIdx + scrollDir * 5, 0), totalFrames - 1);
      if (!fastFrames[curIdx] || !fastFrames[lookIdx]) {
        pumpDecodes();
      }

      scheduleTick();
    };

    const onScroll = () => {
      if (disposed) return;
      const nextTarget = getProgress();
      if (nextTarget !== lastTargetProgress) {
        scrollDir = nextTarget > lastTargetProgress ? 1 : -1;
        lastTargetProgress = nextTarget;
      }
      targetProgress = nextTarget;
      isActivelyScrolling = true;
      if (hdAbort) {
        hdAbort.abort();
        hdAbort = null;
      }
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (scrollIdleTimer !== null) window.clearTimeout(scrollIdleTimer);
      scrollIdleTimer = window.setTimeout(() => {
        scrollIdleTimer = null;
        isActivelyScrolling = false;
        pumpDecodes();
        const settledIdx = Math.min(
          Math.max(Math.round(progressToCleanIndex(displayProgress)), 0),
          totalFrames - 1,
        );
        scheduleHdUpgrade(settledIdx);
      }, 110);

      scheduleTick();
    };

    const applyCanvasSize = () => {
      measureLayout();
      const width = window.innerWidth;
      const height = window.innerHeight;
      // WebGL2 draws crisp 1.5x Retina viewport in <0.15ms on GPU without Skia overhead
      let dpr = Math.min(window.devicePixelRatio || 1, gpuRenderer ? 1.5 : 1.0);
      const maxPixels = gpuRenderer
        ? useMobilePack
          ? 780_000
          : 2_100_000
        : useMobilePack
          ? 520_000
          : 1_200_000;
      if (width * height * dpr * dpr > maxPixels) {
        dpr = Math.max(0.85, Math.sqrt(maxPixels / Math.max(1, width * height)));
      }
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));

      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        if (gpuRenderer) {
          gpuRenderer.resize(pixelWidth, pixelHeight);
        } else if (ctx2d) {
          ctx2d.imageSmoothingEnabled = true;
          ctx2d.imageSmoothingQuality = 'low';
        }
        paint(displayProgress, !isActivelyScrolling, true);
      }
    };

    const handleResize = () => {
      const nextWidth = window.innerWidth;
      if (useMobilePack && nextWidth === lastViewportWidth) {
        measureLayout();
        return;
      }
      lastViewportWidth = nextWidth;
      applyCanvasSize();
      scheduleTick();
    };

    const streamPack = async (
      url: string,
      priority: 'high' | 'low',
      prefetched?: Promise<Response>,
      eagerDecode = false,
    ) => {
      let response: Response;
      if (prefetched) {
        try {
          response = await prefetched;
        } catch {
          response = await fetch(url, {
            signal: streamAbort.signal,
            priority,
          } as RequestInit & {priority?: string});
        }
      } else {
        response = await fetch(url, {
          signal: streamAbort.signal,
          priority,
        } as RequestInit & {priority?: string});
      }
      if (disposed || !response.ok) return;

      const maxFrameBytes = 2 * 1024 * 1024;
      const pushFrame = (idx: number, bytes: Uint8Array) => {
        if (disposed || idx < 0 || idx >= totalFrames || frameBlobs[idx]) return;
        frameBlobs[idx] = new Blob([bytes.slice()], {type: 'image/webp'});
        if (eagerDecode || idx < 45) pumpDecodes();
      };

      const reader = response.body?.getReader();
      if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer());
        const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        let pos = 0;
        while (pos + 8 <= buf.byteLength && !disposed) {
          const frameIdx = view.getUint32(pos, true);
          const byteLen = view.getUint32(pos + 4, true);
          pos += 8;
          if (byteLen === 0 || byteLen > maxFrameBytes || frameIdx >= totalFrames) break;
          if (pos + byteLen > buf.byteLength) break;
          pushFrame(frameIdx, buf.subarray(pos, pos + byteLen));
          pos += byteLen;
        }
        pumpDecodes();
        return;
      }

      let capacity = 256 * 1024;
      let buffer = new Uint8Array(capacity);
      let start = 0;
      let end = 0;

      const appendChunk = (chunk: Uint8Array) => {
        const unread = end - start;
        if (unread + chunk.byteLength > capacity) {
          const nextCap = Math.max(capacity * 2, unread + chunk.byteLength);
          const nextBuf = new Uint8Array(nextCap);
          if (unread > 0) nextBuf.set(buffer.subarray(start, end), 0);
          buffer = nextBuf;
          capacity = nextCap;
          start = 0;
          end = unread;
        } else if (end + chunk.byteLength > capacity) {
          if (unread > 0) buffer.copyWithin(0, start, end);
          start = 0;
          end = unread;
        }
        buffer.set(chunk, end);
        end += chunk.byteLength;
      };

      while (!disposed) {
        const {done, value} = await reader.read();
        if (value && value.byteLength > 0) {
          appendChunk(value);
          while (end - start >= 8) {
            const view = new DataView(buffer.buffer, buffer.byteOffset + start, 8);
            const frameIdx = view.getUint32(0, true);
            const byteLen = view.getUint32(4, true);
            if (byteLen === 0 || byteLen > maxFrameBytes || frameIdx >= totalFrames) {
              return;
            }
            if (end - start < 8 + byteLen) break;
            const payloadStart = start + 8;
            const payloadEnd = payloadStart + byteLen;
            pushFrame(frameIdx, buffer.subarray(payloadStart, payloadEnd));
            start = payloadEnd;
          }
        }
        if (done) break;
      }
      pumpDecodes();
    };

    const warmSectionImagesIdle = () => {
      if (disposed || !allowHdSettle || warmupStarted) return;
      warmupStarted = true;
      const allUrls = [...IMMEDIATE_NEXT_URLS, ...PREFETCH_ASSET_URLS];
      let cursor = 0;
      const step = async () => {
        while (!disposed && cursor < allUrls.length) {
          if (isActivelyScrolling) {
            warmTimer = window.setTimeout(() => void step(), 180);
            return;
          }
          const url = allUrls[cursor++];
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
          try {
            if (typeof img.decode === 'function') await img.decode();
          } catch {}
        }
      };
      void step();
    };

    const loadAllFrames = async () => {
      const openUrl = `/assets/packs/${packTag}-fast-open.pak`;
      const restUrl = `/assets/packs/${packTag}-fast-rest.pak`;

      const winPrefetch = window as Window & {
        __SUTHAR_FAST_PREFETCH__?: {tag?: string; promise?: Promise<Response>};
      };
      const bag = winPrefetch.__SUTHAR_FAST_PREFETCH__;
      let earlyOpenPromise: Promise<Response> | undefined;
      if (bag && bag.tag === packTag) {
        earlyOpenPromise = bag.promise;
        delete winPrefetch.__SUTHAR_FAST_PREFETCH__;
      }

      // Stream & decode opening 45 frames first with zero background noise
      await streamPack(openUrl, 'high', earlyOpenPromise, true).catch(() => undefined);
      if (disposed) return;

      if (allowHdSettle && !isActivelyScrolling && Math.round(progressToCleanIndex(targetProgress)) === 0) {
        scheduleHdUpgrade(0);
      }

      // Buffer remaining 226 WebP blobs silently in RAM and decode cleanly during idle moments
      await streamPack(restUrl, 'low', undefined, false).catch(() => undefined);
      if (disposed) return;

      warmTimer = window.setTimeout(warmSectionImagesIdle, 350);
    };

    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
    };

    measureLayout();
    targetProgress = getProgress();
    displayProgress = targetProgress;
    applyCanvasSize();
    paint(displayProgress, true, true);
    void loadAllFrames();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureLayout();
      });
      resizeObserver.observe(walkthrough);
    }

    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('resize', handleResize, {passive: true});
    reducedMotionQuery.addEventListener('change', handleMotionChange);

    return () => {
      disposed = true;
      streamAbort.abort();
      hdAbort?.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (scrollIdleTimer !== null) window.clearTimeout(scrollIdleTimer);
      if (warmTimer !== null) window.clearTimeout(warmTimer);
      frameBlobs.fill(null);
      decodedSet.clear();
      for (const frame of fastFrames) {
        if (frame && 'close' in frame) frame.close();
      }
      fastFrames.fill(null);
      for (const frame of hdCache.values()) {
        if ('close' in frame) frame.close();
      }
      hdCache.clear();
      gpuRenderer?.dispose();
      resizeObserver?.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', handleResize);
      reducedMotionQuery.removeEventListener('change', handleMotionChange);
    };
  }, [allowHdSettle, packTag, reducedMotionRef, useMobilePack]);

  return (
    <div ref={walkthroughRef} className="relative w-full">
      {/* Sticky Full-Viewport Walkthrough Stage */}
      <div className="sticky top-0 z-0 h-lvh w-full overflow-hidden bg-[#0b0907]">
        <img
          src={initialFrameSrc}
          alt="Suthar's Interior residence entrance walkthrough"
          decoding="sync"
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-center ${
            canvasReady ? 'hidden' : 'block'
          }`}
        />

        <canvas
          ref={canvasRef}
          aria-label="Scroll-driven architectural house walkthrough"
          className="pointer-events-none block h-full w-full"
        />

        {/* Single lightweight directional scrim per viewport to eliminate stacked gradient overdraw */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 hidden bg-[linear-gradient(90deg,rgba(10,8,6,0.74)_0%,rgba(10,8,6,0.34)_38%,rgba(10,8,6,0.06)_66%,rgba(10,8,6,0)_100%),linear-gradient(180deg,rgba(8,6,4,0.5)_0%,rgba(8,6,4,0)_18%,rgba(8,6,4,0)_76%,rgba(8,6,4,0.72)_100%)] md:block"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-[linear-gradient(180deg,rgba(11,9,7,0.74)_0%,rgba(11,9,7,0.14)_28%,rgba(11,9,7,0.16)_60%,rgba(11,9,7,0.88)_100%)] md:hidden"
        />

        {/* Subtle Architectural Scroll Progress Hairline */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[2px] bg-white/10">
          <div
            ref={progressBarRef}
            style={{transform: 'scaleX(0)'}}
            className="h-full w-full origin-left bg-[#E8CFA4]"
          />
        </div>
      </div>

      {/* Scrolling Narrative Overlays synced to the house tour (locked lvh heights prevent mobile URL-bar jitter) */}
      <div className="relative z-20 -mt-[100lvh]">
        {/* Stop 1: Entrance Door -> Living Room & TV Wall */}
        <section id="home" className="mx-auto min-h-[142lvh] max-w-7xl px-4 sm:px-8 md:min-h-[130lvh]">
          <div className="flex min-h-lvh flex-col justify-between pt-20 pb-24 sm:pt-28 md:pb-12">
            <div className="max-w-3xl pt-2 sm:pt-6">
              <p className="font-mono text-[11px] tracking-[0.12em] text-[#E8CFA4] uppercase">
                Ahmedabad · Est. 2013
              </p>
              <h1 className="mt-2 font-display text-[clamp(2.25rem,6.2vw,4.35rem)] leading-[1.02] font-medium tracking-[-0.035em] text-[#FAF6EE] text-balance">
                Suthar&apos;s{' '}
                <span className="font-serif text-[1.08em] font-normal italic text-[#E8CFA4]">
                  Interior
                </span>
              </h1>
            </div>

            <div className="mt-auto flex flex-col justify-between gap-7 lg:flex-row lg:items-end lg:gap-8">
              <div className="max-w-md">
                <h2 className="font-display text-lg font-medium tracking-[-0.025em] text-[#FAF6EE] text-balance sm:text-2xl">
                  Where stone and timber find quiet harmony.
                </h2>
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={onExploreServices}
                    className="inline-flex min-h-[44px] items-center gap-2 border-b border-[#E8CFA4] text-xs font-medium tracking-tight text-[#FAF6EE] transition-opacity duration-200 hover:opacity-80 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E8CFA4] sm:text-sm"
                  >
                    <span>Explore Our Services</span>
                    <ArrowUpRight className="h-4 w-4 text-[#E8CFA4]" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 sm:flex sm:flex-wrap sm:items-end sm:gap-9">
                <div>
                  <p className="font-display text-xl font-medium tracking-[-0.03em] text-[#E8CFA4] tabular-nums sm:text-3xl">
                    {YEARS_OF_CRAFT}+
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#EAE2D4] sm:text-sm">
                    Years of Craft
                  </p>
                </div>
                <div>
                  <p className="font-display text-xl font-medium tracking-[-0.03em] text-[#E8CFA4] tabular-nums sm:text-3xl">
                    250+
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#EAE2D4] sm:text-sm">
                    Spaces Built
                  </p>
                </div>
                <div>
                  <p className="font-display text-base font-medium tracking-[-0.03em] text-[#FAF6EE] sm:text-2xl">
                    Ahmedabad
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#EAE2D4] sm:text-sm">
                    Design Studio
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Stop 2: Living Lounge -> Dining & Wine Bar -> Turn into Kitchen Arch */}
        <section
          id="about"
          className="mx-auto flex min-h-[120lvh] max-w-7xl scroll-mt-20 items-end px-4 pt-24 pb-32 sm:px-8 md:min-h-[115lvh] md:items-center md:py-24"
        >
          <div className="max-w-lg">
            <p className="font-mono text-[11px] tracking-[0.12em] text-[#E8CFA4] uppercase">
              The Studio
            </p>
            <h2 className="mt-2 font-display text-2xl leading-[1.08] font-medium tracking-[-0.035em] text-[#FAF6EE] text-balance sm:text-4xl">
              Thoughtful craftsmanship shaped for modern living.
            </h2>
            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-medium text-[#FAF6EE] sm:mt-6 sm:gap-x-4 sm:text-sm">
              {STUDIO_PILLARS.map((pillar, index) => (
                <span key={pillar} className="inline-flex items-center gap-3 sm:gap-4">
                  <span>{pillar}</span>
                  {index < STUDIO_PILLARS.length - 1 ? (
                    <span aria-hidden="true" className="text-[#E8CFA4]">
                      ·
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Stop 3: Kitchen Arch -> Corridor -> Sunlit Master Suite & End Glass */}
        <section
          id="projects"
          className="mx-auto flex min-h-[128lvh] max-w-7xl scroll-mt-20 flex-col justify-between gap-16 px-4 pt-24 pb-32 sm:px-8 md:min-h-[115lvh] md:py-24"
        >
          <div className="mt-auto max-w-lg md:my-auto">
            <p className="font-mono text-[11px] tracking-[0.12em] text-[#E8CFA4] uppercase">
              Signature Residence · 7,500 sq. ft.
            </p>
            <h2 className="mt-2 font-display text-2xl leading-[1.08] font-medium tracking-[-0.035em] text-[#FAF6EE] text-balance sm:text-4xl">
              Timeless decor, luxury that stays memorable.
            </h2>
          </div>

          <div className="max-w-xl pb-4">
            <blockquote className="font-serif text-xl leading-snug font-medium italic text-[#FAF6EE] text-balance sm:text-[1.75rem]">
              &ldquo;Every joint, light cove, and surface sits right where it belongs.&rdquo;
            </blockquote>
            <p className="mt-2.5 text-xs font-medium text-[#EAE2D4] tabular-nums sm:text-sm">
              Ritika &amp; Arjun Mehta · Ahmedabad
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

export default function App() {
  const [activePage, setActivePage] = useState<PageRoute>(() =>
    typeof window !== 'undefined' && window.location.hash === '#why-modular' ? 'modular' : 'home',
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [consultOpen, setConsultOpen] = useState(false);
  const [consultService, setConsultService] = useState<string>(OFFERING_TITLES[0]);
  const [legalDoc, setLegalDoc] = useState<LegalDocType>(null);

  const reducedMotionRef = useRef(false);

  useEffect(() => {
    const syncFromHash = () => {
      if (window.location.hash === '#why-modular') {
        setActivePage('modular');
      } else {
        setActivePage('home');
      }
    };
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  const navigateToPage = useCallback((page: PageRoute) => {
    setMobileMenuOpen(false);
    setActivePage(page);
    const targetHash = page === 'modular' ? '#why-modular' : '#home';
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, '', targetHash);
    }
    window.scrollTo({top: 0, behavior: reducedMotionRef.current ? 'auto' : 'smooth'});
  }, []);

  const scrollToSection = useCallback(
    (targetId: string) => {
      setMobileMenuOpen(false);
      if (activePage !== 'home') {
        setActivePage('home');
        window.history.pushState(null, '', `#${targetId}`);
        window.setTimeout(() => {
          document.getElementById(targetId)?.scrollIntoView({
            behavior: reducedMotionRef.current ? 'auto' : 'smooth',
            block: 'start',
          });
        }, 60);
        return;
      }
      const el = document.getElementById(targetId);
      if (!el) return;
      el.scrollIntoView({
        behavior: reducedMotionRef.current ? 'auto' : 'smooth',
        block: 'start',
      });
    },
    [activePage],
  );

  const openConsultation = useCallback((service: string = '') => {
    setConsultService(service);
    setMobileMenuOpen(false);
    setConsultOpen(true);
  }, []);

  const closeConsultation = useCallback(() => {
    setConsultOpen(false);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen w-full overflow-x-clip bg-[#0b0907] text-[#FAF6EE]">
      {/* Fixed 3-Zone Top Navigation Bar with Strictly 2 Primary Headers */}
      <header className="text-legible fixed inset-x-0 top-0 z-40 border-b border-white/10 bg-[#0b0907]/90">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:h-16 sm:gap-8 sm:px-8">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              navigateToPage('home');
            }}
            className="inline-flex items-center gap-2.5 font-display text-sm font-semibold tracking-[-0.03em] text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E8CFA4] sm:text-lg"
          >
            <img
              src="/assets/opt/header-logo.webp?v=2"
              alt="Suthar's Interior logo"
              className="h-8 w-auto shrink-0 sm:h-9"
            />
            <span>Suthar&apos;s Interior</span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-8 text-[13px] font-medium text-[#EAE2D4] md:flex"
          >
            {NAV_ITEMS.map((item) => {
              const isCurrent = activePage === item.id;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToPage(item.id);
                  }}
                  className={`border-b-2 py-1 transition-colors duration-200 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E8CFA4] ${
                    isCurrent
                      ? 'border-[#E8CFA4] text-[#FAF6EE]'
                      : 'border-transparent text-[#CFC3B2] hover:text-[#E8CFA4]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0 sm:gap-3">
            <button
              type="button"
              onClick={() => openConsultation('')}
              className="inline-flex min-h-[40px] items-center gap-1.5 border-b border-[#E8CFA4] px-1 text-xs font-medium text-[#E8CFA4] transition-opacity duration-200 hover:opacity-80 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E8CFA4] sm:text-[13px]"
            >
              <span>Start Your Journey</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="flex h-11 w-11 items-center justify-center text-[#FAF6EE] transition-opacity hover:opacity-75 md:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-white/10 bg-[#0b0907]/95 px-4 py-4 backdrop-blur-md md:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const isCurrent = activePage === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage(item.id);
                    }}
                    className={`flex min-h-[44px] items-center text-sm font-semibold transition-colors ${
                      isCurrent ? 'text-[#E8CFA4]' : 'text-[#FAF6EE] hover:text-[#E8CFA4]'
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </div>
          </nav>
        ) : null}
      </header>

      {activePage === 'modular' ? (
        <WhyModularPage
          onBackHome={() => navigateToPage('home')}
          onConsult={openConsultation}
        />
      ) : (
        <>
          {/* PART 1: Rolling 3D Walkthrough Container — stops cleanly at End Glass */}
          <WalkthroughStage
            onExploreServices={() => scrollToSection('offerings')}
            reducedMotionRef={reducedMotionRef}
          />

          {/* PART 2: Modular Teaser Band (Slides 01 & 02 from Document) leading to Page 2 */}
          <ModularTeaserSection onOpenModularPage={() => navigateToPage('modular')} />

          {/* PART 3: What We Offer — Forma Studio Scroll-Up Editorial Showcase */}
          <WhatWeOfferSection onConsult={openConsultation} />

          {/* PART 4: How We Work — Exact 4x2 Checkerboard Structure on Warm Charcoal-Bronze */}
          <section
            id="process"
            className="relative z-20 w-full scroll-mt-14 bg-[radial-gradient(ellipse_at_top_left,rgba(148,108,68,0.18)_0%,#13100E_55%,#0C0A09_100%)] px-4 py-16 text-[#FAF6EE] sm:scroll-mt-16 sm:px-8 sm:py-24 lg:px-14 lg:py-32"
          >
            <div className="mx-auto flex max-w-[1440px] flex-col gap-10 sm:gap-14">
              <div className="flex flex-col gap-3">
                <p className="font-mono text-[11px] tracking-[0.12em] text-[#E8CFA4] uppercase">
                  Process
                </p>
                <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
                  <h2 className="font-display text-[clamp(2.15rem,4.5vw,3.75rem)] leading-[1.03] font-medium tracking-[-0.04em] text-[#FAF6EE]">
                    How We Work
                  </h2>

                  <div className="flex flex-col items-start gap-5 lg:max-w-md lg:items-start">
                    <p className="text-sm leading-relaxed text-[#CFC3B2] sm:text-base">
                      We follow a clear process to keep every step simple, structured, and easy to
                      manage.
                    </p>
                    <button
                      type="button"
                      onClick={() => openConsultation('')}
                      className="inline-flex min-h-[44px] items-center gap-2 border-b border-[#E8CFA4] pb-0.5 text-sm font-medium text-[#FAF6EE] transition-opacity hover:opacity-75 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E8CFA4]"
                    >
                      <span>Start a Project</span>
                      <ArrowUpRight className="h-4 w-4 text-[#E8CFA4]" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {PROCESS_STEPS.map((step) => (
                  <div key={step.index} className="contents">
                    <div
                      className={`${step.cardOrder} flex min-h-[240px] flex-col justify-between border border-[#2B231B] bg-[#16120F]/95 p-5 sm:h-[320px]`}
                    >
                      <p className="font-mono text-xs font-medium text-[#E8CFA4] tabular-nums">
                        {step.index}
                      </p>
                      <div className="space-y-2.5">
                        <h3 className="font-display text-2xl font-medium tracking-[-0.025em] text-[#FAF6EE]">
                          {step.title}
                        </h3>
                        <p className="text-sm leading-relaxed text-[#C9BEB0]">{step.description}</p>
                      </div>
                    </div>

                    <div
                      className={`${step.photoOrder} relative aspect-[4/5] w-full overflow-hidden border border-[#2B231B] bg-[#1D1712] sm:aspect-auto sm:h-[320px]`}
                    >
                      <img
                        src={step.photo}
                        alt={step.photoAlt}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className={`block h-full w-full object-cover object-center ${
                          step.photoBoost ? 'brightness-150 contrast-125' : ''
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* PART 5 & 6: Indian Client Testimonials (Shela, Bopal, Sabarmati) + Interactive "S" Map */}
          <TestimonialsAndMapSection onConsult={openConsultation} />
        </>
      )}

      {/* Ready to Elevate Your Space? (Architectural Pavilion Showcase) -> Studio Footer & Monumental Suthar's Interior® Below */}
      <section
        id="contact"
        className="relative z-20 w-full scroll-mt-14 border-t border-[#2A2A2A] bg-[#0F0F0F] text-[#FAF6EE]"
      >
        {/* 1. Centered Architectural Courtyard CTA */}
        <div className="relative flex min-h-[500px] w-full items-center justify-center overflow-hidden border-b border-[#24201C] sm:min-h-[560px]">
          <img
            src="/assets/opt/villa-courtyard-cta.webp"
            alt="Double-height luxury architectural residence with curved walnut ceiling, pendant glass lighting, and courtyard terrace"
            loading="lazy"
            decoding="async"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(15,15,15,0.68)_0%,rgba(15,15,15,0.44)_48%,rgba(15,15,15,0.92)_100%)]"
          />

          <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-4 py-20 text-center sm:px-8">
            <h2 className="font-display text-[clamp(2.35rem,5.4vw,4.5rem)] leading-[1.03] font-medium tracking-[-0.045em] text-[#FAF6EE] text-balance">
              Ready to Elevate Your Space?
            </h2>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#DCD4C8] sm:text-base">
              Let&apos;s create something memorable together across Western Ahmedabad &amp;
              Gujarat.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => openConsultation('')}
                className="inline-flex min-h-[46px] items-center gap-2 bg-[#FAF6EE] px-6 py-2.5 text-sm font-semibold tracking-tight text-[#0F0F0F] transition-colors hover:bg-[#E8CFA4] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FAF6EE]"
              >
                <span>Start a Project</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <a
                href={STUDIO_CONTACT.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] items-center gap-2 border border-white/25 bg-[#0F0F0F]/75 px-5 py-2.5 text-sm font-semibold tracking-tight text-[#FAF6EE] backdrop-blur-sm transition-colors hover:border-[#25D366] hover:text-[#25D366] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#25D366]"
              >
                <MessageCircle className="h-4 w-4 text-[#25D366]" aria-hidden="true" />
                <span>WhatsApp {STUDIO_CONTACT.whatsappDisplay}</span>
              </a>
            </div>
          </div>
        </div>

        {/* 2. Footer Links Above + Monumental Large Suthar's Interior® Below */}
        <footer className="mx-auto max-w-[1440px] px-4 pt-16 pb-28 sm:px-8 sm:pb-16 lg:px-14 lg:pt-20">
          <div className="grid grid-cols-1 gap-10 pb-14 sm:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <p className="font-mono text-[11px] tracking-[0.12em] text-[#E8CFA4] uppercase">
                Studio Desk · Western Ahmedabad
              </p>
              <h3 className="mt-2.5 font-display text-2xl leading-[1.2] font-medium tracking-[-0.03em] text-[#FAF6EE] text-balance sm:text-3xl">
                Shela · Bopal · South Bopal · Shilaj · Science City · Vaishnodevi · Thaltej
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7">
              <div>
                <p className="font-mono text-[11px] tracking-[0.1em] text-[#8A8A8A] uppercase">
                  Pages
                </p>
                <div className="mt-3.5 flex flex-col items-start gap-2.5 text-sm font-medium text-[#EAE2D4]">
                  <button
                    type="button"
                    onClick={() => navigateToPage('home')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    Home
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToPage('modular')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    Why Modular Furniture
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('offerings')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    What We Offer
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('sabarmati-map')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    Sabarmati S-Map
                  </button>
                </div>
              </div>

              <div>
                <p className="font-mono text-[11px] tracking-[0.1em] text-[#8A8A8A] uppercase">
                  Legal
                </p>
                <div className="mt-3.5 flex flex-col items-start gap-2.5 text-sm font-medium text-[#EAE2D4]">
                  <button
                    type="button"
                    onClick={() => setLegalDoc('privacy')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    Privacy Policy
                  </button>
                  <button
                    type="button"
                    onClick={() => setLegalDoc('terms')}
                    className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    Terms &amp; Conditions
                  </button>
                </div>
              </div>

              <div className="col-span-2 sm:col-span-1">
                <p className="font-mono text-[11px] tracking-[0.1em] text-[#8A8A8A] uppercase">
                  Contact
                </p>
                <div className="mt-3.5 flex flex-col items-start gap-2.5 text-sm font-medium text-[#EAE2D4]">
                  <a
                    href={STUDIO_CONTACT.phoneHref}
                    className="tabular-nums transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    {STUDIO_CONTACT.phoneDisplay} · {STUDIO_CONTACT.primaryName}
                  </a>
                  <a
                    href={STUDIO_CONTACT.secondaryPhoneHref}
                    className="tabular-nums transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
                  >
                    {STUDIO_CONTACT.secondaryPhoneDisplay} · {STUDIO_CONTACT.secondaryName}
                  </a>
                  <a
                    href={STUDIO_CONTACT.emailHref}
                    className="break-all transition-colors hover:text-[#E8CFA4]"
                  >
                    {STUDIO_CONTACT.email}
                  </a>
                  <a
                    href={STUDIO_CONTACT.whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-[#25D366] transition-opacity hover:opacity-85 whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    <span>WhatsApp · {STUDIO_CONTACT.secondaryName}</span>
                  </a>
                  <span className="text-xs text-[#9C9286]">
                    Shaligram Prime, South Bopal · Ahmedabad
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Large Full-Width Suthar's Interior® Brand Lockup Below Ready to Elevate Your Space */}
          <div className="py-6 sm:py-10">
            <h2 className="font-display text-[clamp(1.9rem,8.5vw,9.6rem)] leading-[0.88] font-semibold tracking-[-0.06em] text-[#F2F2F2] whitespace-nowrap">
              Suthar&apos;s Interior<span className="text-[#E8CFA4]">®</span>
            </h2>
          </div>

          {/* Thin Logo Wording Band + Vasant Suthar (Above), Devam Mistry & Email */}
          <div className="flex flex-col justify-between gap-6 border-t border-[#2E261E] pt-6 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-5">
              <img
                src="/assets/opt/studio-logo.webp?v=2"
                alt="Suthar's Interior logo"
                loading="lazy"
                decoding="async"
                className="block h-11 w-auto sm:h-12"
              />
              <p className="font-mono text-[11px] tracking-[0.06em] text-[#8E8377] tabular-nums">
                Est. 2013 · © {CURRENT_YEAR} Suthar&apos;s Interior
              </p>
            </div>

            <div className="flex flex-col items-start gap-1.5 font-mono text-xs text-[#D5C9BA] tabular-nums sm:items-end">
              <a
                href={STUDIO_CONTACT.phoneHref}
                className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
              >
                {STUDIO_CONTACT.phoneDisplay} — {STUDIO_CONTACT.primaryName}
              </a>
              <a
                href={STUDIO_CONTACT.secondaryPhoneHref}
                className="transition-colors hover:text-[#E8CFA4] whitespace-nowrap"
              >
                {STUDIO_CONTACT.secondaryPhoneDisplay} — {STUDIO_CONTACT.secondaryName}
              </a>
              <a
                href={STUDIO_CONTACT.emailHref}
                className="text-[#E8CFA4] transition-opacity hover:opacity-80"
              >
                {STUDIO_CONTACT.email}
              </a>
            </div>
          </div>
        </footer>
      </section>

      {/* Fixed Unboxed Vertical Quick Enquiry Stack: Right Corner on Mobile (Non-Obstructing), Left on Desktop */}
      <div
        role="region"
        aria-label="Quick enquiry options"
        className="text-legible fixed right-3.5 bottom-3.5 z-50 flex flex-col items-end gap-2 md:right-auto md:bottom-6 md:left-6 md:items-start md:gap-2.5"
      >
        <a
          href={STUDIO_CONTACT.whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Enquire on WhatsApp at 6353007453 — Devam Mistry"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FAF6EE] transition-colors hover:text-[#25D366] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366] sm:gap-2 sm:text-[13px]"
        >
          <MessageCircle className="h-3.5 w-3.5 text-[#25D366] sm:h-4 sm:w-4" aria-hidden="true" />
          <span>WhatsApp</span>
        </a>

        <a
          href={STUDIO_CONTACT.emailHref}
          aria-label="Send email to devammistry7856@gmail.com"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FAF6EE] transition-colors hover:text-[#E8CFA4] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8CFA4] sm:gap-2 sm:text-[13px]"
        >
          <Mail className="h-3.5 w-3.5 text-[#E8CFA4] sm:h-4 sm:w-4" aria-hidden="true" />
          <span>Email</span>
        </a>

        <a
          href={STUDIO_CONTACT.phoneHref}
          aria-label="Call Suthar's Interior now at +91 73831 98828 — Vasant Suthar"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FAF6EE] transition-colors hover:text-[#E8CFA4] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8CFA4] sm:gap-2 sm:text-[13px]"
        >
          <Phone className="h-3.5 w-3.5 text-[#E8CFA4] sm:h-4 sm:w-4" aria-hidden="true" />
          <span>Call Now</span>
        </a>
      </div>

      <ConsultationModal
        isOpen={consultOpen}
        initialService={consultService}
        services={OFFERING_TITLES}
        onClose={closeConsultation}
      />

      <LegalModal docType={legalDoc} onClose={() => setLegalDoc(null)} />
      </div>
    </MotionConfig>
  );
}
