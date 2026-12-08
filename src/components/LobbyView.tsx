import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  ImagePlus,
  Link as LinkIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Share2,
  Smartphone,
  Trash2,
  Trophy,
  Tv,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  ALL_CARD_IDS,
  RANKS_DESC,
  SUITS,
  compareCapsaPlayers,
  parseCard,
  solveBestCapsa,
  validateArrangement,
} from '../lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../types/room.ts';
import { PickerCardButton, PokerCardFace } from './PlayingCardTile.tsx';
import {
  IndukScannerOverlay,
  type IndukScannerTarget,
  type PlatformFilter,
} from './IndukScannerOverlay.tsx';

interface LobbyViewProps {
  room: RoomState;
  viewTab: 'friendly' | 'lobby';
  onChangeViewTab: (tab: 'friendly' | 'lobby') => void;
  onApplyRoomCode: (code: string) => void;
  onRandomRoomCode: () => void;
  onUpdateTableName: (name: string) => void;
  onOpenSeat: (seat: SeatNumber) => void;
  onToggleCard: (seat: SeatNumber, card: string) => void;
  onClearSeat: (seat: SeatNumber) => void;
  onApplyScan: (
    seat: SeatNumber,
    cards: string[],
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
  onAutoFillSeat: (seat: SeatNumber) => void;
  onApplyTableScan: (
    seats: Array<{
      seat: SeatNumber;
      name?: string;
      cards: string[];
      arrangement: CapsaArrangement | null;
    }>,
  ) => void;
  onRefreshRoom: () => Promise<RoomState | null>;
  onResetRound: () => void;
  onNotify: (msg: string) => void;
}

async function fileToNormalizedDataUrl(file: File, boostContrast: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca gambar'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid'));
      img.onload = () => {
        const maxDim = 1800;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        if (boostContrast) {
          ctx.filter = 'contrast(1.16) brightness(1.04) saturate(1.1)';
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.93));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function LobbyView({
  room,
  viewTab,
  onChangeViewTab,
  onApplyRoomCode,
  onRandomRoomCode,
  onUpdateTableName,
  onOpenSeat,
  onToggleCard,
  onClearSeat,
  onApplyScan,
  onAutoFillSeat,
  onApplyTableScan,
  onRefreshRoom,
  onResetRound,
  onNotify,
}: LobbyViewProps) {
  const [codeInput, setCodeInput] = useState(room.roomCode);
  const [tableInput, setTableInput] = useState(room.tableName);
  const [copiedSeat, setCopiedSeat] = useState<SeatNumber | null>(null);

  // Reference-UI controls for Friendly Display · Induk
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('auto');
  const [modeKilat, setModeKilat] = useState(true);
  const [scannerTarget, setScannerTarget] = useState<IndukScannerTarget | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualSeat, setManualSeat] = useState<SeatNumber>(1);
  const [displayExpanded, setDisplayExpanded] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  // Per-seat & full-table gallery file inputs
  const tableGalleryRef = useRef<HTMLInputElement | null>(null);
  const seatGalleryTargetRef = useRef<1 | 2 | 3>(1);
  const seatGalleryRef = useRef<HTMLInputElement | null>(null);
  const cachedSeatImageRef = useRef<Partial<Record<1 | 2 | 3, string>>>({});
  const displaySectionRef = useRef<HTMLDivElement | null>(null);

  // Keep local inputs synced when roomCode / tableName updates from server
  const [lastSyncedCode, setLastSyncedCode] = useState(room.roomCode);
  if (room.roomCode !== lastSyncedCode) {
    setLastSyncedCode(room.roomCode);
    setCodeInput(room.roomCode);
  }

  const [lastSyncedTable, setLastSyncedTable] = useState(room.tableName);
  if (room.tableName !== lastSyncedTable) {
    setLastSyncedTable(room.tableName);
    setTableInput(room.tableName);
  }

  const p123Count =
    room.seats[0].cards.length + room.seats[1].cards.length + room.seats[2].cards.length;

  const totalUsedCards = useMemo(() => {
    const used = new Set<string>();
    for (const s of room.seats) {
      for (const c of s.cards) used.add(c);
    }
    return used;
  }, [room.seats]);

  const remainingBySuit = useMemo(() => {
    return SUITS.map((suit) => {
      const cards = ALL_CARD_IDS.filter(
        (id) => id.endsWith(suit.code) && !totalUsedCards.has(id),
      ).map(parseCard);
      return { ...suit, cards };
    });
  }, [totalUsedCards]);

  const readySeats = useMemo(() => {
    return room.seats.filter((s) => {
      if (s.cards.length !== 13 || !s.arrangement) return false;
      return validateArrangement(s.arrangement).isValid;
    });
  }, [room.seats]);

  const showdownMatrix = useMemo(() => {
    if (readySeats.length < 2) return [];
    return readySeats.map((seatA) => {
      let netPoints = 0;
      const vs: { vsSeat: SeatNumber; pts: number; note: string }[] = [];
      for (const seatB of readySeats) {
        if (seatA.seat === seatB.seat || !seatA.arrangement || !seatB.arrangement) continue;
        const res = compareCapsaPlayers(seatA.arrangement, seatB.arrangement);
        netPoints += res.pointsDelta;
        vs.push({ vsSeat: seatB.seat, pts: res.pointsDelta, note: res.note });
      }
      const evals = seatA.arrangement ? validateArrangement(seatA.arrangement) : null;
      return { seat: seatA, netPoints, vs, evals };
    });
  }, [readySeats]);

  const buildSeatUrl = (seat: SeatNumber) => {
    const url = new URL(window.location.href);
    url.pathname = '/beta39';
    url.searchParams.set('room', room.roomCode);
    url.searchParams.set('seat', String(seat));
    return url.toString();
  };

  const handleCopySeat = async (seat: SeatNumber) => {
    const link = buildSeatUrl(seat);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedSeat(seat);
      onNotify(`Link P${seat} disalin`);
      window.setTimeout(() => {
        setCopiedSeat((curr) => (curr === seat ? null : curr));
      }, 2000);
    } catch {
      onNotify('Gagal menyalin link');
    }
  };

  const handleShareSeat = async (seat: SeatNumber) => {
    const link = buildSeatUrl(seat);
    const title = `${room.tableName} · P${seat} — Capsa Susun`;
    const text = `Buka link ini di HP Pemain ${seat} (Kamar ${room.roomCode}):`;

    if (navigator.share) {
      try {
        await navigator.share({ title, text, url: link });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopySeat(seat);
  };

  const handleRoomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned) {
      onApplyRoomCode(cleaned);
    }
  };

  // Scan single seat from gallery file or cached image with automatic 13-card retry
  const runSingleSeatImageScan = async (
    seat: 1 | 2 | 3,
    dataUrl: string,
    forceBoost = false,
  ) => {
    cachedSeatImageRef.current[seat] = dataUrl;
    setBusyLabel(`Memindai P${seat}...`);

    const takenByOthers = new Set<string>();
    room.seats.forEach((s) => {
      if (s.seat !== seat && s.seat !== 4) s.cards.forEach((c) => takenByOthers.add(c));
    });

    try {
      let bestCards: string[] = [];
      let bestArr: CapsaArrangement | null = null;

      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) {
          setBusyLabel(`P${seat}: ${bestCards.length}/13 kartu — refresh otomatis (${attempt + 1}/5)...`);
        }

        const res = await fetch('/api/scan-cards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: dataUrl,
            mimeType: 'image/jpeg',
            mode: 'single',
            roomCode: room.roomCode,
            seat,
            retryAttempt: forceBoost || attempt > 0 ? Math.max(1, attempt) : 0,
            previousCards: bestCards,
            platformHint: platformFilter,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal memindai foto');

        const seen = new Set<string>();
        const valid: string[] = [];
        for (const c of (data.cards ?? []) as string[]) {
          if (!seen.has(c) && !takenByOthers.has(c) && valid.length < 13) {
            seen.add(c);
            valid.push(c);
          }
        }
        if (valid.length >= bestCards.length) {
          bestCards = valid;
          bestArr = data.arrangement ?? null;
        }
        if (bestCards.length === 13) break;
      }

      let finalArr = bestArr;
      let isReady = false;
      if (bestCards.length === 13) {
        if (finalArr && validateArrangement(finalArr).isValid) {
          isReady = true;
        } else {
          const solved = solveBestCapsa(bestCards);
          if (solved[0]) {
            finalArr = solved[0].arrangement;
            isReady = true;
          }
        }
      }

      onApplyScan(seat, bestCards, finalArr, isReady);
      onNotify(
        bestCards.length === 13
          ? `P${seat} lengkap 13/13 kartu!`
          : `P${seat} terbaca ${bestCards.length}/13 kartu — tekan Refresh atau Koreksi Manual.`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memindai foto P' + seat);
    } finally {
      setBusyLabel(null);
    }
  };

  // Full table gallery scan (39/52 cards)
  const handleTableGalleryPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusyLabel('Memindai seluruh meja dari galeri...');
    try {
      const dataUrl = await fileToNormalizedDataUrl(file, false);
      const res = await fetch('/api/scan-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          mode: 'table',
          roomCode: room.roomCode,
          platformHint: platformFilter,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memindai screenshot meja');

      const seatsPayload = (
        (data.seats ?? []) as Array<{
          suggestedSeat: SeatNumber;
          playerName: string;
          cards: string[];
          arrangement: CapsaArrangement | null;
        }>
      ).map((s) => {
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

      onApplyTableScan(seatsPayload);
      setDisplayExpanded(true);
      onNotify(`${seatsPayload.length} kursi terbaca (${data.platformGuess || 'Capsa'})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memindai foto galeri');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleSeatGalleryPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const seat = seatGalleryTargetRef.current;
    try {
      const dataUrl = await fileToNormalizedDataUrl(file, true);
      await runSingleSeatImageScan(seat, dataUrl, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membaca file');
    }
  };

  const handleRefreshSeat = async (seat: 1 | 2 | 3) => {
    const currentSeat = room.seats[seat - 1];
    const cachedUrl = cachedSeatImageRef.current[seat];
    if (cachedUrl && currentSeat.cards.length < 13) {
      await runSingleSeatImageScan(seat, cachedUrl, true);
      return;
    }
    setBusyLabel(`Menyinkronkan P${seat}...`);
    const fresh = await onRefreshRoom();
    setBusyLabel(null);
    const count = fresh ? fresh.seats[seat - 1].cards.length : currentSeat.cards.length;
    onNotify(`P${seat} disinkronkan (${count}/13 kartu)`);
  };

  const handleDisplayClick = async () => {
    setBusyLabel('Menarik data P1–P3 & menghitung sisa kartu...');
    const latest = await onRefreshRoom();
    setBusyLabel(null);

    const targetRoom = latest ?? room;
    const p123Ready =
      targetRoom.seats[0].cards.length === 13 &&
      targetRoom.seats[1].cards.length === 13 &&
      targetRoom.seats[2].cards.length === 13;

    if (p123Ready && targetRoom.seats[3].cards.length === 0) {
      onAutoFillSeat(4);
    }

    setDisplayExpanded(true);
    window.setTimeout(() => {
      displaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);

    onNotify(
      p123Ready
        ? 'Data P1–P3 lengkap & P4 sisa 13 kartu ditampilkan!'
        : `Data disinkronkan (${targetRoom.seats[0].cards.length}/13, ${targetRoom.seats[1].cards.length}/13, ${targetRoom.seats[2].cards.length}/13)`,
    );
  };

  // Manual 52-card editor helpers
  const activeManualSeat = room.seats[manualSeat - 1];
  const manualTakenByOther = useMemo(() => {
    const map = new Map<string, SeatNumber>();
    for (const s of room.seats) {
      if (s.seat !== manualSeat) {
        for (const c of s.cards) map.set(c, s.seat);
      }
    }
    return map;
  }, [manualSeat, room.seats]);

  const manualMySet = useMemo(() => new Set(activeManualSeat.cards), [activeManualSeat.cards]);

  if (viewTab === 'lobby') {
    // Secondary View: Room Code Settings & 3 Beta39 Phone Links
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onChangeViewTab('friendly')}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#22D68A] px-4 py-2 text-sm font-bold text-[#05140D] hover:bg-[#34E39A] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Kembali ke Friendly Display · Induk</span>
          </button>
        </div>

        <section
          aria-label="Pengaturan Kamar"
          className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 sm:p-5"
        >
          <form onSubmit={handleRoomSubmit} className="flex flex-wrap items-center gap-3">
            <label htmlFor="room-code-input" className="text-sm font-medium text-[#A3B3AC]">
              Kode Kamar:
            </label>
            <input
              id="room-code-input"
              type="text"
              maxLength={8}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              className="h-11 w-28 rounded-xl border border-[#283630] bg-[#0B110F] px-3 text-center font-mono text-base font-bold tracking-wider text-white tabular-nums focus:border-amber-500 focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-[#242F2B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2E3C37] cursor-pointer"
            >
              Pakai
            </button>
            <button
              type="button"
              onClick={onRandomRoomCode}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D2622] px-4 py-2 text-sm font-semibold text-[#D6E0DC] hover:bg-[#27332E] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4 text-[#A3B3AC]" />
              <span>Acak Kode</span>
            </button>
          </form>

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[#1C2722] pt-3.5">
            <div className="flex items-center gap-2">
              <label htmlFor="table-name-input" className="text-xs font-medium text-[#8B9B94]">
                Nama Meja:
              </label>
              <input
                id="table-name-input"
                type="text"
                maxLength={20}
                value={tableInput}
                onChange={(e) => setTableInput(e.target.value)}
                onBlur={() => {
                  if (tableInput.trim() !== room.tableName) onUpdateTableName(tableInput);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                className="h-9 w-28 rounded-lg border border-[#24302B] bg-[#0B110F] px-2.5 text-xs font-semibold text-white focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* 3 Beta39 Phone Links */}
        <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {room.seats.slice(0, 3).map((seat) => {
            const isCopied = copiedSeat === seat.seat;
            return (
              <article
                key={seat.seat}
                className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Smartphone className="h-4 w-4 text-amber-400" />
                    <h2 className="text-sm font-bold text-white">
                      {room.tableName} · {seat.name}
                    </h2>
                  </div>
                  <span className="font-mono text-xs font-bold text-amber-400 tabular-nums">
                    {seat.cards.length}/13
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenSeat(seat.seat)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#F5B014] px-3 py-2 text-xs font-bold text-[#090E0C] hover:bg-[#FBBF24] cursor-pointer"
                  >
                    <span>Buka</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShareSeat(seat.seat)}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[#1F2925] px-3 py-2 text-xs font-medium text-white hover:bg-[#293630] cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopySeat(seat.seat)}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[#1F2925] px-3 py-2 text-xs font-medium text-white hover:bg-[#293630] cursor-pointer"
                  >
                    {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <LinkIcon className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </article>
            );
          })}
        </section>

        {/* 2 Separate Android APKs (GitHub Build) & Server URL Info */}
        <section
          aria-label="APK Android Terpisah dari GitHub"
          className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                2 APK Android Terpisah (GitHub Releases / Actions)
              </h2>
              <p className="mt-0.5 text-xs text-[#96A69F]">
                Push ke GitHub untuk download otomatis 2 APK terpisah:{' '}
                <strong className="text-amber-300">Beta39-KoinMengambang-P1-P2-P3.apk</strong> (koin
                layar untuk P1–P3) dan{' '}
                <strong className="text-emerald-300">Induk-FriendlyDisplay.apk</strong> (1 HP Induk).
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.origin);
                  onNotify('URL Server disalin!');
                } catch {
                  onNotify('Gagal menyalin URL Server');
                }
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#22D68A] px-3.5 py-2 text-xs font-bold text-[#05140D] hover:bg-[#34E39A] whitespace-nowrap cursor-pointer"
            >
              <LinkIcon className="h-3.5 w-3.5" />
              <span>Salin URL Server</span>
            </button>
          </div>
          <div className="rounded-xl border border-[#1D2832] bg-[#0A0F14] px-3 py-2 font-mono text-[11px] text-[#C8D3DC] break-all">
            {typeof window !== 'undefined' ? window.location.origin : ''}
          </div>
        </section>
      </div>
    );
  }

  // Primary View: Exact Friendly Display · Induk UI matching reference screenshot
  return (
    <div className="mx-auto w-full max-w-2xl px-3.5 pb-10 pt-2.5 sm:px-5 space-y-3">
      {/* Hidden Gallery Pickers */}
      <input
        ref={tableGalleryRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleTableGalleryPicked(e)}
        className="hidden"
      />
      <input
        ref={seatGalleryRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleSeatGalleryPicked(e)}
        className="hidden"
      />

      {/* Top Header Bar (matches reference photo) */}
      <header className="flex items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onChangeViewTab('lobby')}
            aria-label="Pengaturan Kamar & Link 3 HP Beta39"
            title="Kode Kamar & Link 3 HP Beta39"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#D8E2EA] hover:bg-[#161F27] cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0">
            <h1 className="truncate text-base sm:text-lg font-extrabold tracking-tight text-white">
              Friendly Display · Induk
            </h1>
            <p className="truncate text-xs font-medium text-[#22D68A] tabular-nums">
              Sinkron Live · Masuk {p123Count}/39
              <span className="ml-1.5 text-[#7F8E9B]">· Kamar {room.roomCode}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onResetRound();
            cachedSeatImageRef.current = {};
            onNotify('Meja direset bersih');
          }}
          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#24313D] bg-[#151E26] px-3 py-1.5 text-xs font-semibold text-[#D6E0E8] transition-colors hover:bg-[#1E2A34] whitespace-nowrap cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Meja</span>
        </button>
      </header>

      {/* Platform Filter Tabs: PKV + IDN | PKV Games | IDNPoker */}
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            { id: 'auto', label: 'PKV + IDN' },
            { id: 'pkv', label: 'PKV Games' },
            { id: 'idn', label: 'IDNPoker' },
          ] as const
        ).map((tab) => {
          const active = platformFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPlatformFilter(tab.id)}
              className={`min-h-[42px] rounded-xl px-2 py-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#22D68A] text-[#05140D]'
                  : 'border border-[#202B35] bg-[#141B22] text-[#C8D3DC] hover:bg-[#1B242D]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Mode Kilat Toggle Bar */}
      <button
        type="button"
        onClick={() => setModeKilat((v) => !v)}
        className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
          modeKilat
            ? 'border-amber-500/45 bg-[#3D2E16]/85 text-white hover:bg-[#49371B]'
            : 'border-[#202B35] bg-[#141B22] text-[#8E9EAB] hover:bg-[#1B242D]'
        }`}
      >
        <Zap className={`h-4 w-4 ${modeKilat ? 'text-[#F5B014]' : 'text-[#738290]'}`} />
        <span>Mode Kilat</span>
      </button>

      {/* Primary Sequential Continuous Camera Button */}
      <button
        type="button"
        onClick={() => setScannerTarget({ kind: 'sequential', startSeat: 1 })}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F5B014] px-4 py-3 text-xs sm:text-sm font-extrabold text-[#090E0C] transition-colors hover:bg-[#FBBF24] active:scale-[0.99] cursor-pointer"
      >
        <Camera className="h-4 w-4 shrink-0" />
        <span className="truncate">Kamera Beruntun P1 → P2 → P3 (Tanpa Tutup)</span>
      </button>

      {/* 2-Column Full Table Action Row */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setScannerTarget({ kind: 'table' })}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#24313D] bg-[#1B242D] px-3 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#232F3B] whitespace-nowrap cursor-pointer"
        >
          <Camera className="h-4 w-4 shrink-0 text-[#C8D3DC]" />
          <span>1 Foto Sekaligus (39)</span>
        </button>

        <button
          type="button"
          onClick={() => tableGalleryRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#24313D] bg-[#1B242D] px-3 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#232F3B] whitespace-nowrap cursor-pointer"
        >
          <ImagePlus className="h-4 w-4 shrink-0 text-[#C8D3DC]" />
          <span>Foto Galeri (39)</span>
        </button>
      </div>

      {/* Busy Scan Banner */}
      {busyLabel && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold text-amber-200">
          <Loader2 className="h-4 w-4 animate-spin text-[#F5B014] shrink-0" />
          <span>{busyLabel}</span>
        </div>
      )}

      {/* 3-Column Beta39 Seat Cards (P1, P2, P3) */}
      <section aria-label="Beta39 P1 sampai P3" className="grid grid-cols-3 gap-2">
        {([1, 2, 3] as const).map((seatNum) => {
          const seat = room.seats[seatNum - 1];
          const isComplete = seat.cards.length === 13;
          return (
            <article
              key={seatNum}
              className="rounded-xl border border-[#202B35] bg-[#131A20] p-2.5 space-y-2"
            >
              <div className="flex items-start justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onOpenSeat(seatNum)}
                  className="text-left leading-tight hover:text-amber-300 cursor-pointer"
                >
                  <div className="text-xs sm:text-[13px] font-bold text-white">Beta39 ·</div>
                  <div className="text-xs sm:text-[13px] font-bold text-white">
                    {seat.name || `P${seatNum}`}
                  </div>
                </button>
                <span
                  className={`font-mono text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
                    isComplete ? 'text-[#22D68A]' : 'text-[#F5B014]'
                  }`}
                >
                  {seat.cards.length}/13
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-label={`Kamera Beta39 P${seatNum}`}
                  onClick={() => setScannerTarget({ kind: 'single', seat: seatNum })}
                  className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-[#F5B014] text-[#090E0C] transition-colors hover:bg-[#FBBF24] cursor-pointer"
                >
                  <Camera className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Upload Foto Beta39 P${seatNum}`}
                  onClick={() => {
                    seatGalleryTargetRef.current = seatNum;
                    seatGalleryRef.current?.click();
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[#26323D] bg-[#1D262F] text-[#D8E2EA] transition-colors hover:bg-[#27333E] cursor-pointer"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleRefreshSeat(seatNum)}
                className="inline-flex min-h-[34px] w-full items-center justify-center gap-1 rounded-lg border border-[#24303B] bg-[#182028] px-2 py-1 text-[11px] sm:text-xs font-semibold text-[#D6E0E8] transition-colors hover:bg-[#222D38] cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Refresh</span>
              </button>
            </article>
          );
        })}
      </section>

      {/* P1-P3 Summary + DISPLAY Action Card */}
      <section
        aria-label="Ringkasan dan Tombol Display"
        className="flex items-center justify-between gap-3 rounded-xl border border-[#202B35] bg-[#131A20] p-3.5"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-mono text-xs sm:text-sm font-bold text-white tabular-nums">
            P1: {room.seats[0].cards.length}/13 | P2: {room.seats[1].cards.length}/13 | P3:{' '}
            {room.seats[2].cards.length}/13
          </p>
          <p className="text-[11px] sm:text-xs leading-snug text-[#9AAAB8]">
            Tekan DISPLAY untuk menarik data terbaru P1–P3 dan menghitung sisa kartu.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleDisplayClick()}
          className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#22D68A] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-[#05140D] transition-colors hover:bg-[#34E39A] active:scale-[0.98] whitespace-nowrap cursor-pointer"
        >
          <Tv className="h-4 w-4" />
          <span>DISPLAY</span>
        </button>
      </section>

      {/* Collapsible Manual Correction Accordion */}
      <section
        aria-label="Koreksi Manual Papan 52 Kartu"
        className="overflow-hidden rounded-xl border border-[#1E2832] bg-[#11171D]"
      >
        <button
          type="button"
          onClick={() => setManualOpen((v) => !v)}
          className="flex min-h-[46px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs sm:text-sm font-semibold text-[#C6D2DC] hover:bg-[#172028] cursor-pointer"
        >
          <span>Koreksi Manual (Papan 52 Kartu)</span>
          <ChevronDown
            className={`h-4 w-4 text-[#8B9BA8] transition-transform ${
              manualOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {manualOpen && (
          <div className="border-t border-[#1E2832] p-3.5 space-y-3.5">
            {/* Seat Selector for Manual Tap */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-[#0A0F14] p-1 border border-[#1D2730]">
                {([1, 2, 3, 4] as SeatNumber[]).map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setManualSeat(num)}
                    className={`min-h-[34px] rounded-lg px-2.5 py-1 font-mono text-xs font-bold tabular-nums cursor-pointer ${
                      manualSeat === num
                        ? 'bg-[#F5B014] text-[#090E0C]'
                        : 'text-[#9AAAB8] hover:text-white'
                    }`}
                  >
                    P{num} ({room.seats[num - 1].cards.length})
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeManualSeat.cards.length >= 13}
                  onClick={() => onAutoFillSeat(manualSeat)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1D2730] px-2.5 py-1 text-xs font-semibold text-amber-300 disabled:opacity-40 cursor-pointer"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Isi Sisa</span>
                </button>
                <button
                  type="button"
                  disabled={activeManualSeat.cards.length === 0}
                  onClick={() => onClearSeat(manualSeat)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1D2730] px-2.5 py-1 text-xs font-semibold text-rose-300 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            </div>

            {/* 52-Card Tap Grid */}
            <div className="space-y-2.5">
              {SUITS.map((suit) => (
                <div key={suit.code}>
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#9AAAB8]">
                    <span className={suit.isRed ? 'text-rose-400' : 'text-slate-200'}>
                      {suit.symbol}
                    </span>
                    <span>{suit.name}</span>
                  </div>
                  <div className="grid grid-cols-7 gap-1 sm:grid-cols-13">
                    {RANKS_DESC.map((r) => {
                      const cid = `${r.label}${suit.code}`;
                      return (
                        <PickerCardButton
                          key={cid}
                          cardId={cid}
                          isMine={manualMySet.has(cid)}
                          takenBySeat={manualTakenByOther.get(cid) ?? null}
                          disabledMax={activeManualSeat.cards.length >= 13}
                          onToggle={(c) => onToggleCard(manualSeat, c)}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Remaining Cards Summary */}
            <div className="rounded-xl border border-[#1E2832] bg-[#0B1015] p-3">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-bold text-white">Sisa Kartu Dek</span>
                <span className="font-mono text-[#9AAAB8] tabular-nums">
                  Terpakai {totalUsedCards.size}/52 · Sisa {52 - totalUsedCards.size}
                </span>
              </div>
              <div className="space-y-1.5">
                {remainingBySuit.map((g) => (
                  <div key={g.code} className="flex items-center gap-2 text-xs">
                    <span className={`w-5 font-bold ${g.isRed ? 'text-rose-400' : 'text-white'}`}>
                      {g.symbol}
                    </span>
                    <div className="flex flex-wrap gap-1.5 font-mono">
                      {g.cards.length === 0 ? (
                        <span className="text-[#5F6F7D]">Habis</span>
                      ) : (
                        g.cards.map((c) => (
                          <span
                            key={c.id}
                            className={c.isRed ? 'text-rose-300' : 'text-slate-300'}
                          >
                            {c.rankLabel}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Friendly Display 4-Player Cards & Showdown Output (shown after DISPLAY or when cards are populated) */}
      {(displayExpanded || totalUsedCards.size > 0) && (
        <section
          ref={displaySectionRef}
          aria-label="Hasil Friendly Display 4 Kursi"
          className="space-y-3 pt-1"
        >
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-white">
              Susunan 4 Kursi (P1–P3 Beta + P4 Induk)
            </h2>
            {readySeats.length >= 2 && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#22D68A]">
                <Trophy className="h-3.5 w-3.5" />
                <span>{readySeats.length}/4 siap adu</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {room.seats.map((seat) => {
              const showdownEntry = showdownMatrix.find((m) => m.seat.seat === seat.seat);
              const val = seat.arrangement ? validateArrangement(seat.arrangement) : null;
              return (
                <article
                  key={seat.seat}
                  className="rounded-xl border border-[#202B35] bg-[#131A20] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#1D2730] pb-2">
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {seat.name} {seat.seat === 4 ? '· Otomatis Induk' : `· HP ${seat.seat}`}
                      </h3>
                      <span className="font-mono text-[11px] text-[#9AAAB8] tabular-nums">
                        {seat.cards.length}/13 kartu
                        {val ? ` · ${val.isValid ? 'Sah' : 'Salah Susun'}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {showdownEntry && (
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            showdownEntry.netPoints > 0
                              ? 'text-[#22D68A]'
                              : showdownEntry.netPoints < 0
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }`}
                        >
                          {showdownEntry.netPoints > 0
                            ? `+${showdownEntry.netPoints}`
                            : showdownEntry.netPoints}{' '}
                          poin
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenSeat(seat.seat)}
                        className="rounded-lg bg-[#1D2730] px-2.5 py-1 text-[11px] font-semibold text-[#F5B014] hover:bg-[#26333F] cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>

                  {seat.arrangement && val ? (
                    <div className="space-y-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[10px]">
                          <span className="text-[#8B9BA8] font-semibold">Atas (3)</span>
                          <span className="text-[#F5B014] font-semibold">{val.frontEval.label}</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {seat.arrangement.front.map((cid) => (
                            <PokerCardFace key={cid} cardId={cid} compact />
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[10px]">
                          <span className="text-[#8B9BA8] font-semibold">Tengah (5)</span>
                          <span className="text-[#F5B014] font-semibold">{val.middleEval.label}</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {seat.arrangement.middle.map((cid) => (
                            <PokerCardFace key={cid} cardId={cid} compact />
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[10px]">
                          <span className="text-[#8B9BA8] font-semibold">Bawah (5)</span>
                          <span className="text-[#F5B014] font-semibold">{val.backEval.label}</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {seat.arrangement.back.map((cid) => (
                            <PokerCardFace key={cid} cardId={cid} compact />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : seat.cards.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {seat.cards.map((cid) => (
                        <PokerCardFace key={cid} cardId={cid} compact />
                      ))}
                    </div>
                  ) : (
                    <p className="py-3 text-center text-xs text-[#6E7E8C]">
                      {seat.seat === 4
                        ? 'Otomatis terhitung saat P1–P3 penuh (39 kartu).'
                        : `Belum ada kartu untuk P${seat.seat}.`}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Fullscreen Camera Overlay for Kamera Beruntun / 1 Foto Sekaligus / Per-Seat Camera */}
      {scannerTarget && (
        <IndukScannerOverlay
          target={scannerTarget}
          room={room}
          platformHint={platformFilter}
          modeKilat={modeKilat}
          onClose={() => setScannerTarget(null)}
          onApplySingleSeat={onApplyScan}
          onApplyTableSeats={onApplyTableScan}
          onCacheSeatImage={(seat, url) => {
            cachedSeatImageRef.current[seat] = url;
          }}
        />
      )}
    </div>
  );
}
