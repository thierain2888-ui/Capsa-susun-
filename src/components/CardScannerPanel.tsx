import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Crop,
  Flashlight,
  ImageUp,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  RotateCw,
  ScanLine,
  SlidersHorizontal,
  Video,
  X,
  Zap,
} from 'lucide-react';
import {
  ALL_CARD_IDS,
  RANKS_DESC,
  SUITS,
  parseCard,
  solveBestCapsa,
  validateArrangement,
} from '../lib/capsa.ts';
import type { CapsaArrangement, SeatNumber } from '../types/room.ts';
import { PokerCardFace } from './PlayingCardTile.tsx';

interface SingleScanResult {
  mode: 'single';
  platformGuess: string;
  cards: string[];
  arrangement: CapsaArrangement | null;
  uncertainCards: string[];
  notes: string;
}

interface TableSeatScan {
  seatPosition: 'bottom' | 'left' | 'top' | 'right';
  suggestedSeat: SeatNumber;
  playerName: string;
  cards: string[];
  arrangement: CapsaArrangement | null;
  uncertainCards: string[];
}

interface TableScanResult {
  mode: 'table';
  platformGuess: string;
  seats: TableSeatScan[];
  notes: string;
}

interface CropRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

const CROP_PRESETS: { id: string; label: string; rect: CropRect }[] = [
  { id: 'full', label: 'Utuh', rect: { x: 0, y: 0, w: 1, h: 1 } },
  { id: 'bottom', label: 'Kursi Bawah', rect: { x: 0.30, y: 0.42, w: 0.40, h: 0.48 } },
  { id: 'left', label: 'Kursi Kiri', rect: { x: 0.04, y: 0.20, w: 0.44, h: 0.65 } },
  { id: 'top', label: 'Kursi Atas', rect: { x: 0.24, y: 0.05, w: 0.52, h: 0.44 } },
  { id: 'right', label: 'Kursi Kanan', rect: { x: 0.52, y: 0.20, w: 0.44, h: 0.65 } },
];

// Alignment box normalized coordinates inside the live camera viewfinder
const CAMERA_GUIDE_RECT: CropRect = { x: 0.07, y: 0.14, w: 0.86, h: 0.72 };

