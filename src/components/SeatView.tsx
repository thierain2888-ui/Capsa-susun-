import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  RANKS_DESC,
  SUITS,
  detectSpecialHand,
  solveAntiBustAgainstOpponents,
  solveBestCapsa,
  sortCardsDesc,
  validateArrangement,
} from '../lib/capsa.ts';
import type { CapsaArrangement, RoomState, SeatNumber } from '../types/room.ts';
import { PickerCardButton, PokerCardFace } from './PlayingCardTile.tsx';
import { CardScannerPanel } from './CardScannerPanel.tsx';
import { AntiBustPanel } from './AntiBustPanel.tsx';
import { RoundTimerBadge } from './RoundTimerBadge.tsx';

interface SeatViewProps {
  room: RoomState;
  seatNumber: SeatNumber;
  onBackToLobby: () => void;
  onSwitchSeat: (seat: SeatNumber) => void;
  onUpdateSeatName: (seat: SeatNumber, name: string) => void;
  onToggleCard: (seat: SeatNumber, card: string) => void;
  onApplyScan: (
    seat: SeatNumber,
    cards: string[],
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
  onAutoFillSeat: (seat: SeatNumber) => void;
  onClearSeat: (seat: SeatNumber) => void;
  onSaveArrangement: (
    seat: SeatNumber,
    arrangement: CapsaArrangement | null,
    isReady: boolean,
  ) => void;
}

type RowKey = 'front' | 'middle' | 'back';

export function SeatView({
  room,
  seatNumber,
  onBackToLobby,
  onSwitchSeat,
  onUpdateSeatName,
  onToggleCard,
  onApplyScan,
  onAutoFillSeat,
  onClearSeat,
  onSaveArrangement,
}: SeatViewProps) {
  const seat = room.seats[seatNumber - 1];
  const [nameInput, setNameInput] = useState(seat.name);
  const [selectedSwap, setSelectedSwap] = useState<{ row: RowKey; index: number } | null>(null);

  const [lastSyncedSeatKey, setLastSyncedSeatKey] = useState(`${seatNumber}-${seat.name}`);
  const currentSeatKey = `${seatNumber}-${seat.name}`;
  if (currentSeatKey !== lastSyncedSeatKey) {
    setLastSyncedSeatKey(currentSeatKey);
    setNameInput(seat.name);
  }

  // Map cardId -> owning other Beta seat number (ignore stale P4 when editing Beta P1-P3)
  const takenByOtherMap = useMemo(() => {
    const map = new Map<string, SeatNumber>();
    for (const s of room.seats) {
      if (s.seat !== seatNumber && (seatNumber === 4 || s.seat !== 4)) {
        for (const c of s.cards) {
          map.set(c, s.seat);
        }
      }
    }
    return map;
  }, [room.seats, seatNumber]);

  const myCardSet = useMemo(() => new Set(seat.cards), [seat.cards]);

  const hasP4Opponent =
    seatNumber !== 4 && room.seats[3].cards.length === 13;

  // Run instant Capsa Susun solver whenever 13 cards are chosen;
  // when facing known P4 opponent (13 cards), compute robust Anti-Tembus arrangement
  // that protects against opponent switching cards (breaking Full House/Flush) before lock.
  const suggestions = useMemo(() => {
    if (seat.cards.length !== 13) return [];
    return solveBestCapsa(seat.cards);
  }, [seat.cards]);

  const defaultAutoArrangement = useMemo<CapsaArrangement | null>(() => {
    if (seat.cards.length !== 13) return null;
    if (hasP4Opponent) {
      const p4 = room.seats[3];
      const robust = solveAntiBustAgainstOpponents(seat.cards, [
        {
          seat: 4,
          name: `${p4.name} (Musuh)`,
          cards: p4.cards,
          apparentArrangement: p4.arrangement,
        },
      ]);
      if (robust) {
        return robust.rajaKeliling?.isGuaranteedRajaKeliling
          ? robust.rajaKeliling.arrangement
          : robust.antiBust.arrangement;
      }
    }
    return suggestions[0]?.arrangement ?? null;
  }, [seat.cards, hasP4Opponent, room.seats, suggestions]);

  const specialHand = useMemo(() => {
    return detectSpecialHand(seat.cards);
  }, [seat.cards]);

  // Determine active arrangement: either saved on server or default robust suggestion
  const activeArrangement: CapsaArrangement | null = useMemo(() => {
    if (seat.cards.length !== 13) return null;
    if (
      seat.arrangement &&
      seat.arrangement.front.length === 3 &&
      seat.arrangement.middle.length === 5 &&
      seat.arrangement.back.length === 5
    ) {
      return seat.arrangement;
    }
    return defaultAutoArrangement;
  }, [seat.cards.length, seat.arrangement, defaultAutoArrangement]);

  // Auto-persist robust suggestion when player reaches 13 cards and has no arrangement yet
  useEffect(() => {
    if (seat.cards.length === 13 && !seat.arrangement && defaultAutoArrangement) {
      const val = validateArrangement(defaultAutoArrangement);
      onSaveArrangement(seatNumber, defaultAutoArrangement, val.isValid);
    }
  }, [seat.cards.length, seat.arrangement, defaultAutoArrangement, seatNumber, onSaveArrangement]);

  const validation = useMemo(() => {
    if (!activeArrangement) return null;
    return validateArrangement(activeArrangement);
  }, [activeArrangement]);

  const handleCardSwapClick = (row: RowKey, index: number) => {
    if (!activeArrangement) return;
    if (!selectedSwap) {
      setSelectedSwap({ row, index });
      return;
    }
    if (selectedSwap.row === row && selectedSwap.index === index) {
      setSelectedSwap(null);
      return;
    }

    const next: CapsaArrangement = {
      front: [...activeArrangement.front],
      middle: [...activeArrangement.middle],
      back: [...activeArrangement.back],
    };
    const cardA = next[selectedSwap.row][selectedSwap.index];
    const cardB = next[row][index];
    next[selectedSwap.row][selectedSwap.index] = cardB;
    next[row][index] = cardA;

    next.front = sortCardsDesc(next.front);
    next.middle = sortCardsDesc(next.middle);
    next.back = sortCardsDesc(next.back);

    setSelectedSwap(null);
    const val = validateArrangement(next);
    onSaveArrangement(seatNumber, next, val.isValid);
  };

  const applySuggestion = (arr: CapsaArrangement) => {
    setSelectedSwap(null);
    const val = validateArrangement(arr);
    onSaveArrangement(seatNumber, arr, val.isValid);
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-3.5 py-4 sm:px-6 lg:py-6">
      {/* Seat Sub-Navigation Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1E2A25] bg-[#111916] p-3 sm:px-4">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToLobby}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#1D2622] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#27332E] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Lobi</span>
          </button>

          <input
            type="text"
            maxLength={14}
            aria-label="Nama Pemain"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onBlur={() => {
              if (nameInput.trim() !== seat.name) {
                onUpdateSeatName(seatNumber, nameInput);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            className="h-[42px] w-24 sm:w-28 rounded-xl border border-[#283630] bg-[#0B110F] px-3 text-sm font-bold text-white focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <RoundTimerBadge endsAt={room.roundTimerEndsAt} compact />

          {/* Segmented Seat Switcher (3 Beta HP: P1-P3) */}
          <div className="flex items-center gap-1 rounded-xl bg-[#0B110F] p-1 border border-[#1C2722]">
            {([1, 2, 3] as SeatNumber[]).map((num) => {
              const active = num === seatNumber;
              const s = room.seats[num - 1];
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => {
                    setSelectedSwap(null);
                    onSwitchSeat(num);
                  }}
                  className={`min-h-[36px] rounded-lg px-2.5 sm:px-3 py-1.5 font-mono text-xs font-bold tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-[#090E0C]'
                      : 'text-[#96A69F] hover:text-white hover:bg-[#19231F]'
                  }`}
                >
                  P{num} ({s.cards.length})
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mb-5">
        <CardScannerPanel
          mode="single"
          roomCode={room.roomCode}
          seatNumber={seatNumber}
          takenCardIds={[...takenByOtherMap.keys()]}
          onApplySingle={(cards, arrangement, isReady) =>
            onApplyScan(seatNumber, cards, arrangement, isReady)
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left / Top: 52-Card Tap Picker */}
        <section
          aria-label="Pemilih 13 Kartu"
          className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-3.5 sm:p-5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1D2823]">
            <div>
              <h2 className="text-base font-bold text-white">
                Pilih 13 Kartu · {room.tableName} ({seat.name})
              </h2>
              <p className="text-xs text-[#8B9B94] mt-0.5">
                Tap kartu untuk memilih. Kartu yang sudah diambil HP lain otomatis terkunci.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`font-mono text-base font-bold tabular-nums ${
                  seat.cards.length === 13 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {seat.cards.length}/13
              </span>
            </div>
          </div>

          {/* Suit Rows */}
          <div className="mt-3.5 space-y-3.5">
            {SUITS.map((suit) => (
              <div key={suit.code}>
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#A3B3AC]">
                  <span className={suit.isRed ? 'text-rose-400 text-sm' : 'text-slate-200 text-sm'}>
                    {suit.symbol}
                  </span>
                  <span>{suit.name}</span>
                </div>
                <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-13">
                  {RANKS_DESC.map((r) => {
                    const cardId = `${r.label}${suit.code}`;
                    return (
                      <PickerCardButton
                        key={cardId}
                        cardId={cardId}
                        isMine={myCardSet.has(cardId)}
                        takenBySeat={takenByOtherMap.get(cardId) ?? null}
                        disabledMax={seat.cards.length >= 13}
                        onToggle={(cid) => onToggleCard(seatNumber, cid)}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Quick Picker Actions */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#1D2823] pt-3.5">
            <button
              type="button"
              disabled={seat.cards.length >= 13}
              onClick={() => onAutoFillSeat(seatNumber)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1F2925] px-4 py-2 text-xs sm:text-sm font-semibold text-[#E2EAE6] transition-colors hover:bg-[#293630] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wand2 className="h-4 w-4 text-amber-400" />
              <span>Isi Sisa Kartu Otomatis</span>
            </button>

            <button
              type="button"
              disabled={seat.cards.length === 0}
              onClick={() => {
                setSelectedSwap(null);
                onClearSeat(seatNumber);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#2B3832] bg-[#141D1A] px-4 py-2 text-xs sm:text-sm font-semibold text-rose-300 transition-colors hover:bg-rose-950/30 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              <span>Kosongkan ({seat.cards.length})</span>
            </button>
          </div>
        </section>

        {/* Right / Bottom: Automatic 3-5-5 Solver & Swap Editor */}
        <section
          aria-label="Penyusun Kombinasi Capsa Susun"
          className="rounded-2xl border border-[#1E2A25] bg-[#111916] p-4 sm:p-5 lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#1D2823]">
            <h3 className="text-base font-bold text-white">Susunan 3-5-5 Otomatis</h3>
            {validation && (
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  validation.isValid ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {validation.isValid ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <AlertTriangle className="h-4 w-4" />
                )}
                <span>{validation.isValid ? 'Susunan Sah' : 'Salah Susun'}</span>
              </div>
            )}
          </div>

          {seat.cards.length < 13 ? (
            <div className="py-8 text-center">
              <p className="font-mono text-2xl font-bold text-amber-400 tabular-nums">
                {seat.cards.length} / 13
              </p>
              <p className="mt-2 text-sm text-[#96A69F]">
                Pilih {13 - seat.cards.length} kartu lagi untuk menyusun kombinasi Atas, Tengah,
                dan Bawah secara otomatis.
              </p>

              {seat.cards.length > 0 && (
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {sortCardsDesc(seat.cards).map((cid) => (
                    <PokerCardFace
                      key={cid}
                      cardId={cid}
                      compact
                      onClick={() => onToggleCard(seatNumber, cid)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3.5 space-y-4">
              {/* Special Hand Alert */}
              {specialHand && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    <span>Kartu Spesial: {specialHand.title}</span>
                  </div>
                  <p className="mt-1 text-xs text-amber-100/85">{specialHand.description}</p>
                </div>
              )}

              {/* Notice when Induk turned OFF P4 sync */}
              {seatNumber !== 4 && !room.shareOpponent && (
                <div className="rounded-xl border border-[#24322C] bg-[#0B110F] px-3 py-2 text-[11px] text-[#94A59D]">
                  Sinkron kartu musuh (P4) sedang <strong className="text-slate-200">OFF</strong> dari Induk — susunan memakai kartu meja yang terlihat.
                </div>
              )}

              {/* Anti-Bust / Robust Counter-Arrangement Analyzer (when any opponent has 13 cards) */}
              <AntiBustPanel
                room={room}
                seatNumber={seatNumber}
                myCards={seat.cards}
                activeArrangement={activeArrangement}
                onApplyArrangement={applySuggestion}
              />

              {/* Standard Solver Strategy Presets */}
              {suggestions.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-[#8B9B94]">
                    Opsi Susun Mandiri (Tanpa Hitung Variasi Musuh):
                  </p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    {suggestions.map((sug, idx) => {
                      const isCurrent =
                        activeArrangement &&
                        sug.arrangement.front.join(',') === activeArrangement.front.join(',') &&
                        sug.arrangement.middle.join(',') === activeArrangement.middle.join(',') &&
                        sug.arrangement.back.join(',') === activeArrangement.back.join(',');
                      return (
                        <button
                          key={sug.label}
                          type="button"
                          onClick={() => applySuggestion(sug.arrangement)}
                          className={`min-h-[40px] rounded-xl border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            isCurrent
                              ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                              : 'border-[#24322C] bg-[#0C1210] text-[#C4D0CB] hover:border-[#374B42]'
                          }`}
                        >
                          <div className="text-[11px] font-bold truncate">
                            {idx === 0 ? 'Kuat Standar' : `Opsi ${idx + 1}`}
                          </div>
                          <div className="text-[10px] text-[#8B9B94] truncate">
                            {sug.frontEval.label}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3-Row Interactive Board (Tap 2 cards to swap) */}
              {activeArrangement && validation && (
                <div className="space-y-3">
                  <p className="text-xs text-[#8B9B94]">
                    {selectedSwap
                      ? 'Tap kartu kedua di baris mana saja untuk menukar posisinya.'
                      : 'Tap 2 kartu di bawah jika ingin menukar susunan secara manual:'}
                  </p>

                  {/* Atas / Kepala (3 Kartu) */}
                  <div className="rounded-xl border border-[#1E2B25] bg-[#0B110F] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#B5C4BD]">
                        Atas / Kepala (3)
                      </span>
                      <span className="text-xs font-semibold text-amber-400">
                        {validation.frontEval.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeArrangement.front.map((cid, i) => (
                        <PokerCardFace
                          key={cid}
                          cardId={cid}
                          selected={selectedSwap?.row === 'front' && selectedSwap.index === i}
                          onClick={() => handleCardSwapClick('front', i)}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Tengah / Badan (5 Kartu) */}
                  <div className="rounded-xl border border-[#1E2B25] bg-[#0B110F] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#B5C4BD]">
                        Tengah / Badan (5)
                      </span>
                      <span className="text-xs font-semibold text-amber-400">
                        {validation.middleEval.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 sm:gap-2">
                      {activeArrangement.middle.map((cid, i) => (
                        <PokerCardFace
                          key={cid}
                          cardId={cid}
                          selected={selectedSwap?.row === 'middle' && selectedSwap.index === i}
                          onClick={() => handleCardSwapClick('middle', i)}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Bawah / Kaki (5 Kartu) */}
                  <div className="rounded-xl border border-[#1E2B25] bg-[#0B110F] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#B5C4BD]">
                        Bawah / Kaki (5)
                      </span>
                      <span className="text-xs font-semibold text-amber-400">
                        {validation.backEval.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 sm:gap-2">
                      {activeArrangement.back.map((cid, i) => (
                        <PokerCardFace
                          key={cid}
                          cardId={cid}
                          selected={selectedSwap?.row === 'back' && selectedSwap.index === i}
                          onClick={() => handleCardSwapClick('back', i)}
                        />
                      ))}
                    </div>
                  </div>

                  {!validation.isValid && (
                    <p className="text-xs font-medium text-rose-400">{validation.reason}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
