import { useCallback, useEffect, useState } from 'react';
import { LobbyView } from './components/LobbyView.tsx';
import { SeatView } from './components/SeatView.tsx';
import { useRoomSocket } from './hooks/useRoomSocket.ts';
import type { RoomState, SeatNumber } from './types/room.ts';

function readUrlState(): { roomCode: string; seat: SeatNumber | null } {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = params.get('room') ?? '9198';
  const roomCode = rawRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || '9198';
  const rawSeat = Number(params.get('seat'));
  const seat: SeatNumber | null =
    rawSeat === 1 || rawSeat === 2 || rawSeat === 3 || rawSeat === 4 ? rawSeat : null;
  return { roomCode, seat };
}

function buildFallbackRoom(roomCode: string): RoomState {
  return {
    roomCode,
    tableName: 'Beta39',
    shareOpponent: true,
    roundTimerEndsAt: null,
    seats: [
      { seat: 1, name: 'P1', cards: [], arrangement: null, isReady: false, activeDevices: 0, updatedAt: 0 },
      { seat: 2, name: 'P2', cards: [], arrangement: null, isReady: false, activeDevices: 0, updatedAt: 0 },
      { seat: 3, name: 'P3', cards: [], arrangement: null, isReady: false, activeDevices: 0, updatedAt: 0 },
      { seat: 4, name: 'P4', cards: [], arrangement: null, isReady: false, activeDevices: 0, updatedAt: 0 },
    ],
    updatedAt: 0,
  };
}

export default function App() {
  const initial = readUrlState();
  const [roomCode, setRoomCode] = useState<string>(initial.roomCode);
  const [activeSeat, setActiveSeat] = useState<SeatNumber | null>(initial.seat);
  const [lobbyViewTab, setLobbyViewTab] = useState<'friendly' | 'lobby'>('friendly');
  const [toast, setToast] = useState<string | null>(null);

  const {
    room,
    status,
    errorMsg,
    refreshRoom,
    updateTableName,
    setShareOpponent,
    setRoundTimer,
    updateSeatName,
    toggleCard,
    setArrangement,
    clearSeat,
    applyScanToSeat,
    applyTableScan,
    autoFillSeat,
    resetRound,
  } = useRoomSocket(roomCode, activeSeat);

  const syncUrl = useCallback((nextRoom: string, nextSeat: SeatNumber | null) => {
    const url = new URL(window.location.href);
    url.pathname = nextSeat ? '/beta39' : '/induk';
    url.searchParams.set('room', nextRoom);
    if (nextSeat) {
      url.searchParams.set('seat', String(nextSeat));
    } else {
      url.searchParams.delete('seat');
    }
    window.history.pushState({}, '', url.toString());
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const state = readUrlState();
      setRoomCode(state.roomCode);
      setActiveSeat(state.seat);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleApplyRoomCode = (nextCode: string) => {
    const clean = nextCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!clean) return;
    setRoomCode(clean);
    setActiveSeat(null);
    syncUrl(clean, null);
  };

  const handleRandomRoomCode = () => {
    const randomCode = String(Math.floor(1000 + Math.random() * 9000));
    setRoomCode(randomCode);
    setActiveSeat(null);
    syncUrl(randomCode, null);
    setToast(`Kamar baru ${randomCode}`);
  };

  const handleOpenSeat = (seat: SeatNumber) => {
    setActiveSeat(seat);
    syncUrl(roomCode, seat);
  };

  const handleBackToLobby = () => {
    setActiveSeat(null);
    syncUrl(roomCode, null);
  };

  const currentRoom = room ?? buildFallbackRoom(roomCode);
  const activeToast = errorMsg ?? toast;
  const showOuterHeader = Boolean(activeSeat) || lobbyViewTab === 'lobby';

  return (
    <div className="min-h-screen bg-[#0A0F14] text-[#F1F5F3]">
      {showOuterHeader && (
        <header className="sticky top-0 z-30 border-b border-[#1A242E] bg-[#0D1319]/95 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => {
                setLobbyViewTab('friendly');
                handleBackToLobby();
              }}
              className="truncate text-left text-base sm:text-lg font-extrabold tracking-tight text-white hover:text-amber-300 transition-colors cursor-pointer"
            >
              Capsa Susun — 4 HP Sinkron
            </button>

            <div className="flex items-center gap-3 shrink-0">
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#8B9B94]"
                aria-live="polite"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    status === 'connected'
                      ? 'bg-emerald-400'
                      : status === 'connecting'
                        ? 'bg-amber-400'
                        : 'bg-rose-400 animate-pulse'
                  }`}
                />
                <span>
                  {status === 'connected'
                    ? 'Sinkron'
                    : status === 'connecting'
                      ? 'Menghubungkan'
                      : 'Menyambung ulang'}
                </span>
              </span>

              <span className="font-mono text-sm sm:text-base font-bold text-[#F59E0B] tabular-nums whitespace-nowrap">
                Kamar {currentRoom.roomCode}
              </span>
            </div>
          </div>
        </header>
      )}

      <main>
        {activeSeat ? (
          <SeatView
            room={currentRoom}
            seatNumber={activeSeat}
            onBackToLobby={handleBackToLobby}
            onSwitchSeat={handleOpenSeat}
            onUpdateSeatName={updateSeatName}
            onToggleCard={toggleCard}
            onApplyScan={applyScanToSeat}
            onAutoFillSeat={autoFillSeat}
            onClearSeat={clearSeat}
            onSaveArrangement={setArrangement}
          />
        ) : (
          <LobbyView
            room={currentRoom}
            viewTab={lobbyViewTab}
            onChangeViewTab={setLobbyViewTab}
            onApplyRoomCode={handleApplyRoomCode}
            onRandomRoomCode={handleRandomRoomCode}
            onUpdateTableName={updateTableName}
            onSetShareOpponent={setShareOpponent}
            onSetRoundTimer={setRoundTimer}
            onOpenSeat={handleOpenSeat}
            onToggleCard={toggleCard}
            onClearSeat={clearSeat}
            onApplyScan={applyScanToSeat}
            onAutoFillSeat={autoFillSeat}
            onApplyTableScan={applyTableScan}
            onRefreshRoom={refreshRoom}
            onSaveArrangement={setArrangement}
            onResetRound={resetRound}
            onNotify={(msg) => setToast(msg)}
          />
        )}
      </main>

      {/* Lightweight Toast */}
      {activeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[#2B3A34] bg-[#141D1A] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-lg"
        >
          {activeToast}
        </div>
      )}
    </div>
  );
}