interface CardScannerPanelProps {
  mode: 'single' | 'table';
  roomCode: string;
  seatNumber?: SeatNumber;
  takenCardIds?: string[];
  onApplySingle?: (
    cards: string[],
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
  onApplyTable?: (
    seats: Array<{
      seat: SeatNumber;
      name?: string;
      cards: string[];
      arrangement: CapsaArrangement | null;
    }>,
  ) => void;
}

function sanitizeSingleResultAgainstTaken(
  raw: SingleScanResult,
  takenCardIds: string[],
): { sanitized: SingleScanResult; skippedTaken: string[] } {
  const takenSet = new Set(takenCardIds);
  const seen = new Set<string>();
  const validCards: string[] = [];
  const skippedTaken: string[] = [];

  for (const cid of raw.cards) {
    if (seen.has(cid)) continue;
    if (takenSet.has(cid)) {
      skippedTaken.push(cid);
      continue;
    }
    seen.add(cid);
    if (validCards.length < 13) {
      validCards.push(cid);
    }
  }

  const validSet = new Set(validCards);
  let arrangement: CapsaArrangement | null = null;
  if (
    raw.arrangement &&
    raw.arrangement.front.length === 3 &&
    raw.arrangement.middle.length === 5 &&
    raw.arrangement.back.length === 5
  ) {
    const allInValid = [
      ...raw.arrangement.front,
      ...raw.arrangement.middle,
      ...raw.arrangement.back,
    ].every((c) => validSet.has(c));
    if (allInValid) {
      arrangement = raw.arrangement;
    }
  }

  const uncertainCards = raw.uncertainCards.filter((c) => validSet.has(c));
  const extraNote =
    skippedTaken.length > 0
      ? `Kartu bentrok dengan HP lain dilewati: ${skippedTaken.join(', ')}.`
      : '';
  const notes = [raw.notes, extraNote].filter(Boolean).join(' ');

  return {
    sanitized: {
      ...raw,
      cards: validCards,
      arrangement,
      uncertainCards,
      notes,
    },
    skippedTaken,
  };
}

async function prepareImageDataUrl(
  file: File,
  rotationDeg: number,
  crop: CropRect,
  enhanceScreenPhoto: boolean,
): Promise<{ dataUrl: string; mimeType: string; fullPreviewUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung'));
      img.onload = () => {
        const swapAxes = rotationDeg % 180 !== 0;
        const baseW = swapAxes ? img.naturalHeight : img.naturalWidth;
        const baseH = swapAxes ? img.naturalWidth : img.naturalHeight;

        const rotCanvas = document.createElement('canvas');
        rotCanvas.width = baseW;
        rotCanvas.height = baseH;
        const rotCtx = rotCanvas.getContext('2d');
        if (!rotCtx) {
          const raw = String(reader.result);
          resolve({ dataUrl: raw, mimeType: file.type || 'image/jpeg', fullPreviewUrl: raw });
          return;
        }
        rotCtx.translate(baseW / 2, baseH / 2);
        rotCtx.rotate((rotationDeg * Math.PI) / 180);
        rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

        const prevScale = Math.min(1, 900 / Math.max(baseW, baseH));
        const prevCanvas = document.createElement('canvas');
        prevCanvas.width = Math.max(1, Math.round(baseW * prevScale));
        prevCanvas.height = Math.max(1, Math.round(baseH * prevScale));
        const prevCtx = prevCanvas.getContext('2d');
        prevCtx?.drawImage(rotCanvas, 0, 0, prevCanvas.width, prevCanvas.height);
        const fullPreviewUrl = prevCanvas.toDataURL('image/jpeg', 0.85);

        const sx = Math.max(0, Math.round(baseW * crop.x));
        const sy = Math.max(0, Math.round(baseH * crop.y));
        const sw = Math.max(32, Math.min(baseW - sx, Math.round(baseW * crop.w)));
        const sh = Math.max(32, Math.min(baseH - sy, Math.round(baseH * crop.h)));

        const isCropped = crop.x > 0 || crop.y > 0 || crop.w < 0.99 || crop.h < 0.99;
        const targetMax = isCropped ? 1600 : 1920;
        const scale = isCropped
          ? Math.min(2.2, Math.max(1, targetMax / Math.max(sw, sh)))
          : Math.min(1, targetMax / Math.max(sw, sh));

        const outW = Math.max(1, Math.round(sw * scale));
        const outH = Math.max(1, Math.round(sh * scale));

        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) {
          resolve({ dataUrl: fullPreviewUrl, mimeType: 'image/jpeg', fullPreviewUrl });
          return;
        }

        if (enhanceScreenPhoto) {
          outCtx.filter = 'contrast(1.18) brightness(1.04) saturate(1.12)';
        }
        outCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

        const outMime = isCropped || file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const dataUrl = outCanvas.toDataURL(outMime, 0.94);
        resolve({ dataUrl, mimeType: outMime, fullPreviewUrl });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function CardScannerPanel({
  mode,
  roomCode,
  seatNumber,
  takenCardIds = [],
  onApplySingle,
  onApplyTable,
}: CardScannerPanelProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Live Camera refs & state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const autoLoopActiveRef = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [autoScanLoop, setAutoScanLoop] = useState(true);
  const [cameraStatus, setCameraStatus] = useState<string>('Arahkan kotak ke 13 kartu di layar...');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(
    null,
  );
  const [zoomValue, setZoomValue] = useState(1);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fullPreviewUrl, setFullPreviewUrl] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  const [cropPreset, setCropPreset] = useState<string>('full');
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [enhanceScreenPhoto, setEnhanceScreenPhoto] = useState(false);
  const [showCustomSliders, setShowCustomSliders] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState<string>(
    'Memindai cepat kartu (PKV / IDNPoker / Meja Biru)...',
  );
  const [error, setError] = useState<string | null>(null);

  const [singleResult, setSingleResult] = useState<SingleScanResult | null>(null);
  const [tableResult, setTableResult] = useState<TableScanResult | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [showAddMissing, setShowAddMissing] = useState(false);

  const takenRef = useRef<string[]>(takenCardIds);
  useEffect(() => {
    takenRef.current = takenCardIds;
  }, [takenCardIds]);

  const stopCamera = useCallback(() => {
    autoLoopActiveRef.current = false;
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
      scanAbortRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
    setCameraReady(false);
    setTorchOn(false);
    setTorchSupported(false);
    setZoomRange(null);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const applySingleNow = useCallback(
    (result: SingleScanResult) => {
      if (!onApplySingle) return;
      let finalArrangement = result.arrangement;
      let isReady = false;

      if (result.cards.length === 13) {
        if (finalArrangement && validateArrangement(finalArrangement).isValid) {
          isReady = true;
        } else {
          const solved = solveBestCapsa(result.cards);
          if (solved[0]) {
            finalArrangement = solved[0].arrangement;
            isReady = true;
          }
        }
      }

      onApplySingle(result.cards, finalArrangement, isReady);
    },
    [onApplySingle],
  );

  const callScanApi = useCallback(
    async (payload: {
      imageBase64: string;
      mimeType: string;
      retryAttempt?: number;
      previousCards?: string[];
      signal?: AbortSignal;
    }) => {
      const res = await fetch('/api/scan-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: payload.signal,
        body: JSON.stringify({
          imageBase64: payload.imageBase64,
          mimeType: payload.mimeType,
          mode,
          roomCode,
          seat: seatNumber,
          retryAttempt: payload.retryAttempt ?? 0,
          previousCards: payload.previousCards ?? [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.error || 'Gagal memindai kartu dari gambar') as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }
      return data;
    },
    [mode, roomCode, seatNumber],
  );

  /**
   * Runs single or table scan. For mode === 'single', if fewer than 13 valid unique
   * cards are found, automatically refreshes/retries up to 3 attempts (boosting contrast
   * and passing missing-card hints) until all 13 cards are detected.
   */
  const runScan = useCallback(
    async (file: File, rotDeg: number, rect: CropRect, enhance: boolean) => {
      setScanning(true);
      setError(null);
      setEditingIndex(null);
      setShowAddMissing(false);
      setScanStatusText('Memindai cepat kartu (PKV / IDNPoker / Meja Biru)...');

      const controller = new AbortController();
      scanAbortRef.current = controller;

      try {
        if (mode === 'table') {
          const { dataUrl, mimeType, fullPreviewUrl: nextPreview } = await prepareImageDataUrl(
            file,
            rotDeg,
            rect,
            enhance,
          );
          setFullPreviewUrl(nextPreview);
          const data = (await callScanApi({
            imageBase64: dataUrl,
            mimeType,
            signal: controller.signal,
          })) as TableScanResult;
          setTableResult(data);
          setSingleResult(null);
          return;
        }

        // Single hand scan with automatic retry if < 13 valid cards
        const MAX_ATTEMPTS = 3;
        let bestResult: SingleScanResult | null = null;

        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          if (controller.signal.aborted) break;

          const useEnhance = enhance || attempt > 0;
          if (attempt > 0 && bestResult) {
            setScanStatusText(
              `Baru terbaca ${bestResult.cards.length}/13 kartu — refresh otomatis (${attempt + 1}/${MAX_ATTEMPTS})...`,
            );
          }

          const { dataUrl, mimeType, fullPreviewUrl: nextPreview } = await prepareImageDataUrl(
            file,
            rotDeg,
            rect,
            useEnhance,
          );
          setFullPreviewUrl(nextPreview);

          const raw = (await callScanApi({
            imageBase64: dataUrl,
            mimeType,
            retryAttempt: attempt,
            previousCards: bestResult?.cards ?? [],
            signal: controller.signal,
          })) as SingleScanResult;

          const { sanitized } = sanitizeSingleResultAgainstTaken(raw, takenRef.current);

          if (!bestResult || sanitized.cards.length >= bestResult.cards.length) {
            bestResult = sanitized;
          }
          setSingleResult(bestResult);
          setTableResult(null);

          if (bestResult.cards.length === 13) {
            break;
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat memindai gambar.');
        }
      } finally {
        setScanning(false);
        scanAbortRef.current = null;
      }
    },
    [callScanApi, mode],
  );

  // Capture cropped frame inside live camera guide box
  const captureCameraFrame = useCallback((boostContrast: boolean): { dataUrl: string; file: File } | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const sx = Math.round(vw * CAMERA_GUIDE_RECT.x);
    const sy = Math.round(vh * CAMERA_GUIDE_RECT.y);
    const sw = Math.max(64, Math.round(vw * CAMERA_GUIDE_RECT.w));
    const sh = Math.max(64, Math.round(vh * CAMERA_GUIDE_RECT.h));

    const targetMax = 1440;
    const scale = Math.min(1.5, Math.max(1, targetMax / Math.max(sw, sh)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (boostContrast) {
      ctx.filter = 'contrast(1.16) brightness(1.04) saturate(1.1)';
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    // Lightweight File object only if user stops to adjust manually
    const byteString = atob(dataUrl.split(',')[1]);
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
    const file = new File([ab], 'camera-scan.jpg', { type: 'image/jpeg' });
    return { dataUrl, file };
  }, []);

  const runLiveCameraAutoLoop = useCallback(async () => {
    if (autoLoopActiveRef.current) return;
    autoLoopActiveRef.current = true;
    let attempt = 0;
    let bestSoFar: SingleScanResult | null = null;

    while (autoLoopActiveRef.current && streamRef.current) {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }

      const frame = captureCameraFrame(attempt > 0 || enhanceScreenPhoto);
      if (!frame) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }

      setScanning(true);
      setError(null);
      setCameraStatus(
        bestSoFar && bestSoFar.cards.length > 0
          ? `Baru terbaca ${bestSoFar.cards.length}/13 kartu — refresh kilat cari sisa ${13 - bestSoFar.cards.length} kartu...`
          : 'Memindai kilat area kotak kamera...',
      );

      const controller = new AbortController();
      scanAbortRef.current = controller;

      try {
        if (mode === 'table') {
          const tableData = (await callScanApi({
            imageBase64: frame.dataUrl,
            mimeType: 'image/jpeg',
            signal: controller.signal,
          })) as TableScanResult;
          setTableResult(tableData);
          const totalSeatsWithCards = tableData.seats.filter((s) => s.cards.length >= 13).length;
          if (totalSeatsWithCards >= 3) {
            setCameraStatus(`Berhasil! ${totalSeatsWithCards} kursi terbaca penuh.`);
            setScanning(false);
            stopCamera();
            return;
          }
          setCameraStatus('Menunggu posisi meja lebih jelas agar semua kursi lengkap...');
        } else {
          const raw = (await callScanApi({
            imageBase64: frame.dataUrl,
            mimeType: 'image/jpeg',
            retryAttempt: attempt > 0 ? 1 : 0,
            previousCards: bestSoFar?.cards ?? [],
            signal: controller.signal,
          })) as SingleScanResult;

          const { sanitized } = sanitizeSingleResultAgainstTaken(raw, takenRef.current);
          if (!bestSoFar || sanitized.cards.length >= bestSoFar.cards.length) {
            bestSoFar = sanitized;
          }
          setSingleResult(bestSoFar);

          if (bestSoFar.cards.length === 13) {
            setCameraStatus('13/13 kartu lengkap! Menerapkan otomatis...');
            applySingleNow(bestSoFar);
            setScanning(false);
            stopCamera();
            setSingleResult(null);
            return;
          }

          setCameraStatus(
            `Terdeteksi ${bestSoFar.cards.length}/13 kartu — otomatis scan ulang (percobaan ${attempt + 1})...`,
          );
        }
        attempt++;
      } catch (err) {
        if ((err as Error).name === 'AbortError') break;
        const status = (err as Error & { status?: number }).status;
        if (status === 429) {
          autoLoopActiveRef.current = false;
          setAutoScanLoop(false);
          setError(err instanceof Error ? err.message : 'Kuota harian scan AI habis (429).');
          setCameraStatus('Auto-Scan dihentikan (kuota AI penuh).');
          break;
        }
        setCameraStatus('Mencoba ulang pemindaian...');
        attempt++;
      } finally {
        setScanning(false);
        scanAbortRef.current = null;
      }

      if (!autoLoopActiveRef.current) break;
      await new Promise((r) => setTimeout(r, 400));
    }
  }, [applySingleNow, callScanApi, captureCameraFrame, enhanceScreenPhoto, mode, stopCamera]);

  const handleOpenLiveCamera = async () => {
    if (cameraOpen) {
      stopCamera();
      return;
    }
    setError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Kamera langsung tidak didukung browser ini. Gunakan tombol Ambil Foto atau Upload Screenshot.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      streamRef.current = stream;
      setCameraOpen(true);
      setCameraStatus('Arahkan kotak ke 13 kartu...');

      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities() as MediaTrackCapabilities & {
          torch?: boolean;
          zoom?: { min: number; max: number; step: number };
        };
        if (caps.torch) {
          setTorchSupported(true);
        }
        if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
          setZoomRange({
            min: caps.zoom.min,
            max: caps.zoom.max,
            step: caps.zoom.step || 0.1,
          });
          setZoomValue(caps.zoom.min);
        }
      }

      // Attach stream once video element mounts
      requestAnimationFrame(async () => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        try {
          await video.play();
          setCameraReady(true);
          if (autoScanLoop) {
            void runLiveCameraAutoLoop();
          }
        } catch {
          setError('Gagal memutar preview kamera.');
        }
      });
    } catch {
      stopCamera();
      setError('Izin kamera ditolak atau tidak ditemukan. Gunakan Ambil Foto atau Upload Screenshot.');
    }
  };

  const handleManualCameraSnapshot = () => {
    const frame = captureCameraFrame(enhanceScreenPhoto);
    if (!frame) return;
    stopCamera();
    setSelectedFile(frame.file);
    setRotation(0);
    const initRect = { x: 0, y: 0, w: 1, h: 1 };
    setCropPreset('full');
    setCropRect(initRect);
    void runScan(frame.file, 0, initRect, enhanceScreenPhoto);
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleZoomChange = async (val: number) => {
    setZoomValue(val);
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !zoomRange) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: val } as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore unsupported zoom constraint errors
    }
  };

  // Support Ctrl+V / paste screenshot directly
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            stopCamera();
            setSelectedFile(file);
            setRotation(0);
            const initRect = { x: 0, y: 0, w: 1, h: 1 };
            setCropPreset('full');
            setCropRect(initRect);
            void runScan(file, 0, initRect, enhanceScreenPhoto);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [enhanceScreenPhoto, runScan, stopCamera]);

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    setSelectedFile(file);
    setRotation(0);
    const initRect = { x: 0, y: 0, w: 1, h: 1 };
    setCropPreset('full');
    setCropRect(initRect);
    void runScan(file, 0, initRect, enhanceScreenPhoto);
  };

  const handleRotateAndRescan = () => {
    if (!selectedFile || scanning) return;
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    void runScan(selectedFile, nextRot, cropRect, enhanceScreenPhoto);
  };

  const handleApplyCropPreset = (presetId: string) => {
    const found = CROP_PRESETS.find((p) => p.id === presetId);
    if (!found || !selectedFile || scanning) return;
    setCropPreset(found.id);
    setCropRect(found.rect);
    setShowCustomSliders(false);
    void runScan(selectedFile, rotation, found.rect, enhanceScreenPhoto);
  };

  const handleClearPreview = () => {
    stopCamera();
    setSelectedFile(null);
    setFullPreviewUrl(null);
    setSingleResult(null);
    setTableResult(null);
    setError(null);
    setEditingIndex(null);
    setShowAddMissing(false);
    setCropPreset('full');
    setCropRect({ x: 0, y: 0, w: 1, h: 1 });
  };

  const supportsScreenCapture =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

  const handleScreenCapture = async () => {
    if (!supportsScreenCapture || scanning) return;
    stopCamera();
    setError(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      await new Promise<void>((resolve) => {
        if (video.videoWidth > 0) {
          resolve();
        } else {
          video.onloadedmetadata = () => resolve();
        }
      });

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

      stream.getTracks().forEach((t) => t.stop());
      stream = null;

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) {
        throw new Error('Gagal mengambil tangkapan layar.');
      }

      const file = new File([blob], 'screen-capture.png', { type: 'image/png' });
      setSelectedFile(file);
      setRotation(0);
      const initRect = { x: 0, y: 0, w: 1, h: 1 };
      setCropPreset('full');
      setCropRect(initRect);
      await runScan(file, 0, initRect, enhanceScreenPhoto);
    } catch (err) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      const msg = err instanceof Error ? err.message : '';
      if (!msg.toLowerCase().includes('cancel') && !msg.toLowerCase().includes('denied')) {
        setError('Tangkap layar tidak tersedia di browser ini. Gunakan Kamera Scanner atau Upload Screenshot.');
      }
    }
  };

  const handleEditScannedCard = (index: number, newCardId: string) => {
    if (!singleResult) return;
    const oldCard = singleResult.cards[index];
    if (!oldCard) return;

    if (singleResult.cards.some((c, i) => i !== index && c === newCardId)) {
      setError(`Kartu ${newCardId} sudah ada dalam daftar hasil scan.`);
      return;
    }
    if (takenCardIds.includes(newCardId)) {
      setError(`Kartu ${newCardId} sudah terpakai oleh HP pemain lain.`);
      return;
    }
    setError(null);

    const nextCards = [...singleResult.cards];
    nextCards[index] = newCardId;

    const replaceInArr = (arr: string[]) => arr.map((c) => (c === oldCard ? newCardId : c));
    const nextArrangement = singleResult.arrangement
      ? {
          front: replaceInArr(singleResult.arrangement.front),
          middle: replaceInArr(singleResult.arrangement.middle),
          back: replaceInArr(singleResult.arrangement.back),
        }
      : null;

    setSingleResult({
      ...singleResult,
      cards: nextCards,
      arrangement: nextArrangement,
      uncertainCards: singleResult.uncertainCards.filter((c) => c !== oldCard),
    });
    setEditingIndex(null);
  };

  const handleAddMissingCard = (cardId: string) => {
    if (
      !singleResult ||
      singleResult.cards.includes(cardId) ||
      takenCardIds.includes(cardId) ||
      singleResult.cards.length >= 13
    ) {
      return;
    }
    setSingleResult({
      ...singleResult,
      cards: [...singleResult.cards, cardId],
    });
    if (singleResult.cards.length + 1 >= 13) {
      setShowAddMissing(false);
    }
  };

  const handleConfirmSingle = () => {
    if (!singleResult || !onApplySingle) return;
    applySingleNow(singleResult);
    handleClearPreview();
  };

  const handleConfirmTable = () => {
    if (!tableResult || !onApplyTable) return;
    const payload = tableResult.seats.map((s) => {
      let arr = s.arrangement;
      if (s.cards.length === 13 && (!arr || !validateArrangement(arr).isValid)) {
        const solved = solveBestCapsa(s.cards);
        if (solved[0]) arr = solved[0].arrangement;
      }
      return {
        seat: s.suggestedSeat,
        name: s.playerName,
        cards: s.cards,
        arrangement: arr,
      };
    });
    onApplyTable(payload);
    handleClearPreview();
  };

  const posLabel: Record<string, string> = {
    bottom: 'Bawah -> P1',
    left: 'Kiri -> P1/P2',
    top: 'Atas -> P3',
    right: 'Kanan -> P2/P4',
  };

  return (
    <section
      aria-label="Scanner Kamera dan Screenshot Capsa Susun"
      className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ScanLine className="h-4 w-4 text-amber-400 shrink-0" />
          <h3 className="text-sm sm:text-base font-bold text-white">
            {mode === 'table'
              ? 'Scan Meja (PKV / IDNPoker / Meja Biru)'
              : 'Kamera & Scanner Kilat 13 Kartu'}
          </h3>
        </div>
        {(fullPreviewUrl || cameraOpen) && (
          <button
            type="button"
            onClick={handleClearPreview}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1D2622] px-2.5 py-1 text-xs font-medium text-[#A3B3AC] hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            <span>Tutup</span>
          </button>
        )}
      </div>

      <p className="mt-1 text-xs text-[#8B9B94]">
        {mode === 'table'
          ? 'Buka Kamera Scanner atau upload screenshot meja PKV Games, IDNPoker, maupun Meja Biru.'
          : 'Kamera Scanner otomatis scan ulang kilat sampai 13/13 kartu terbaca lengkap tanpa duplikat.'}
      </p>

      {/* Hidden File Inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilePicked}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFilePicked}
        className="hidden"
      />

      {/* Action Trigger Buttons */}
      <div className="mt-3.5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleOpenLiveCamera()}
          className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            cameraOpen
              ? 'bg-rose-600 text-white hover:bg-rose-500'
              : 'bg-[#F59E0B] text-[#090E0C] hover:bg-[#FBBF24]'
          }`}
        >
          <Video className="h-4 w-4" />
          <span>{cameraOpen ? 'Tutup Kamera' : 'Kamera Scanner'}</span>
        </button>

        <button
          type="button"
          disabled={scanning && !cameraOpen}
          onClick={() => cameraInputRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1F2925] px-3.5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#293630] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Camera className="h-4 w-4 text-amber-400" />
          <span>Ambil Foto</span>
        </button>

        <button
          type="button"
          disabled={scanning && !cameraOpen}
          onClick={() => galleryInputRef.current?.click()}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1F2925] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#293630] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImageUp className="h-4 w-4 text-amber-400" />
          <span>Upload Screenshot</span>
        </button>

        {supportsScreenCapture && (
          <button
            type="button"
            disabled={scanning && !cameraOpen}
            onClick={() => void handleScreenCapture()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#2A3932] bg-[#141D1A] px-3.5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D2824] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Monitor className="h-4 w-4 text-emerald-400" />
            <span>Tangkap Layar</span>
          </button>
        )}

        {selectedFile && !cameraOpen && (
          <button
            type="button"
            disabled={scanning}
            onClick={handleRotateAndRescan}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#2A3932] bg-[#141D1A] px-3.5 py-2.5 text-xs font-semibold text-[#D6E0DC] hover:bg-[#1D2824] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCw className="h-4 w-4 text-amber-400" />
            <span>Putar 90°</span>
          </button>
        )}
      </div>

      {/* Live Camera Viewfinder with Alignment Box & Auto-Scan Kilat */}
      {cameraOpen && (
        <div className="mt-3.5 rounded-xl border border-amber-500/40 bg-[#080D0B] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoScanLoop}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAutoScanLoop(next);
                  if (next && cameraReady) {
                    void runLiveCameraAutoLoop();
                  } else {
                    autoLoopActiveRef.current = false;
                  }
                }}
                className="h-4 w-4 rounded border-[#2E3C36] bg-[#0B110F] accent-amber-500"
              />
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <span>Auto-Scan Kilat (cari terus sampai genap 13 kartu)</span>
            </label>

            {torchSupported && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                  torchOn
                    ? 'bg-amber-500 text-[#090E0C]'
                    : 'bg-[#18221E] text-[#C4D0CB] hover:bg-[#22302A]'
                }`}
              >
                <Flashlight className="h-3.5 w-3.5" />
                <span>{torchOn ? 'Flash Nyala' : 'Flash'}</span>
              </button>
            )}
          </div>

          <div className="relative overflow-hidden rounded-xl border border-[#22302A] bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="block max-h-80 w-full object-cover"
            />
            {/* Framing Box Overlay */}
            <div
              aria-hidden="true"
              style={{
                left: `${CAMERA_GUIDE_RECT.x * 100}%`,
                top: `${CAMERA_GUIDE_RECT.y * 100}%`,
                width: `${CAMERA_GUIDE_RECT.w * 100}%`,
                height: `${CAMERA_GUIDE_RECT.h * 100}%`,
              }}
              className="pointer-events-none absolute rounded-lg border-2 border-amber-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            >
              <span className="absolute -top-5 left-0 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-[#090E0C]">
                Posisikan 13 Kartu Di Dalam Kotak
              </span>
            </div>
          </div>

          {zoomRange && (
            <label className="flex items-center gap-3 text-xs text-[#A3B3AC]">
              <span className="shrink-0 font-semibold">Zoom ({zoomValue.toFixed(1)}x)</span>
              <input
                type="range"
                min={zoomRange.min}
                max={Math.min(4, zoomRange.max)}
                step={zoomRange.step}
                value={zoomValue}
                onChange={(e) => void handleZoomChange(Number(e.target.value))}
                className="w-full accent-amber-500"
              />
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-amber-200">
              {scanning ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-400 shrink-0" />
              ) : (
                <ScanLine className="h-4 w-4 text-emerald-400 shrink-0" />
              )}
              <span>{cameraStatus}</span>
            </div>

            <button
              type="button"
              disabled={!cameraReady}
              onClick={handleManualCameraSnapshot}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#06110B] hover:bg-emerald-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="h-4 w-4" />
              <span>Jepret & Scan Sekarang</span>
            </button>
          </div>
        </div>
      )}

      {/* Screen-Photo Contrast Boost Toggle */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs text-[#A3B3AC] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enhanceScreenPhoto}
            onChange={(e) => {
              const next = e.target.checked;
              setEnhanceScreenPhoto(next);
              if (selectedFile && !scanning && !cameraOpen) {
                void runScan(selectedFile, rotation, cropRect, next);
              }
            }}
            className="h-4 w-4 rounded border-[#2E3C36] bg-[#0B110F] accent-amber-500"
          />
          <span>Mode Foto Layar HP (perkuat kontras kartu redup)</span>
        </label>
      </div>

      {/* Focus Area / Crop Controls when image is loaded */}
      {selectedFile && fullPreviewUrl && !cameraOpen && (
        <div className="mt-3 rounded-xl border border-[#202D27] bg-[#0B110F] p-3 space-y-2.5">
          {mode === 'single' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8B9B94] mr-1">
                <Crop className="h-3.5 w-3.5 text-amber-400" />
                Fokus:
              </span>
              {CROP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={scanning}
                  onClick={() => handleApplyCropPreset(p.id)}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    cropPreset === p.id && !showCustomSliders
                      ? 'bg-amber-500 text-[#090E0C]'
                      : 'bg-[#18221E] text-[#C4D0CB] hover:bg-[#22302A]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                disabled={scanning}
                onClick={() => {
                  setShowCustomSliders((v) => !v);
                  setCropPreset('custom');
                }}
                className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  showCustomSliders || cropPreset === 'custom'
                    ? 'bg-amber-500 text-[#090E0C]'
                    : 'bg-[#18221E] text-[#C4D0CB] hover:bg-[#22302A]'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Atur Area</span>
              </button>
            </div>
          )}

          {/* Visual Preview with Active Crop Overlay */}
          <div className="relative mx-auto overflow-hidden rounded-lg border border-[#22302A] bg-black/40">
            <img
              src={fullPreviewUrl}
              alt="Pratinjau gambar Capsa Susun"
              referrerPolicy="no-referrer"
              className="block max-h-60 w-full object-contain"
            />
            {(cropRect.x > 0 || cropRect.y > 0 || cropRect.w < 0.99 || cropRect.h < 0.99) && (
              <div
                aria-hidden="true"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
                className="pointer-events-none absolute border-2 border-amber-400 bg-amber-400/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
              />
            )}
          </div>

          {showCustomSliders && (
            <div className="space-y-2 pt-1">
              <div className="grid grid-cols-2 gap-2 text-[11px] text-[#A3B3AC]">
                <label className="flex flex-col gap-1">
                  <span>Geser Kiri ({Math.round(cropRect.x * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={70}
                    value={Math.round(cropRect.x * 100)}
                    onChange={(e) => {
                      const nx = Number(e.target.value) / 100;
                      setCropRect((r) => ({ ...r, x: nx, w: Math.min(r.w, 1 - nx) }));
                    }}
                    className="accent-amber-500"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>Geser Atas ({Math.round(cropRect.y * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={70}
                    value={Math.round(cropRect.y * 100)}
                    onChange={(e) => {
                      const ny = Number(e.target.value) / 100;
                      setCropRect((r) => ({ ...r, y: ny, h: Math.min(r.h, 1 - ny) }));
                    }}
                    className="accent-amber-500"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>Lebar Area ({Math.round(cropRect.w * 100)}%)</span>
                  <input
                    type="range"
                    min={20}
                    max={Math.round((1 - cropRect.x) * 100)}
                    value={Math.round(cropRect.w * 100)}
                    onChange={(e) =>
                      setCropRect((r) => ({ ...r, w: Number(e.target.value) / 100 }))
                    }
                    className="accent-amber-500"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>Tinggi Area ({Math.round(cropRect.h * 100)}%)</span>
                  <input
                    type="range"
                    min={20}
                    max={Math.round((1 - cropRect.y) * 100)}
                    value={Math.round(cropRect.h * 100)}
                    onChange={(e) =>
                      setCropRect((r) => ({ ...r, h: Number(e.target.value) / 100 }))
                    }
                    className="accent-amber-500"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={scanning}
                onClick={() => void runScan(selectedFile, rotation, cropRect, enhanceScreenPhoto)}
                className="w-full min-h-[40px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-[#090E0C] hover:bg-amber-400 cursor-pointer"
              >
                Scan Ulang Area Terpilih
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scanning Loading State */}
      {scanning && !cameraOpen && (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs sm:text-sm font-medium text-amber-200">
          <Loader2 className="h-4 w-4 animate-spin shrink-0 text-amber-400" />
          <span>{scanStatusText}</span>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/35 p-3 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Single Hand Scan Review + Quick-Fix Editor */}
      {singleResult && !scanning && !cameraOpen && (
        <div className="mt-4 rounded-xl border border-[#24332C] bg-[#0B110F] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">
              Hasil Scan ({singleResult.platformGuess}) ·{' '}
              <span
                className={`font-mono tabular-nums ${
                  singleResult.cards.length === 13 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {singleResult.cards.length}/13 kartu
              </span>
            </span>
            <div className="flex items-center gap-2">
              {selectedFile && singleResult.cards.length < 13 && (
                <button
                  type="button"
                  onClick={() => void runScan(selectedFile, rotation, cropRect, true)}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/30 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Refresh Scan</span>
                </button>
              )}
              <span className="text-[11px] text-[#8B9B94]">Tap kartu untuk koreksi</span>
            </div>
          </div>

          {singleResult.notes && (
            <p className="text-[11px] text-[#96A69F]">{singleResult.notes}</p>
          )}

          {singleResult.uncertainCards.length > 0 && (
            <p className="text-[11px] font-medium text-amber-300">
              Kartu agak samar: {singleResult.uncertainCards.join(', ')} — tap untuk sesuaikan.
            </p>
          )}

          <div className="flex flex-wrap gap-1.5 items-center">
            {singleResult.cards.map((cid, idx) => {
              const isUncertain = singleResult.uncertainCards.includes(cid);
              const isEditing = editingIndex === idx;
              return (
                <PokerCardFace
                  key={`${cid}-${idx}`}
                  cardId={cid}
                  compact
                  selected={isEditing || isUncertain}
                  onClick={() => {
                    setShowAddMissing(false);
                    setEditingIndex(isEditing ? null : idx);
                  }}
                />
              );
            })}

            {singleResult.cards.length < 13 && (
              <button
                type="button"
                onClick={() => {
                  setEditingIndex(null);
                  setShowAddMissing((v) => !v);
                }}
                className="inline-flex h-14 w-10 flex-col items-center justify-center rounded-lg border border-dashed border-amber-500/60 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                title="Tambah kartu kurang"
              >
                <Plus className="h-4 w-4" />
                <span className="text-[9px] font-bold">+{13 - singleResult.cards.length}</span>
              </button>
            )}
          </div>

          {/* Missing Card Quick Picker */}
          {showAddMissing && singleResult.cards.length < 13 && (
            <div className="rounded-xl border border-amber-500/40 bg-[#121B17] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-amber-300">
                  Pilih Kartu Tambahan ({13 - singleResult.cards.length} kurang)
                </span>
                <button
                  type="button"
                  onClick={() => setShowAddMissing(false)}
                  className="text-[#8B9B94] hover:text-white cursor-pointer"
                >
                  Tutup
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1 sm:grid-cols-13">
                {ALL_CARD_IDS.map((cid) => {
                  const used = singleResult.cards.includes(cid) || takenCardIds.includes(cid);
                  const p = parseCard(cid);
                  return (
                    <button
                      key={cid}
                      type="button"
                      disabled={used}
                      onClick={() => handleAddMissingCard(cid)}
                      className={`min-h-[34px] rounded border font-mono text-[11px] font-bold cursor-pointer ${
                        used
                          ? 'border-[#1C2621] bg-[#0B110F] text-[#3E4C46] cursor-not-allowed'
                          : 'border-[#2B3B34] bg-[#18221E] hover:border-amber-400'
                      } ${!used && p.isRed ? 'text-rose-400' : !used ? 'text-white' : ''}`}
                    >
                      {p.rankLabel}
                      {p.suitSymbol}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1-Tap Rank & Suit Quick-Fix Strip */}
          {editingIndex !== null && singleResult.cards[editingIndex] && (
            <div className="rounded-xl border border-amber-500/40 bg-[#121B17] p-3 space-y-2.5">
              {(() => {
                const current = parseCard(singleResult.cards[editingIndex]);
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">
                        Koreksi Kartu #{editingIndex + 1} ({current.rankLabel}
                        {current.suitSymbol})
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingIndex(null)}
                        className="text-xs text-[#8B9B94] hover:text-white cursor-pointer"
                      >
                        Selesai
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {SUITS.map((s) => (
                        <button
                          key={s.code}
                          type="button"
                          onClick={() =>
                            handleEditScannedCard(editingIndex, `${current.rankLabel}${s.code}`)
                          }
                          className={`min-h-[38px] rounded-lg border text-sm font-bold cursor-pointer ${
                            current.suit === s.code
                              ? 'border-amber-400 bg-amber-500/20 text-white'
                              : 'border-[#26342E] bg-[#0B110F] text-[#C4D0CB]'
                          }`}
                        >
                          <span className={s.isRed ? 'text-rose-400' : 'text-white'}>
                            {s.symbol}
                          </span>{' '}
                          <span className="text-xs">{s.name}</span>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {RANKS_DESC.map((r) => (
                        <button
                          key={r.label}
                          type="button"
                          onClick={() =>
                            handleEditScannedCard(editingIndex, `${r.label}${current.suit}`)
                          }
                          className={`min-h-[34px] rounded-lg border font-mono text-xs font-bold cursor-pointer ${
                            current.rankLabel === r.label
                              ? 'border-amber-400 bg-amber-500 text-[#090E0C]'
                              : 'border-[#26342E] bg-[#0B110F] text-slate-200'
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          <button
            type="button"
            disabled={singleResult.cards.length === 0}
            onClick={handleConfirmSingle}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-[#06110B] transition-colors hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
          >
            <Check className="h-4 w-4" />
            <span>
              Terapkan {singleResult.cards.length} Kartu ke Pemain {seatNumber ?? ''}
            </span>
          </button>
        </div>
      )}

      {/* Full-Table Scan Review */}
      {tableResult && !scanning && !cameraOpen && (
        <div className="mt-4 rounded-xl border border-[#24332C] bg-[#0B110F] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">
              Hasil Scan Meja ({tableResult.platformGuess}) · {tableResult.seats.length} kursi
            </span>
          </div>

          {tableResult.notes && (
            <p className="text-[11px] text-[#96A69F]">{tableResult.notes}</p>
          )}

          <div className="space-y-2.5">
            {tableResult.seats.map((s) => (
              <div
                key={s.seatPosition}
                className="rounded-lg border border-[#1E2A25] bg-[#111916] p-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">
                    {s.playerName} ({posLabel[s.seatPosition] ?? `P${s.suggestedSeat}`})
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      s.cards.length === 13 ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {s.cards.length}/13 kartu
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {s.cards.map((cid) => (
                    <PokerCardFace
                      key={cid}
                      cardId={cid}
                      compact
                      selected={s.uncertainCards.includes(cid)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={tableResult.seats.length === 0}
            onClick={handleConfirmTable}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-[#06110B] transition-colors hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
          >
            <Check className="h-4 w-4" />
            <span>Terapkan Semua Kartu ke Kamar {roomCode}</span>
          </button>
        </div>
      )}
    </section>
  );
}
