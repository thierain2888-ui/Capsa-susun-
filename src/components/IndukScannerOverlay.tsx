import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  Check,
  Flashlight,
  Loader2,
  ScanLine,
  X,
  Zap,
} from 'lucide-react';
import { solveBestCapsa, validateArrangement } from '../lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../types/room.ts';
import { PokerCardFace } from './PlayingCardTile.tsx';

export type PlatformFilter = 'auto' | 'pkv' | 'idn';

export type IndukScannerTarget =
  | { kind: 'sequential'; startSeat: 1 | 2 | 3 }
  | { kind: 'single'; seat: 1 | 2 | 3 }
  | { kind: 'table' };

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

interface IndukScannerOverlayProps {
  target: IndukScannerTarget;
  room: RoomState;
  platformHint: PlatformFilter;
  modeKilat: boolean;
  onClose: () => void;
  onApplySingleSeat: (
    seat: SeatNumber,
    cards: string[],
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
  onApplyTableSeats: (
    seats: Array<{
      seat: SeatNumber;
      name?: string;
      cards: string[];
      arrangement: CapsaArrangement | null;
    }>,
  ) => void;
  onCacheSeatImage?: (seat: 1 | 2 | 3, dataUrl: string) => void;
}

const CAMERA_GUIDE_RECT = { x: 0.06, y: 0.14, w: 0.88, h: 0.72 };

function filterUniqueAgainstTaken(
  rawCards: string[],
  takenSet: Set<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const cid of rawCards) {
    if (!seen.has(cid) && !takenSet.has(cid) && out.length < 13) {
      seen.add(cid);
      out.push(cid);
    }
  }
  return out;
}

