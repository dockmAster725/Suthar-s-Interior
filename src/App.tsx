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

const PREFETCH_ASSET_URLS: readonly string[] = [
  ...OFFERINGS.map((o) => o.image),
  '/assets/opt/villa-fluted-hearth.webp',
  '/assets/opt/villa-courtyard-cta.webp',
  '/assets/opt/ahmedabad-vector-map.webp',
  '/assets/opt/studio-logo.webp',
  '/assets/modular/slide-1-kitchen.webp',
  '/assets/modular/slide-2-edge-banded.webp',
  '/assets/modular/slide-2-carpenter-cut.webp',
] as const;

type LoadedFrame = ImageBitmap | HTMLImageElement;

function getFrameDimensions(frame: LoadedFrame): {width: number; height: number} {
  if ('naturalWidth' in frame) {
    return {width: frame.naturalWidth, height: frame.naturalHeight};
  }
  return {width: frame.width, height: frame.height};
}

function progressToFrameIndex(progress: number, totalFrames: number): number {
  const maxIdx = Math.max(0, totalFrames - 1);
  if (maxIdx < 215) return progress * maxIdx;

  // Smoothly pace through the bathroom + opposite wardrobe corridor (frames 199..209)
  const entryEnd = 199;
  const corridorEnd = 209;
  if (progress <= 0.8) {
    return (progress / 0.8) * entryEnd;
  }
  if (progress <= 0.925) {
    return entryEnd + ((progress - 0.8) / 0.125) * (corridorEnd - entryEnd);
  }
  return corridorEnd + ((progress - 0.925) / 0.075) * (maxIdx - corridorEnd);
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

function drawStageFrame(
  ctx: CanvasRenderingContext2D,
  frame: LoadedFrame,
  canvasWidth: number,
  canvasHeight: number,
  progress = 0,
  isSettled = true,
) {
  const {width: imgW, height: imgH} = getFrameDimensions(frame);
  if (!imgW || !imgH || !canvasWidth || !canvasHeight) return;

  const canvasRatio = canvasWidth / canvasHeight;
  const imgRatio = imgW / imgH;

  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = isSettled ? 'high' : 'low';

  // Full-bleed edge-to-edge coverage on BOTH portrait phones and landscape desktops (zero 16:9 black bars)
  let drawWidth = canvasWidth;
  let drawHeight = canvasHeight;
  let offsetX = 0;
  let offsetY = 0;

  if (imgRatio > canvasRatio) {
    drawHeight = canvasHeight;
    drawWidth = canvasHeight * imgRatio;
    const focalPan = canvasRatio < 1 ? getMobileFocalPan(progress) : 0.5;
    offsetX = (canvasWidth - drawWidth) * focalPan;
  } else {
    drawWidth = canvasWidth;
    drawHeight = canvasWidth / imgRatio;
    offsetY = (canvasHeight - drawHeight) * 0.5;
  }

  ctx.drawImage(
    frame,
    Math.round(offsetX),
    Math.round(offsetY),
    Math.round(drawWidth),
    Math.round(drawHeight),
  );
}

function findNearestDecodedIndex(
  decodedMap: Map<number, ImageBitmap>,
  fallbackFrames: Array<HTMLImageElement | null>,
  targetIndex: number,
  totalFrames: number,
): {index: number; frame: LoadedFrame} | null {
  const exact = decodedMap.get(targetIndex);
  if (exact) return {index: targetIndex, frame: exact};
  const exactFallback = fallbackFrames[targetIndex];
  if (exactFallback) return {index: targetIndex, frame: exactFallback};

  for (let offset = 1; offset < totalFrames; offset++) {
    const prev = targetIndex - offset;
    if (prev >= 0) {
      const f = decodedMap.get(prev) ?? fallbackFrames[prev];
      if (f) return {index: prev, frame: f};
    }
    const next = targetIndex + offset;
    if (next < totalFrames) {
      const f = decodedMap.get(next) ?? fallbackFrames[next];
      if (f) return {index: next, frame: f};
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

  const initialFrameSrc = useMemo(() => FRAME_PATHS_HD[0], []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const walkthrough = walkthroughRef.current;
    if (!canvas || !walkthrough) return;

    const ctx = canvas.getContext('2d', {alpha: false});
    if (!ctx) return;

    const conn = (
      navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}
    ).connection;
    const lowBandwidth =
      Boolean(conn?.saveData) ||
      conn?.effectiveType === '2g' ||
      conn?.effectiveType === 'slow-2g' ||
      conn?.effectiveType === '3g';

    // Serve HD frames by default; switch to compact 480p stream pack on 2G/3G or Data Saver
    const packTag = lowBandwidth ? 'mob' : 'hd';
    const framePaths = lowBandwidth ? FRAME_PATHS_MOBILE : FRAME_PATHS_HD;
    const totalFrames = framePaths.length;
    // Store compact compressed Blobs in RAM (~8MB HD / ~5MB mobile total)
    // and decode only a bounded sliding window of GPU ImageBitmaps around the viewport (zero 1GB VRAM thrashing!)
    const frameBlobs: Array<Blob | null> = new Array(totalFrames).fill(null);
    const fallbackImages: Array<HTMLImageElement | null> = new Array(totalFrames).fill(null);
    const decodedBitmaps = new Map<number, ImageBitmap>();
    const decodingSet = new Set<number>();

    const isMobileScreen = window.innerWidth < 768;
    const maxDecodedBitmaps = lowBandwidth ? 18 : isMobileScreen ? 24 : 36;
    const maxDecodeConcurrency = lowBandwidth ? 2 : 3;

    const abortController = new AbortController();
    let disposed = false;
    let currentProgress = 0;
    let targetProgress = 0;
    let prevTargetProgress = 0;
    let scrollDirection = 1;
    let scrollableHeight = 1;
    let lastDrawnIndex = -1;
    let lastDrawnProgress = -1;
    let lastDrawnFrame: LoadedFrame | null = null;
    let lastDrawnHighQuality = false;
    let lastTimestamp = performance.now();
    let rafId: number | null = null;
    let idleWarmTimer: number | null = null;
    let needsRender = true;
    let activeTargetIndex = 0;
    let decodePumpRunning = false;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = reducedMotionQuery.matches;

    const measureScrollableHeight = () => {
      scrollableHeight = Math.max(1, walkthrough.offsetHeight - window.innerHeight);
    };

    const getWalkthroughProgress = () => {
      const rect = walkthrough.getBoundingClientRect();
      const scrolledInside = Math.min(Math.max(-rect.top, 0), scrollableHeight);
      return Math.min(Math.max(scrolledInside / scrollableHeight, 0), 1);
    };

    const evictDistantBitmaps = () => {
      while (decodedBitmaps.size > maxDecodedBitmaps) {
        let farthestIdx = -1;
        let farthestDist = -1;
        for (const idx of decodedBitmaps.keys()) {
          if (idx === lastDrawnIndex || idx === activeTargetIndex) continue;
          const dist = Math.abs(idx - activeTargetIndex);
          if (dist > farthestDist) {
            farthestDist = dist;
            farthestIdx = idx;
          }
        }
        if (farthestIdx === -1) break;
        const bitmap = decodedBitmaps.get(farthestIdx);
        decodedBitmaps.delete(farthestIdx);
        bitmap?.close();
      }
    };

    const pickNextDecodeIndex = (): number => {
      const ahead = isMobileScreen ? 14 : 22;
      const behind = isMobileScreen ? 7 : 10;

      // 1. Always prioritize exact target frame first
      if (
        frameBlobs[activeTargetIndex] &&
        !decodedBitmaps.has(activeTargetIndex) &&
        !decodingSet.has(activeTargetIndex)
      ) {
        return activeTargetIndex;
      }

      // 2. Prioritize lookahead frames in active scroll direction
      for (let step = 1; step <= ahead; step++) {
        const idx = activeTargetIndex + step * scrollDirection;
        if (
          idx >= 0 &&
          idx < totalFrames &&
          frameBlobs[idx] &&
          !decodedBitmaps.has(idx) &&
          !decodingSet.has(idx)
        ) {
          return idx;
        }
      }

      // 3. Keep frames just behind scroll position hot for instant reverse scrolling
      for (let step = 1; step <= behind; step++) {
        const idx = activeTargetIndex - step * scrollDirection;
        if (
          idx >= 0 &&
          idx < totalFrames &&
          frameBlobs[idx] &&
          !decodedBitmaps.has(idx) &&
          !decodingSet.has(idx)
        ) {
          return idx;
        }
      }

      return -1;
    };

    const pumpDecodeWindow = () => {
      if (disposed || decodePumpRunning || typeof createImageBitmap !== 'function') return;
      decodePumpRunning = true;

      const run = () => {
        if (disposed) {
          decodePumpRunning = false;
          return;
        }
        while (decodingSet.size < maxDecodeConcurrency) {
          const nextIdx = pickNextDecodeIndex();
          if (nextIdx === -1) {
            decodePumpRunning = false;
            return;
          }
          const blob = frameBlobs[nextIdx];
          if (!blob) continue;

          decodingSet.add(nextIdx);
          createImageBitmap(blob)
            .then((bitmap) => {
              decodingSet.delete(nextIdx);
              if (disposed) {
                bitmap.close();
                return;
              }
              const old = decodedBitmaps.get(nextIdx);
              if (old) old.close();
              decodedBitmaps.set(nextIdx, bitmap);
              evictDistantBitmaps();

              if (
                lastDrawnFrame === null ||
                Math.abs(nextIdx - activeTargetIndex) < Math.abs(lastDrawnIndex - activeTargetIndex) ||
                nextIdx === activeTargetIndex
              ) {
                needsRender = true;
                scheduleTick();
              }
              run();
            })
            .catch(() => {
              decodingSet.delete(nextIdx);
              run();
            });
        }
      };

      run();
    };

    const renderFrame = (progress: number, force = false, isSettled = true) => {
      const clamped = Math.min(Math.max(progress, 0), 1);
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${clamped})`;
      }

      const exactIndex = progressToFrameIndex(clamped, totalFrames);
      const frameIndex = Math.round(exactIndex);
      const match = findNearestDecodedIndex(decodedBitmaps, fallbackImages, frameIndex, totalFrames);
      if (!match) return;

      const isPortrait = canvas.height > canvas.width;
      const panChanged = isPortrait && Math.abs(clamped - lastDrawnProgress) >= 0.002;
      const qualityUpgradeNeeded = isSettled && !lastDrawnHighQuality;
      if (!force && match.frame === lastDrawnFrame && !panChanged && !qualityUpgradeNeeded) {
        return;
      }

      const wasFirstDraw = lastDrawnFrame === null;
      lastDrawnIndex = match.index;
      lastDrawnProgress = clamped;
      lastDrawnFrame = match.frame;
      lastDrawnHighQuality = isSettled;
      drawStageFrame(ctx, match.frame, canvas.width, canvas.height, clamped, isSettled);
      if (wasFirstDraw) {
        setCanvasReady(true);
      }
    };

    const tick = (now: number) => {
      rafId = null;
      if (disposed) return;

      const dt = Math.max(0.001, Math.min((now - lastTimestamp) / 1000, 0.05));
      lastTimestamp = now;

      const diff = targetProgress - currentProgress;
      const isSettled = reducedMotionRef.current || Math.abs(diff) < 0.0008;
      if (isSettled) {
        if (currentProgress !== targetProgress || !lastDrawnHighQuality) {
          currentProgress = targetProgress;
          needsRender = true;
        }
      } else {
        const rate = isMobileScreen ? 18 : 22;
        const damping = 1 - Math.exp(-rate * dt);
        currentProgress += diff * damping;
        needsRender = true;
      }

      if (needsRender) {
        renderFrame(currentProgress, false, isSettled);
        needsRender = false;
      }

      if (!isSettled) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const scheduleTick = () => {
      if (disposed || rafId !== null) return;
      lastTimestamp = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const updateTargetFromScroll = () => {
      prevTargetProgress = targetProgress;
      targetProgress = getWalkthroughProgress();
      if (targetProgress > prevTargetProgress + 0.0001) {
        scrollDirection = 1;
      } else if (targetProgress < prevTargetProgress - 0.0001) {
        scrollDirection = -1;
      }
      activeTargetIndex = Math.round(progressToFrameIndex(targetProgress, totalFrames));
      if (reducedMotionRef.current) {
        currentProgress = targetProgress;
        needsRender = true;
      }
      pumpDecodeWindow();
      scheduleTick();
    };

    const resizeCanvas = () => {
      measureScrollableHeight();
      const rawDpr = window.devicePixelRatio || 1;
      const width = window.innerWidth;
      const height = window.innerHeight;
      let dpr = Math.min(rawDpr, 1.5);
      // Cap total canvas rasterized pixels to <= 1.85M for silky 60fps compositing on all devices
      const maxPixels = 1_850_000;
      if (width * height * dpr * dpr > maxPixels) {
        dpr = Math.max(1, Math.sqrt(maxPixels / Math.max(1, width * height)));
      }
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));

      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        const match = findNearestDecodedIndex(
          decodedBitmaps,
          fallbackImages,
          lastDrawnIndex >= 0 ? lastDrawnIndex : activeTargetIndex,
          totalFrames,
        );
        if (match) {
          lastDrawnHighQuality = true;
          drawStageFrame(ctx, match.frame, canvas.width, canvas.height, currentProgress, true);
        }
      }

      needsRender = true;
      updateTargetFromScroll();
    };

    const storeFrameBlob = (index: number, bytes: Uint8Array) => {
      if (disposed || index < 0 || index >= totalFrames || frameBlobs[index]) return;
      frameBlobs[index] = new Blob([bytes.slice()], {type: 'image/webp'});
      if (lastDrawnFrame === null || Math.abs(index - activeTargetIndex) <= 24) {
        pumpDecodeWindow();
      }
    };

    const loadFrameFallback = async (index: number, highPriority = false) => {
      if (decodedBitmaps.has(index) || fallbackImages[index] || disposed) return;

      const img = new Image();
      img.decoding = 'async';
      if (highPriority && 'fetchPriority' in img) {
        (img as HTMLImageElement & {fetchPriority: string}).fetchPriority = 'high';
      }
      img.src = framePaths[index];

      await new Promise<void>((resolve, reject) => {
        if (img.complete && img.naturalWidth > 0) {
          resolve();
          return;
        }
        img.onload = () => resolve();
        img.onerror = () => reject(new Error(`Failed to load frame ${index}`));
      });

      if (disposed) return;
      fallbackImages[index] = img;
      if (lastDrawnFrame === null || index === activeTargetIndex) {
        needsRender = true;
        scheduleTick();
      }
    };

    const streamPack = async (
      url: string,
      priority: 'high' | 'low' = 'high',
      prefetched?: Promise<Response>,
    ) => {
      let response: Response;
      if (prefetched) {
        try {
          response = await prefetched;
        } catch {
          response = await fetch(url, {
            signal: abortController.signal,
            priority,
          } as RequestInit & {priority?: string});
        }
      } else {
        response = await fetch(url, {
          signal: abortController.signal,
          priority,
        } as RequestInit & {priority?: string});
      }
      if (disposed) return;
      if (!response.ok) {
        throw new Error(`Failed to fetch frame pack ${url} (${response.status})`);
      }

      const maxFrameBytes = 4 * 1024 * 1024;
      const reader = response.body?.getReader();
      if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer());
        const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        let pos = 0;
        while (pos + 8 <= buf.byteLength && !disposed) {
          const frameIdx = view.getUint32(pos, true);
          const byteLen = view.getUint32(pos + 4, true);
          pos += 8;
          if (byteLen === 0 || byteLen > maxFrameBytes || frameIdx >= totalFrames) {
            throw new Error(`Corrupt frame pack header in ${url}`);
          }
          if (pos + byteLen > buf.byteLength) break;
          storeFrameBlob(frameIdx, buf.subarray(pos, pos + byteLen));
          pos += byteLen;
        }
        return;
      }

      // Dynamic read buffer for zero O(N^2) allocations while streaming chunks progressively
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
              throw new Error(`Corrupt frame pack header in ${url}`);
            }
            if (end - start < 8 + byteLen) break;

            const payloadStart = start + 8;
            const payloadEnd = payloadStart + byteLen;
            storeFrameBlob(frameIdx, buffer.subarray(payloadStart, payloadEnd));
            start = payloadEnd;
          }
        }
        if (done) break;
      }
    };

    const warmSectionImages = () => {
      if (disposed || lowBandwidth) return;
      let cursor = 0;
      const workers = Array.from({length: 2}, async () => {
        while (!disposed && cursor < PREFETCH_ASSET_URLS.length) {
          const url = PREFETCH_ASSET_URLS[cursor++];
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
          try {
            if (typeof img.decode === 'function') {
              await img.decode();
            } else {
              await new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
              });
            }
          } catch {
            // Skip decode errors gracefully
          }
        }
      });
      void Promise.all(workers);
    };

    const scheduleIdleWarm = () => {
      if (disposed || lowBandwidth) return;
      idleWarmTimer = window.setTimeout(warmSectionImages, 400);
    };

    const preloadAllFrames = async () => {
      const openUrl = `/assets/packs/${packTag}-open.pak`;
      const sparseUrl = `/assets/packs/${packTag}-sparse.pak`;
      const fillUrl = `/assets/packs/${packTag}-fill.pak`;

      const winPrefetch = window as Window & {
        __SUTHAR_PACK_PREFETCH__?: {
          tag?: string;
          openUrl?: string;
          sparseUrl?: string;
          openPromise?: Promise<Response>;
          sparsePromise?: Promise<Response>;
        };
      };
      const prefetchBag = winPrefetch.__SUTHAR_PACK_PREFETCH__;
      let earlyOpenPromise: Promise<Response> | undefined;
      let earlySparsePromise: Promise<Response> | undefined;
      if (prefetchBag && prefetchBag.tag === packTag) {
        earlyOpenPromise = prefetchBag.openPromise;
        earlySparsePromise = prefetchBag.sparsePromise;
        delete winPrefetch.__SUTHAR_PACK_PREFETCH__;
      }

      // Paint Frame 0 immediately while compressed binary packs stream into ~8MB RAM
      const frame0Task = loadFrameFallback(0, true).catch(() => undefined);
      const openTask = streamPack(openUrl, 'high', earlyOpenPromise).catch(() => undefined);
      const sparseTask = streamPack(sparseUrl, 'high', earlySparsePromise).catch(() => undefined);

      await openTask;
      if (disposed) return;

      const earlyFillPromise = fetch(fillUrl, {
        signal: abortController.signal,
        priority: 'auto',
      } as RequestInit & {priority?: string});
      earlyFillPromise.catch(() => {});

      await Promise.allSettled([frame0Task, sparseTask]);
      if (disposed) return;

      // Stream remaining frames as lightweight compressed Blobs (zero decode stutter!)
      await streamPack(fillUrl, 'low', earlyFillPromise).catch(() => undefined);
      if (disposed) return;

      pumpDecodeWindow();
      scheduleIdleWarm();
    };

    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
      if (reducedMotionRef.current) {
        currentProgress = targetProgress;
        needsRender = true;
        scheduleTick();
      }
    };

    resizeCanvas();
    currentProgress = getWalkthroughProgress();
    targetProgress = currentProgress;
    prevTargetProgress = currentProgress;
    activeTargetIndex = Math.round(progressToFrameIndex(currentProgress, totalFrames));
    void preloadAllFrames();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureScrollableHeight();
        updateTargetFromScroll();
      });
      resizeObserver.observe(walkthrough);
    }

    window.addEventListener('scroll', updateTargetFromScroll, {passive: true});
    window.addEventListener('resize', resizeCanvas, {passive: true});
    window.visualViewport?.addEventListener('resize', resizeCanvas, {passive: true});
    reducedMotionQuery.addEventListener('change', handleMotionChange);

    return () => {
      disposed = true;
      abortController.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (idleWarmTimer !== null) window.clearTimeout(idleWarmTimer);
      for (const bitmap of decodedBitmaps.values()) {
        bitmap.close();
      }
      decodedBitmaps.clear();
      frameBlobs.fill(null);
      fallbackImages.fill(null);
      resizeObserver?.disconnect();
      window.removeEventListener('scroll', updateTargetFromScroll);
      window.removeEventListener('resize', resizeCanvas);
      window.visualViewport?.removeEventListener('resize', resizeCanvas);
      reducedMotionQuery.removeEventListener('change', handleMotionChange);
    };
  }, [reducedMotionRef]);

  return (
    <div ref={walkthroughRef} className="relative w-full">
      {/* Sticky Full-Viewport 3D House Stage */}
      <div className="sticky top-0 z-0 h-dvh w-full overflow-hidden bg-[#0b0907] isolate [contain:layout_paint]">
        {!canvasReady ? (
          <img
            src={initialFrameSrc}
            alt="Suthar's Interior residence entrance walkthrough"
            decoding="sync"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : null}

        <canvas
          ref={canvasRef}
          aria-label="Scroll-driven architectural house walkthrough"
          className="pointer-events-none block h-full w-full transform-gpu will-change-transform"
        />

        {/* Feather-soft contrast scrim keeping left text readable while leaving right-hand wardrobe bright & clear */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 hidden bg-[linear-gradient(90deg,rgba(10,8,6,0.72)_0%,rgba(10,8,6,0.34)_40%,rgba(10,8,6,0.04)_68%,rgba(10,8,6,0)_100%)] md:block"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-[linear-gradient(180deg,rgba(11,9,7,0.74)_0%,rgba(11,9,7,0.14)_28%,rgba(11,9,7,0.16)_60%,rgba(11,9,7,0.88)_100%)] md:hidden"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 hidden h-28 bg-gradient-to-b from-[#080604]/70 to-transparent md:block"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 hidden h-40 bg-gradient-to-t from-[#080604]/80 to-transparent md:block"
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

      {/* Scrolling Narrative Overlays synced to the house tour */}
      <div className="text-legible relative z-20 -mt-[100dvh]">
        {/* Stop 1: Entrance Door -> Living Room & TV Wall */}
        <section id="home" className="mx-auto min-h-[175dvh] max-w-7xl px-4 sm:px-8 md:min-h-[155dvh]">
          <div className="flex min-h-dvh flex-col justify-between pt-20 pb-24 sm:pt-28 md:pb-12">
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
          className="mx-auto flex min-h-[155dvh] max-w-7xl scroll-mt-20 items-end px-4 pt-24 pb-32 sm:px-8 md:min-h-[135dvh] md:items-center md:py-24"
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
          className="mx-auto flex min-h-[170dvh] max-w-7xl scroll-mt-20 flex-col justify-between gap-16 px-4 pt-24 pb-32 sm:px-8 md:min-h-[130dvh] md:py-24"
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
              src="/assets/opt/header-logo.webp"
              alt="Suthar's Interior logo"
              className="h-8 w-auto shrink-0 rounded-[2px] sm:h-9"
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
              <div className="aspect-[2/1] h-11 overflow-hidden bg-[#F5F0E6] sm:h-12">
                <img
                  src="/assets/opt/studio-logo.webp"
                  alt="Suthar's Interior logo"
                  loading="lazy"
                  decoding="async"
                  className="block h-full w-full object-cover object-center"
                />
              </div>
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
