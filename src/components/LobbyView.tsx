import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Crown,
  ImagePlus,
  Link as LinkIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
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
  calculateIdnTableScores,
  evaluateArrangementAgainstOpponents,
  findRajaKelilingSeat,
  parseCard,
  solveAntiBustAgainstOpponents,
  solveBestCapsa,
  validateArrangement,
} from '../lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../types/room.ts';
import { PickerCardButton, PokerCardFace } from './PlayingCardTile.tsx';
import {
  IndukScannerOverlay,
  type IndukScannerTarget,
} from './IndukScannerOverlay.tsx';
import { RoundTimerBadge } from './RoundTimerBadge.tsx';

interface LobbyViewProps {
  room: RoomState;
  viewTab: 'friendly' | 'lobby';
  onChangeViewTab: (tab: 'friendly' | 'lobby') => void;
  onApplyRoomCode: (code: string) => void;
  onRandomRoomCode: () => void;
  onUpdateTableName: (name: string) => void;
  onSetShareOpponent: (enabled: boolean) => void;
  onSetRoundTimer: (action: 'start' | 'stop') => void;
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
  onSaveArrangement: (
    seat: SeatNumber,
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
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
  onSetShareOpponent,
  onSetRoundTimer,
  onOpenSeat,
  onToggleCard,
  onClearSeat,
  onApplyScan,
  onAutoFillSeat,
  onApplyTableScan,
  onRefreshRoom,
  onSaveArrangement,
  onResetRound,
  onNotify,
}: LobbyViewProps) {
  const [codeInput, setCodeInput] = useState(room.roomCode);
  const [tableInput, setTableInput] = useState(room.tableName);
  const [copiedSeat, setCopiedSeat] = useState<SeatNumber | null>(null);

  // Compact Induk controls (locked to IDN only)
  const [scannerTarget, setScannerTarget] = useState<IndukScannerTarget | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualSeat, setManualSeat] = useState<SeatNumber>(1);
  const [displayExpanded, setDisplayExpanded] = useState(false);
  const [strategyTab, setStrategyTab] = useState<'lawan' | 'seri' | 'anti_bust'>('lawan');
  const [rajaToggle, setRajaToggle] = useState<'normal' | 'raja'>('normal');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  // Per-seat gallery file input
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

  const idnScores = useMemo(() => {
    return calculateIdnTableScores(room.seats);
  }, [room.seats]);

  // Live bust-risk check for P1-P3 against all valid rearrangements (pivots) of P4
  const p4Seat = room.seats[3];
  const p4Has13 = p4Seat.cards.length === 13;
  const bustRiskBySeat = useMemo(() => {
    const result: Partial<Record<1 | 2 | 3, { bustCount: number; total: number; worstScore: number; canSwitchAndBust: boolean }>> = {};
    if (!p4Has13) return result;
    const p4Input = [
      {
        seat: 4,
        name: `${p4Seat.name} (Musuh)`,
        cards: p4Seat.cards,
        apparentArrangement: p4Seat.arrangement,
      },
    ];
    for (const num of [1, 2, 3] as const) {
      const s = room.seats[num - 1];
      if (s.cards.length === 13 && s.arrangement) {
        const ev = evaluateArrangementAgainstOpponents(s.arrangement, p4Input);
        if (ev) {
          result[num] = {
            bustCount: ev.bustCount,
            total: ev.totalVariations,
            worstScore: ev.worstScore,
            canSwitchAndBust: Boolean(ev.primaryThreat?.canSwitchAndBust),
          };
        }
      }
    }
    return result;
  }, [p4Has13, p4Seat.name, p4Seat.cards, p4Seat.arrangement, room.seats]);

  // Detect if any Beta seat (P1-P3) can become Raja Keliling (prioritizes guaranteed pivot-proof sweep)
  const rajaKeliling = useMemo(() => {
    const readyCount = room.seats.filter((s) => s.cards.length === 13).length;
    if (readyCount < 4) return null;
    return findRajaKelilingSeat(room.seats);
  }, [room.seats]);

  const handleApplyStrategyAll = (mode: 'anti_bust' | 'draw_safe') => {
    if (!p4Has13) {
      onNotify('P4 belum lengkap 13 kartu');
      return;
    }
    const p4Input = [
      {
        seat: 4,
        name: `${p4Seat.name} (Musuh)`,
        cards: p4Seat.cards,
        apparentArrangement: p4Seat.arrangement,
      },
    ];
    let updated = 0;
    let rajaName: string | null = null;
    for (const num of [1, 2, 3] as const) {
      const s = room.seats[num - 1];
      if (s.cards.length === 13) {
        const analysis = solveAntiBustAgainstOpponents(s.cards, p4Input);
        if (analysis) {
          if (
            mode === 'anti_bust' &&
            rajaKeliling &&
            rajaKeliling.seat === num &&
            rajaKeliling.guaranteed
          ) {
            onSaveArrangement(num, rajaKeliling.arrangement, true);
            rajaName = rajaKeliling.name;
          } else {
            const picked =
              mode === 'draw_safe' ? analysis.drawSafe.arrangement : analysis.antiBust.arrangement;
            onSaveArrangement(num, picked, true);
          }
          updated++;
        }
      }
    }
    onNotify(
      rajaName
        ? `${rajaName} jadi Raja Keliling Pasti & lainnya Anti-Tembus!`
        : updated > 0
          ? mode === 'draw_safe'
            ? `Susun Seri diterapkan ke ${updated} kursi!`
            : `Anti-Tembus diterapkan ke ${updated} kursi!`
          : 'Belum ada P1–P3 dengan 13 kartu',
    );
  };

  const handlePromoteRaja = () => {
    if (!rajaKeliling) return;
    onSaveArrangement(rajaKeliling.seat as SeatNumber, rajaKeliling.arrangement, true);
    onNotify(
      rajaKeliling.guaranteed
        ? `${rajaKeliling.name} dijadikan Raja Keliling Pasti!`
        : `${rajaKeliling.name} dijadikan Raja Keliling (cek perubahan musuh)!`,
    );
  };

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
            platformHint: 'idn',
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

        {/* Server Link for Beta39 APK */}
        <section
          aria-label="Link Server"
          className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-white">Server Sinkronisasi</h2>
            <p className="mt-0.5 font-mono text-[11px] text-[#96A69F] truncate">
              {typeof window !== 'undefined' ? window.location.origin : ''}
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
            <span>Salin URL</span>
          </button>
        </section>
      </div>
    );
  }

  // Primary View: Clean, ultra-minimal Induk layout matching user's reference (WA0008)
  const p1Count = room.seats[0].cards.length;
  const p2Count = room.seats[1].cards.length;
  const p3Count = room.seats[2].cards.length;
  const seatStatusLabel = (n: number) =>
    n === 0 ? 'Kosong' : n >= 13 ? 'Lengkap' : 'Proses';

  const handleRajaSwitch = (next: 'normal' | 'raja') => {
    setRajaToggle(next);
    if (next === 'raja') {
      if (rajaKeliling) {
        handlePromoteRaja();
      } else {
        onNotify('Belum ada peluang Raja Keliling di ronde ini');
      }
    } else if (p4Has13) {
      handleApplyStrategyAll('anti_bust');
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl px-3.5 pb-10 pt-3 sm:px-5 space-y-3 bg-[#090F0D] min-h-screen">
      {/* Hidden Per-Seat Gallery Picker */}
      <input
        ref={seatGalleryRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleSeatGalleryPicked(e)}
        className="hidden"
      />

      {/* Clean Top Header Bar */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onChangeViewTab('lobby')}
            aria-label="Pengaturan Kamar"
            title="Kode Kamar & Link HP"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#D8E2EA] hover:bg-[#141E1B] cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-base font-extrabold tracking-tight text-white">
              Induk · {room.roomCode}
            </h1>
            <p className="truncate text-[11px] font-semibold text-[#1CD98E] tabular-nums">
              Live · {p123Count}/39
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              toolsOpen
                ? 'border-[#1CD98E]/50 bg-[#12261E] text-[#1CD98E]'
                : 'border-[#202C28] bg-[#131C19] text-[#E2EBE7] hover:bg-[#1A2622]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Alat</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onResetRound();
              cachedSeatImageRef.current = {};
              setStrategyTab('lawan');
              setRajaToggle('normal');
              onNotify('Meja direset bersih');
            }}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[#202C28] bg-[#131C19] px-3 py-1.5 text-xs font-semibold text-[#E2EBE7] transition-colors hover:bg-[#1A2622] whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </header>

      {/* Busy Scan Banner */}
      {busyLabel && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F5B014] shrink-0" />
          <span>{busyLabel}</span>
        </div>
      )}

      {/* Row 1: 4-Column Status Strip (Total, P1, P2, P3) */}
      <section aria-label="Status Kartu Masuk" className="grid grid-cols-4 gap-2">
        <div className="rounded-2xl border border-[#1E2A26] bg-[#121C19] px-2 py-2.5 text-center">
          <div className="text-[11px] font-semibold text-[#8CA098]">Total</div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-extrabold leading-tight text-white tabular-nums">
            {p123Count}
            <span className="text-xs font-bold text-[#7A8F87]">/39</span>
          </div>
          <div className={`mt-0.5 text-[10px] font-medium ${p123Count === 39 ? 'text-[#1CD98E]' : 'text-[#849991]'}`}>
            {p123Count === 39 ? 'Siap' : 'Tunggu'}
          </div>
        </div>

        {([
          { seat: 1 as const, count: p1Count },
          { seat: 2 as const, count: p2Count },
          { seat: 3 as const, count: p3Count },
        ]).map(({ seat: seatNum, count }) => (
          <button
            key={seatNum}
            type="button"
            onClick={() => onOpenSeat(seatNum)}
            className={`rounded-2xl border px-2 py-2.5 text-center transition-colors cursor-pointer ${
              count === 13
                ? 'border-[#1CD98E]/40 bg-[#11211B] hover:bg-[#162B23]'
                : 'border-[#1E2A26] bg-[#121C19] hover:bg-[#172420]'
            }`}
          >
            <div className="text-[11px] font-semibold text-[#8CA098]">P{seatNum}</div>
            <div className="mt-0.5 font-mono text-lg sm:text-xl font-extrabold leading-tight text-white tabular-nums">
              {count}
              <span className="text-xs font-bold text-[#7A8F87]">/13</span>
            </div>
            <div className={`mt-0.5 text-[10px] font-medium ${count === 13 ? 'text-[#1CD98E]' : 'text-[#849991]'}`}>
              {seatStatusLabel(count)}
            </div>
          </button>
        ))}
      </section>

      {/* Row 2: Wide DISPLAY CTA + Tarik Ulang */}
      <div className="grid grid-cols-12 gap-2">
        <button
          type="button"
          onClick={() => void handleDisplayClick()}
          className="col-span-8 inline-flex min-h-[50px] items-center justify-center gap-2 rounded-2xl bg-[#00C880] px-4 py-2.5 text-sm font-extrabold tracking-wide text-[#04160E] transition-colors hover:bg-[#17D992] active:scale-[0.98] cursor-pointer"
        >
          <Tv className="h-4.5 w-4.5" />
          <span>DISPLAY</span>
        </button>

        <button
          type="button"
          onClick={() => void handleDisplayClick()}
          className="col-span-4 inline-flex min-h-[50px] items-center justify-center gap-1.5 rounded-2xl border border-[#202C28] bg-[#131C19] px-3 py-2.5 text-xs sm:text-sm font-bold text-[#E6EFEC] transition-colors hover:bg-[#1A2622] active:scale-[0.98] whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className="h-4 w-4 shrink-0" />
          <span>Tarik Ulang</span>
        </button>
      </div>

      {/* Row 3: LAWAN | SERI 0-0-0 | ANTI-BUST + Reset Ronde */}
      <div className="flex items-center gap-2">
        <div className="flex flex-1 items-center rounded-2xl border border-[#1E2A26] bg-[#111A17] p-1 min-w-0">
          <button
            type="button"
            onClick={() => {
              setStrategyTab('lawan');
              setDisplayExpanded(true);
            }}
            className={`min-h-[38px] flex-1 rounded-xl px-2 py-1 text-[11px] font-extrabold tracking-tight transition-colors whitespace-nowrap cursor-pointer ${
              strategyTab === 'lawan'
                ? 'bg-[#FF124F] text-white shadow'
                : 'text-[#C4D3CD] hover:text-white'
            }`}
          >
            LAWAN
          </button>
          <button
            type="button"
            onClick={() => {
              setStrategyTab('seri');
              if (p4Has13) handleApplyStrategyAll('draw_safe');
              else onNotify('Tunggu P4 lengkap (39/39 masuk)');
            }}
            className={`min-h-[38px] flex-1 rounded-xl px-1.5 py-1 text-[10px] sm:text-[11px] font-extrabold tracking-tight transition-colors whitespace-nowrap cursor-pointer ${
              strategyTab === 'seri'
                ? 'bg-sky-500 text-white shadow'
                : 'text-[#C4D3CD] hover:text-white'
            }`}
          >
            SERI 0-0-0
          </button>
          <button
            type="button"
            onClick={() => {
              setStrategyTab('anti_bust');
              if (p4Has13) handleApplyStrategyAll('anti_bust');
              else onNotify('Tunggu P4 lengkap (39/39 masuk)');
            }}
            className={`min-h-[38px] flex-1 rounded-xl px-1.5 py-1 text-[10px] sm:text-[11px] font-extrabold tracking-tight transition-colors whitespace-nowrap cursor-pointer ${
              strategyTab === 'anti_bust'
                ? 'bg-[#00C880] text-[#04160E] shadow'
                : 'text-[#C4D3CD] hover:text-white'
            }`}
          >
            ANTI-BUST
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onResetRound();
            cachedSeatImageRef.current = {};
            setStrategyTab('lawan');
            setRajaToggle('normal');
            onNotify('Ronde baru direset');
          }}
          className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-[#202C28] bg-[#131C19] px-3 py-2 text-xs font-bold text-[#DCE6E2] hover:bg-[#1A2622] whitespace-nowrap cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Ronde</span>
        </button>
      </div>

      {/* Row 4: Auto-Kirim (P4 -> P1-P3 sync ON/OFF) + Normal / Raja Keliling Switch */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={room.shareOpponent}
          onClick={() => {
            const next = !room.shareOpponent;
            onSetShareOpponent(next);
            onNotify(
              next
                ? 'Auto-Kirim P4 → P1–P3 AKTIF'
                : 'Auto-Kirim P4 → P1–P3 MATI (P4 hanya di Induk)',
            );
          }}
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
            room.shareOpponent
              ? 'border-[#1CD98E]/45 bg-[#10241C] text-[#D8F5E8]'
              : 'border-[#202C28] bg-[#131C19] text-[#A2B4AD] hover:bg-[#182420]'
          }`}
        >
          <Zap className={`h-3.5 w-3.5 ${room.shareOpponent ? 'text-[#1CD98E]' : 'text-[#7B8E87]'}`} />
          <span>Auto-Kirim</span>
          <span
            className={`rounded-lg px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${
              room.shareOpponent
                ? 'bg-[#00C880] text-[#04160E]'
                : 'bg-[#25322D] text-[#98ACA4]'
            }`}
          >
            {room.shareOpponent ? 'ON' : 'OFF'}
          </span>
        </button>

        <div className="flex flex-1 items-center rounded-2xl border border-[#1E2A26] bg-[#111A17] p-1 min-w-0">
          <button
            type="button"
            onClick={() => handleRajaSwitch('normal')}
            className={`min-h-[34px] flex-1 rounded-xl px-2 py-1 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
              rajaToggle === 'normal'
                ? 'bg-[#00C880] text-[#04160E]'
                : 'text-[#C4D3CD] hover:text-white'
            }`}
          >
            Normal
          </button>
          <button
            type="button"
            onClick={() => handleRajaSwitch('raja')}
            className={`min-h-[34px] flex-1 rounded-xl px-2 py-1 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
              rajaToggle === 'raja'
                ? 'bg-amber-400 text-[#090E0C]'
                : 'text-[#C4D3CD] hover:text-white'
            }`}
          >
            Raja Keliling
          </button>
        </div>
      </div>

      {/* Main Waiting Card (when empty & not expanded) — exact match to reference */}
      {!displayExpanded && totalUsedCards.size === 0 && (
        <section
          aria-label="Menunggu Kartu Pemain"
          className="rounded-2xl border border-[#1E2A26] bg-[#111A17] px-5 py-9 text-center space-y-2"
        >
          <h2 className="text-base font-extrabold text-white tabular-nums">
            Menunggu kartu P1, P2, P3 ({p123Count}/39)
          </h2>
          <p className="mx-auto max-w-xs text-xs leading-relaxed text-[#94A8A0]">
            Kartu lawan dan susunan terbaik akan tampil otomatis begitu 39/39 masuk.
          </p>
        </section>
      )}

      {/* Friendly Display 4-Player IDN Cards & Showdown Output */}
      {(displayExpanded || totalUsedCards.size > 0) && (
        <section
          ref={displaySectionRef}
          aria-label="Hasil Friendly Display 4 Kursi"
          className="space-y-3 pt-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="text-sm font-bold text-white">Susunan 4 Kursi · IDN</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {readySeats.length >= 2 && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1CD98E]">
                  <Trophy className="h-3.5 w-3.5" />
                  <span>{readySeats.length}/4</span>
                </span>
              )}
            </div>
          </div>
          {/* (Quick Anti-Bust & Seri actions live in Row 3 pill bar above) */}

          {/* Raja Keliling Auto-Detection Banner */}
          {rajaKeliling && (
            <button
              type="button"
              onClick={handlePromoteRaja}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-amber-400/55 bg-amber-500/15 px-3.5 py-2.5 text-left transition-colors hover:bg-amber-500/20 cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Crown className="h-4 w-4 text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-amber-200">
                    {rajaKeliling.name} — {rajaKeliling.guaranteed ? 'Raja Keliling Pasti!' : 'Peluang Raja Keliling'}
                  </div>
                  <div className="text-[10px] text-amber-100/85 tabular-nums">
                    Sapu {rajaKeliling.scoopWinCount}/{rajaKeliling.totalVariations} variasi lawan · Rawan tembus {rajaKeliling.bustCount}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold text-[#090E0C]">
                Jadikan Raja
              </span>
            </button>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {room.seats.map((seat) => {
              const idnScore = idnScores[seat.seat];
              const val = seat.arrangement ? validateArrangement(seat.arrangement) : null;
              const isRaja = Boolean(idnScore?.isRajaKeliling || rajaKeliling?.seat === seat.seat);
              const risk =
                seat.seat !== 4
                  ? bustRiskBySeat[seat.seat as 1 | 2 | 3]
                  : undefined;
              const fmtSigned = (n: number) => (n > 0 ? `+${n}` : `${n}`);
              const rowBadgeClass = (n: number) =>
                n > 0
                  ? 'bg-[#219653] text-white'
                  : n < 0
                    ? 'bg-[#EB3B3B] text-white'
                    : 'bg-[#334155] text-slate-200';
              const circleClass = (n: number) =>
                n > 0 ? 'bg-[#16A34A] text-white' : 'bg-[#DC2626] text-white';

              return (
                <article
                  key={seat.seat}
                  className={`rounded-xl border p-2.5 sm:p-3 space-y-2 ${
                    isRaja
                      ? 'border-amber-400/70 bg-[#17160F]'
                      : 'border-[#202B35] bg-[#131A20]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                        {isRaja && <Crown className="h-3.5 w-3.5 text-amber-300 shrink-0" />}
                        <span className="truncate">
                          {seat.name} {seat.seat === 4 ? '· Induk' : `· HP ${seat.seat}`}
                        </span>
                        {isRaja && (
                          <span className="shrink-0 rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-extrabold text-[#090E0C]">
                            RAJA
                          </span>
                        )}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] text-[#9AAAB8] tabular-nums">
                          {seat.cards.length}/13
                          {val ? ` · ${val.isValid ? 'Sah' : 'Salah Susun'}` : ''}
                        </span>
                        {risk && (
                          <span
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                              risk.bustCount === 0
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {risk.bustCount === 0 ? (
                              <ShieldCheck className="h-2.5 w-2.5" />
                            ) : (
                              <ShieldAlert className="h-2.5 w-2.5" />
                            )}
                            <span>
                              {risk.bustCount === 0
                                ? 'Kebal Tembus'
                                : `Rawan ${risk.bustCount}/${risk.total}`}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenSeat(seat.seat)}
                      className="rounded-lg bg-[#1D2730] px-2.5 py-1 text-[11px] font-semibold text-[#F5B014] hover:bg-[#26333F] shrink-0 cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>

                  {seat.arrangement && val ? (
                    <div className="space-y-1.5">
                      {/* IDN Board Container with green / blue / pink bottom ribbons + right score squares */}
                      <div className="rounded-xl border border-sky-300/35 bg-gradient-to-b from-[#0E1821] to-[#081016] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] space-y-1">
                        {/* Atas (3) — SIAP on left 2? No: IDN puts Atas 3 aligned right or left with green ribbon */}
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1 rounded-md overflow-hidden">
                            <div className="grid grid-cols-5 gap-1">
                              <div className="col-span-2 flex items-center justify-center">
                                {val.isValid && (
                                  <span className="font-extrabold tracking-wide text-[11px] sm:text-xs text-[#22D68A]">
                                    SIAP
                                  </span>
                                )}
                              </div>
                              {seat.arrangement.front.map((cid) => (
                                <PokerCardFace key={cid} cardId={cid} fill />
                              ))}
                            </div>
                            <div className="absolute bottom-0 right-0 w-[60%] bg-emerald-500/80 px-1.5 py-[1px] text-center text-[9px] font-extrabold text-white truncate drop-shadow">
                              {val.frontEval.label}
                            </div>
                          </div>
                          {idnScore && (
                            <span
                              className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded font-mono text-[11px] font-extrabold tabular-nums ${rowBadgeClass(idnScore.frontPts)}`}
                            >
                              {fmtSigned(idnScore.frontPts)}
                            </span>
                          )}
                        </div>

                        {/* Tengah (5) — Sky Blue ribbon */}
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1 rounded-md overflow-hidden">
                            <div className="grid grid-cols-5 gap-1">
                              {seat.arrangement.middle.map((cid) => (
                                <PokerCardFace key={cid} cardId={cid} fill />
                              ))}
                            </div>
                            <div className="absolute bottom-0 inset-x-0 bg-sky-500/80 px-1.5 py-[1px] text-center text-[9px] font-extrabold text-white truncate drop-shadow">
                              {val.middleEval.label}
                            </div>
                          </div>
                          {idnScore && (
                            <span
                              className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded font-mono text-[11px] font-extrabold tabular-nums ${rowBadgeClass(idnScore.middlePts)}`}
                            >
                              {fmtSigned(idnScore.middlePts)}
                            </span>
                          )}
                        </div>

                        {/* Bawah (5) — Pink/Magenta ribbon */}
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1 rounded-md overflow-hidden">
                            <div className="grid grid-cols-5 gap-1">
                              {seat.arrangement.back.map((cid) => (
                                <PokerCardFace key={cid} cardId={cid} fill />
                              ))}
                            </div>
                            <div className="absolute bottom-0 inset-x-0 bg-fuchsia-500/80 px-1.5 py-[1px] text-center text-[9px] font-extrabold text-white truncate drop-shadow">
                              {val.backEval.label}
                            </div>
                          </div>
                          {idnScore && (
                            <span
                              className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded font-mono text-[11px] font-extrabold tabular-nums ${rowBadgeClass(idnScore.backPts)}`}
                            >
                              {fmtSigned(idnScore.backPts)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* IDN Total + Scoop/Raja Bonus Circles (+9/+27 or -3/-9) */}
                      {idnScore && (
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0B1218] border border-[#1E2B36] px-2.5 py-1.5">
                          <span className="font-mono text-xs font-extrabold tabular-nums text-[#FACC15]">
                            Total: {fmtSigned(idnScore.totalPts)}
                          </span>
                          <div className="flex items-center gap-1">
                            {idnScore.scoopBonus !== 0 && (
                              <span
                                title={idnScore.scoopBonus > 0 ? 'Bonus Tembus (+3/lawan)' : 'Kena Tembus (-3/lawan)'}
                                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-mono text-[10px] font-extrabold tabular-nums shadow ${circleClass(idnScore.scoopBonus)}`}
                              >
                                {fmtSigned(idnScore.scoopBonus)}
                              </span>
                            )}
                            {idnScore.rajaBonus !== 0 && (
                              <span
                                title={idnScore.rajaBonus > 0 ? 'Bonus Raja Keliling (+27)' : 'Kena Raja Keliling (-9)'}
                                className={`inline-flex h-6 min-w-7 items-center justify-center rounded-full px-1 font-mono text-[10px] font-extrabold tabular-nums shadow ${circleClass(idnScore.rajaBonus)}`}
                              >
                                {fmtSigned(idnScore.rajaBonus)}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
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

      {/* Bottom Collapsible Accordion: Alat Foto, Timer Seri & Setelan */}
      <section
        aria-label="Alat Foto, Timer Seri & Setelan"
        className="overflow-hidden rounded-2xl border border-[#1E2A26] bg-[#111A17]"
      >
        <button
          type="button"
          onClick={() => setToolsOpen((v) => !v)}
          className="flex min-h-[50px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs sm:text-sm font-bold text-[#DCE6E2] hover:bg-[#16221E] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#8CA098]" />
            <span>Alat Foto, Timer Seri &amp; Setelan</span>
          </span>
          <ChevronDown
            className={`h-4 w-4 text-[#8CA098] transition-transform ${
              toolsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {toolsOpen && (
          <div className="border-t border-[#1E2A26] p-3.5 space-y-3.5">
            {/* Timer 45s & IDN Badge */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#1E2A26] bg-[#0C1311] px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#00C880] px-2.5 py-1 text-[10px] font-extrabold text-[#04160E]">
                  IDN
                </span>
                <span className="text-xs font-semibold text-[#C8D6D0] truncate">
                  Timer Ronde (45 detik)
                </span>
              </div>
              <RoundTimerBadge
                endsAt={room.roundTimerEndsAt}
                interactive
                compact
                onStart={() => {
                  onSetRoundTimer('start');
                  onNotify('Timer 45 detik dimulai');
                }}
                onStop={() => {
                  onSetRoundTimer('stop');
                  onNotify('Timer dihentikan');
                }}
              />
            </div>

            {/* Per-Seat Photo / Gallery / Refresh Controls */}
            <div className="grid grid-cols-3 gap-2">
              {([1, 2, 3] as const).map((seatNum) => {
                const seat = room.seats[seatNum - 1];
                const isComplete = seat.cards.length === 13;
                return (
                  <div
                    key={seatNum}
                    className="rounded-xl border border-[#1E2A26] bg-[#0C1311] p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-white truncate">
                        {seat.name || `P${seatNum}`}
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          isComplete ? 'text-[#1CD98E]' : 'text-amber-400'
                        }`}
                      >
                        {seat.cards.length}/13
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        aria-label={`Kamera P${seatNum}`}
                        onClick={() => setScannerTarget({ kind: 'single', seat: seatNum })}
                        className="inline-flex min-h-[34px] items-center justify-center rounded-lg bg-[#F5B014] text-[#090E0C] hover:bg-[#FBBF24] cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Galeri P${seatNum}`}
                        onClick={() => {
                          seatGalleryTargetRef.current = seatNum;
                          seatGalleryRef.current?.click();
                        }}
                        className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-[#26342F] bg-[#16221E] text-[#DCE6E2] hover:bg-[#1F2F2A] cursor-pointer"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRefreshSeat(seatNum)}
                      className="inline-flex min-h-[30px] w-full items-center justify-center gap-1 rounded-lg border border-[#21302B] bg-[#121B18] px-2 py-1 text-[10px] font-semibold text-[#CBD8D2] hover:bg-[#1A2723] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Refresh</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Nested Manual 52-Card Correction */}
            <div className="overflow-hidden rounded-xl border border-[#1E2A26] bg-[#0C1311]">
              <button
                type="button"
                onClick={() => setManualOpen((v) => !v)}
                className="flex min-h-[42px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-bold text-[#C8D6D0] hover:bg-[#141F1B] cursor-pointer"
              >
                <span>Koreksi Manual (Papan 52 Kartu)</span>
                <ChevronDown
                  className={`h-4 w-4 text-[#8CA098] transition-transform ${
                    manualOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {manualOpen && (
                <div className="border-t border-[#1E2A26] p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 rounded-xl bg-[#090F0D] p-1 border border-[#1E2A26]">
                      {([1, 2, 3, 4] as SeatNumber[]).map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setManualSeat(num)}
                          className={`min-h-[32px] rounded-lg px-2 py-1 font-mono text-[11px] font-bold tabular-nums cursor-pointer ${
                            manualSeat === num
                              ? 'bg-[#F5B014] text-[#090E0C]'
                              : 'text-[#9AAAB8] hover:text-white'
                          }`}
                        >
                          P{num} ({room.seats[num - 1].cards.length})
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={activeManualSeat.cards.length >= 13}
                        onClick={() => onAutoFillSeat(manualSeat)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#182420] px-2.5 py-1 text-[11px] font-semibold text-amber-300 disabled:opacity-40 cursor-pointer"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Isi Sisa</span>
                      </button>
                      <button
                        type="button"
                        disabled={activeManualSeat.cards.length === 0}
                        onClick={() => onClearSeat(manualSeat)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#182420] px-2.5 py-1 text-[11px] font-semibold text-rose-300 disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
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

                  <div className="rounded-xl border border-[#1E2A26] bg-[#090F0D] p-2.5">
                    <div className="flex items-center justify-between text-[11px] mb-1.5">
                      <span className="font-bold text-white">Sisa Kartu Dek</span>
                      <span className="font-mono text-[#9AAAB8] tabular-nums">
                        {totalUsedCards.size}/52 · Sisa {52 - totalUsedCards.size}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {remainingBySuit.map((g) => (
                        <div key={g.code} className="flex items-center gap-2 text-[11px]">
                          <span className={`w-4 font-bold ${g.isRed ? 'text-rose-400' : 'text-white'}`}>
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
            </div>
          </div>
        )}
      </section>

      {/* Fullscreen Camera Overlay for Per-Seat Scan (IDN) */}
      {scannerTarget && (
        <IndukScannerOverlay
          target={scannerTarget}
          room={room}
          platformHint="idn"
          modeKilat={true}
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