export function IndukScannerOverlay({
  target,
  room,
  platformHint,
  modeKilat,
  onClose,
  onApplySingleSeat,
  onApplyTableSeats,
  onCacheSeatImage,
}: IndukScannerOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopActiveRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const [currentSeat, setCurrentSeat] = useState<1 | 2 | 3>(
    target.kind === 'sequential' ? target.startSeat : target.kind === 'single' ? target.seat : 1,
  );
  const [cameraReady, setCameraReady] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [autoRunning, setAutoRunning] = useState(modeKilat);
  const [statusText, setStatusText] = useState('Membuka kamera scanner...');
  const [error, setError] = useState<string | null>(null);
  const [lastCards, setLastCards] = useState<string[]>([]);
  const [tablePreview, setTablePreview] = useState<TableScanResult | null>(null);

  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Track cards captured during this session so sequential P1 -> P2 -> P3 never collide
  const sessionCardsRef = useRef<Record<1 | 2 | 3, string[]>>({
    1: [...room.seats[0].cards],
    2: [...room.seats[1].cards],
    3: [...room.seats[2].cards],
  });

  useEffect(() => {
    sessionCardsRef.current = {
      1: [...room.seats[0].cards],
      2: [...room.seats[1].cards],
      3: [...room.seats[2].cards],
    };
  }, [room]);

  const stopStream = useCallback(() => {
    loopActiveRef.current = false;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const captureFrame = useCallback((boost: boolean): string | null => {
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
    if (boost) {
      ctx.filter = 'contrast(1.16) brightness(1.04) saturate(1.1)';
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.92);
  }, []);

  const scanSeatOnce = useCallback(
    async (
      seat: 1 | 2 | 3,
      dataUrl: string,
      retryAttempt: number,
      previousCards: string[],
      signal: AbortSignal,
    ): Promise<SingleScanResult> => {
      const res = await fetch('/api/scan-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          mode: 'single',
          roomCode: room.roomCode,
          seat,
          retryAttempt,
          previousCards,
          platformHint,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.error || 'Gagal memindai kartu') as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return data as SingleScanResult;
    },
    [platformHint, room.roomCode],
  );

  const scanTableOnce = useCallback(
    async (dataUrl: string, signal: AbortSignal): Promise<TableScanResult> => {
      const res = await fetch('/api/scan-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          mode: 'table',
          roomCode: room.roomCode,
          platformHint,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.error || 'Gagal memindai meja') as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return data as TableScanResult;
    },
    [platformHint, room.roomCode],
  );

  const commitSeatResult = useCallback(
    (seat: 1 | 2 | 3, cards: string[], rawArr: CapsaArrangement | null) => {
      let arr = rawArr;
      let ready = false;
      if (cards.length === 13) {
        if (arr && validateArrangement(arr).isValid) {
          ready = true;
        } else {
          const solved = solveBestCapsa(cards);
          if (solved[0]) {
            arr = solved[0].arrangement;
            ready = true;
          }
        }
      }
      sessionCardsRef.current[seat] = cards;
      onApplySingleSeat(seat, cards, arr, ready);
    },
    [onApplySingleSeat],
  );

  const activeSeatRef = useRef<1 | 2 | 3>(currentSeat);
  useEffect(() => {
    activeSeatRef.current = currentSeat;
  }, [currentSeat]);

  const runLoop = useCallback(async () => {
    if (loopActiveRef.current) return;
    loopActiveRef.current = true;
    let attempt = 0;
    let bestCards: string[] = [];

    while (loopActiveRef.current && streamRef.current) {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }

      const frameUrl = captureFrame(attempt > 0);
      if (!frameUrl) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setScanning(true);
      setError(null);

      try {
        if (target.kind === 'table') {
          setStatusText('Memindai seluruh meja (39/52 kartu)...');
          const result = await scanTableOnce(frameUrl, controller.signal);
          setTablePreview(result);
          const fullCount = result.seats.filter((s) => s.cards.length === 13).length;
          if (fullCount >= 3) {
            const payload = result.seats.map((s) => {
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
            onApplyTableSeats(payload);
            setScanning(false);
            stopStream();
            onClose();
            return;
          }
          setStatusText(`Terdeteksi ${fullCount} kursi lengkap — mengulang otomatis...`);
          attempt++;
        } else {
          const seatNow = activeSeatRef.current;
          if (onCacheSeatImage) {
            onCacheSeatImage(seatNow, frameUrl);
          }

          setStatusText(
            bestCards.length > 0
              ? `P${seatNow}: ${bestCards.length}/13 kartu — refresh cari sisa ${13 - bestCards.length} kartu...`
              : `Memindai kilat kartu P${seatNow}...`,
          );

          const raw = await scanSeatOnce(
            seatNow,
            frameUrl,
            attempt > 0 ? 1 : 0,
            bestCards,
            controller.signal,
          );

          const taken = new Set<string>();
          ([1, 2, 3] as const).forEach((s) => {
            if (s !== seatNow) {
              sessionCardsRef.current[s].forEach((c) => taken.add(c));
            }
          });

          const validCards = filterUniqueAgainstTaken(raw.cards, taken);
          if (validCards.length >= bestCards.length) {
            bestCards = validCards;
            setLastCards(validCards);
          }

          if (bestCards.length === 13) {
            commitSeatResult(seatNow, bestCards, raw.arrangement);
            if (target.kind === 'sequential' && seatNow < 3) {
              const nextSeat = (seatNow + 1) as 1 | 2 | 3;
              activeSeatRef.current = nextSeat;
              setCurrentSeat(nextSeat);
              bestCards = [];
              attempt = 0;
              setLastCards([]);
              setStatusText(`P${seatNow} lengkap (13/13)! Arahkan ke HP P${nextSeat}...`);
              setScanning(false);
              await new Promise((r) => setTimeout(r, 1200));
              continue;
            } else {
              setScanning(false);
              stopStream();
              onClose();
              return;
            }
          }

          setStatusText(
            `P${seatNow}: baru ${bestCards.length}/13 kartu — refresh otomatis (percobaan ${attempt + 1})...`,
          );
          attempt++;
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') break;
        const status = (err as Error & { status?: number }).status;
        if (status === 429) {
          loopActiveRef.current = false;
          setAutoRunning(false);
          setError(err instanceof Error ? err.message : 'Kuota scan AI sedang dibatasi (429).');
          setStatusText('Auto-Scan dihentikan (kuota AI penuh). Gunakan Koreksi Manual.');
          break;
        }
        setStatusText('Mengulang pemindaian...');
        attempt++;
      } finally {
        setScanning(false);
        abortRef.current = null;
      }

      if (!loopActiveRef.current) break;
      await new Promise((r) => setTimeout(r, 400));
    }
  }, [
    captureFrame,
    commitSeatResult,
    onApplyTableSeats,
    onCacheSeatImage,
    onClose,
    scanSeatOnce,
    scanTableOnce,
    stopStream,
    target.kind,
  ]);

  // Open camera immediately when overlay mounts
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Kamera langsung tidak tersedia di browser ini.');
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
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          if (caps.torch) setTorchSupported(true);
        }

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setCameraReady(true);
          setStatusText(
            target.kind === 'table'
              ? 'Arahkan kotak ke meja penuh (3 atau 4 pemain)...'
              : `Arahkan kotak ke 13 kartu P${activeSeatRef.current}...`,
          );
          if (modeKilat) {
            void runLoop();
          }
        }
      } catch {
        setError('Izin kamera ditolak atau kamera tidak ditemukan.');
      }
    })();

    return () => {
      cancelled = true;
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleManualShoot = async () => {
    if (scanning) return;
    const wasLooping = loopActiveRef.current;
    if (wasLooping) {
      loopActiveRef.current = false;
      abortRef.current?.abort();
    }

    const frameUrl = captureFrame(false);
    if (!frameUrl) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setScanning(true);
    setError(null);

    try {
      if (target.kind === 'table') {
        setStatusText('Memindai foto meja...');
        const result = await scanTableOnce(frameUrl, controller.signal);
        setTablePreview(result);
        const payload = result.seats.map((s) => {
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
        onApplyTableSeats(payload);
        stopStream();
        onClose();
      } else {
        const seatNow = activeSeatRef.current;
        if (onCacheSeatImage) onCacheSeatImage(seatNow, frameUrl);

        let best: string[] = [];
        let bestArr: CapsaArrangement | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (controller.signal.aborted) break;
          const useUrl = attempt === 0 ? frameUrl : captureFrame(true) || frameUrl;
          if (attempt > 0) {
            setStatusText(
              `P${seatNow}: baru ${best.length}/13 — refresh otomatis (${attempt + 1}/3)...`,
            );
          } else {
            setStatusText(`Memindai P${seatNow}...`);
          }
          const raw = await scanSeatOnce(seatNow, useUrl, attempt, best, controller.signal);
          const taken = new Set<string>();
          ([1, 2, 3] as const).forEach((s) => {
            if (s !== seatNow) sessionCardsRef.current[s].forEach((c) => taken.add(c));
          });
          const valid = filterUniqueAgainstTaken(raw.cards, taken);
          if (valid.length >= best.length) {
            best = valid;
            bestArr = raw.arrangement;
            setLastCards(valid);
          }
          if (best.length === 13) break;
        }

        if (best.length > 0) {
          commitSeatResult(seatNow, best, bestArr);
        }

        if (best.length === 13) {
          if (target.kind === 'sequential' && seatNow < 3) {
            const nextSeat = (seatNow + 1) as 1 | 2 | 3;
            activeSeatRef.current = nextSeat;
            setCurrentSeat(nextSeat);
            setLastCards([]);
            setStatusText(`P${seatNow} lengkap! Lanjut arahkan ke P${nextSeat}...`);
          } else {
            stopStream();
            onClose();
          }
        } else {
          setStatusText(
            `P${seatNow} tersimpan ${best.length}/13 kartu. Arahkan lebih dekat & jepret lagi atau tekan Refresh.`,
          );
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Gagal memindai.');
      }
    } finally {
      setScanning(false);
      abortRef.current = null;
    }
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

  const handleAdvanceSeat = () => {
    if (target.kind !== 'sequential' || currentSeat >= 3) return;
    const next = (currentSeat + 1) as 1 | 2 | 3;
    activeSeatRef.current = next;
    setCurrentSeat(next);
    setLastCards([]);
    setStatusText(`Beralih ke P${next} — arahkan kotak ke 13 kartu P${next}...`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kamera Scanner Capsa Susun"
      className="fixed inset-0 z-50 flex flex-col bg-[#06090C]/95 backdrop-blur-sm"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#1D2832] bg-[#0D1318] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ScanLine className="h-4 w-4 text-amber-400 shrink-0" />
            <h2 className="truncate text-sm sm:text-base font-bold text-white">
              {target.kind === 'sequential'
                ? `Kamera Beruntun · Sedang Scan P${currentSeat}`
                : target.kind === 'table'
                  ? 'Kamera 1 Foto Sekaligus (Meja Penuh)'
                  : `Kamera Scanner · Beta39 P${currentSeat}`}
            </h2>
          </div>
          {target.kind === 'sequential' && (
            <div className="mt-1 flex items-center gap-2 text-[11px] font-mono">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    activeSeatRef.current = s;
                    setCurrentSeat(s);
                    setLastCards([]);
                  }}
                  className={`rounded px-2 py-0.5 font-bold cursor-pointer ${
                    currentSeat === s
                      ? 'bg-[#F5B014] text-[#090E0C]'
                      : sessionCardsRef.current[s].length === 13
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-[#1A242D] text-[#98A8B6]'
                  }`}
                >
                  P{s} ({sessionCardsRef.current[s].length}/13)
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                torchOn ? 'bg-amber-500 text-[#090E0C]' : 'bg-[#1A242D] text-[#D0DCE5]'
              }`}
            >
              <Flashlight className="h-4 w-4" />
              <span>Flash</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
          >
            <X className="h-4 w-4" />
            <span>Tutup</span>
          </button>
        </div>
      </div>

      {/* Camera Viewfinder */}
      <div className="relative flex-1 overflow-hidden bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="h-full w-full object-cover"
        />

        {/* Framing Box */}
        <div
          aria-hidden="true"
          style={{
            left: `${CAMERA_GUIDE_RECT.x * 100}%`,
            top: `${CAMERA_GUIDE_RECT.y * 100}%`,
            width: `${CAMERA_GUIDE_RECT.w * 100}%`,
            height: `${CAMERA_GUIDE_RECT.h * 100}%`,
          }}
          className="pointer-events-none absolute rounded-2xl border-2 border-[#F5B014] shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
        >
          <span className="absolute -top-6 left-0 rounded-lg bg-[#F5B014] px-2.5 py-0.5 text-[11px] font-extrabold text-[#090E0C]">
            {target.kind === 'table'
              ? 'Posisikan Meja Kartu Di Dalam Kotak'
              : `Arahkan 13 Kartu P${currentSeat} Di Dalam Kotak`}
          </span>
        </div>

        {/* Last Detected Cards Preview Ribbon */}
        {lastCards.length > 0 && target.kind !== 'table' && (
          <div className="absolute bottom-3 left-3 right-3 rounded-xl border border-[#253442] bg-[#0B1116]/90 p-2 backdrop-blur">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-bold text-white">Terdeteksi P{currentSeat}</span>
              <span className="font-mono font-bold text-amber-400">{lastCards.length}/13</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {lastCards.map((c) => (
                <PokerCardFace key={c} cardId={c} compact />
              ))}
            </div>
          </div>
        )}

        {tablePreview && target.kind === 'table' && (
          <div className="absolute bottom-3 left-3 right-3 rounded-xl border border-[#253442] bg-[#0B1116]/90 p-2.5 text-xs text-white">
            {tablePreview.seats.map((s) => (
              <div key={s.seatPosition} className="flex items-center justify-between">
                <span>{s.playerName}</span>
                <span className="font-mono text-amber-400">{s.cards.length}/13</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="border-t border-[#1D2832] bg-[#0D1318] p-3.5 space-y-2.5">
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-200 min-w-0">
            {scanning ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#F5B014] shrink-0" />
            ) : (
              <Check className="h-4 w-4 text-[#22D68A] shrink-0" />
            )}
            <span className="truncate">{statusText}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !autoRunning;
              setAutoRunning(next);
              if (next && cameraReady) {
                void runLoop();
              } else {
                loopActiveRef.current = false;
              }
            }}
            className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold shrink-0 cursor-pointer ${
              autoRunning
                ? 'bg-[#3D2E16] border border-amber-500/50 text-amber-300'
                : 'bg-[#1A242D] text-[#98A8B6]'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{autoRunning ? 'Auto-Scan ON' : 'Auto-Scan OFF'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!cameraReady || scanning}
            onClick={() => void handleManualShoot()}
            className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#F5B014] px-4 py-2.5 text-sm font-extrabold text-[#090E0C] hover:bg-[#FBBF24] disabled:opacity-50 cursor-pointer"
          >
            <Camera className="h-4 w-4" />
            <span>
              {target.kind === 'table' ? 'Jepret & Scan Meja' : `Jepret & Scan P${currentSeat}`}
            </span>
          </button>

          {target.kind === 'sequential' && currentSeat < 3 && (
            <button
              type="button"
              onClick={handleAdvanceSeat}
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#22D68A] px-4 py-2.5 text-xs sm:text-sm font-bold text-[#05140D] hover:bg-[#34E39A] shrink-0 cursor-pointer"
            >
              <span>Lanjut P{currentSeat + 1}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
