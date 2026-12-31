import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CapsaArrangement,
  ClientWsMessage,
  RoomState,
  SeatNumber,
  ServerWsMessage,
} from '../types/room.ts';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

export function useRoomSocket(roomCode: string, activeSeat: SeatNumber | null) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const roomCodeRef = useRef(roomCode);
  const activeSeatRef = useRef(activeSeat);

  roomCodeRef.current = roomCode;
  activeSeatRef.current = activeSeat;

  const sendMessage = useCallback((msg: ClientWsMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Fetch initial room snapshot via REST for instant availability
  useEffect(() => {
    let cancelled = false;
    const seatQuery = activeSeat ? `?seat=${activeSeat}` : '';
    fetch(`/api/rooms/${encodeURIComponent(roomCode)}${seatQuery}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: RoomState | null) => {
        if (!cancelled && data) {
          setRoom(data);
        }
      })
      .catch(() => {
        // WebSocket sync will deliver state once connected
      });

    return () => {
      cancelled = true;
    };
  }, [roomCode, activeSeat]);

  // Persistent WebSocket connection with automatic reconnect
  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      setStatus(attemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        setStatus('connected');
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomCode: roomCodeRef.current,
            seat: activeSeatRef.current,
          } satisfies ClientWsMessage),
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as ServerWsMessage;
          if (msg.type === 'room:state') {
            if (msg.room.roomCode === roomCodeRef.current) {
              setRoom(msg.room);
            }
          } else if (msg.type === 'room:error') {
            setErrorMsg(msg.message);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        wsRef.current = null;
        setStatus('reconnecting');
        const delay = Math.min(4000, 500 * Math.pow(1.6, attemptRef.current));
        attemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  // Re-join whenever roomCode or activeSeat changes on an open socket
  useEffect(() => {
    sendMessage({
      type: 'room:join',
      roomCode,
      seat: activeSeat,
    });
  }, [roomCode, activeSeat, sendMessage]);

  useEffect(() => {
    if (!errorMsg) return;
    const t = window.setTimeout(() => setErrorMsg(null), 3200);
    return () => window.clearTimeout(t);
  }, [errorMsg]);

  const updateTableName = useCallback(
    (tableName: string) => {
      sendMessage({ type: 'room:update_meta', roomCode, tableName });
    },
    [roomCode, sendMessage],
  );

  const updateSeatName = useCallback(
    (seat: SeatNumber, name: string) => {
      sendMessage({ type: 'seat:update_name', roomCode, seat, name });
    },
    [roomCode, sendMessage],
  );

  const toggleCard = useCallback(
    (seat: SeatNumber, card: string) => {
      sendMessage({ type: 'seat:toggle_card', roomCode, seat, card });
    },
    [roomCode, sendMessage],
  );

  const setCards = useCallback(
    (seat: SeatNumber, cards: string[]) => {
      sendMessage({ type: 'seat:set_cards', roomCode, seat, cards });
    },
    [roomCode, sendMessage],
  );

  const setArrangement = useCallback(
    (seat: SeatNumber, arrangement: CapsaArrangement | null, isReady: boolean) => {
      sendMessage({ type: 'seat:set_arrangement', roomCode, seat, arrangement, isReady });
    },
    [roomCode, sendMessage],
  );

  const clearSeat = useCallback(
    (seat: SeatNumber) => {
      sendMessage({ type: 'seat:clear', roomCode, seat });
    },
    [roomCode, sendMessage],
  );

  const applyScanToSeat = useCallback(
    (
      seat: SeatNumber,
      cards: string[],
      arrangement: CapsaArrangement | null,
      isReady: boolean,
    ) => {
      sendMessage({ type: 'seat:apply_scan', roomCode, seat, cards, arrangement, isReady });
    },
    [roomCode, sendMessage],
  );

  const applyTableScan = useCallback(
    (
      seats: Array<{
        seat: SeatNumber;
        name?: string;
        cards: string[];
        arrangement: CapsaArrangement | null;
      }>,
    ) => {
      sendMessage({ type: 'room:apply_table_scan', roomCode, seats });
    },
    [roomCode, sendMessage],
  );

  const autoFillSeat = useCallback(
    (seat: SeatNumber) => {
      sendMessage({ type: 'room:auto_fill_seat', roomCode, seat });
    },
    [roomCode, sendMessage],
  );

  const setShareOpponent = useCallback(
    (enabled: boolean) => {
      sendMessage({ type: 'room:set_share_opponent', roomCode, enabled });
    },
    [roomCode, sendMessage],
  );

  const setRoundTimer = useCallback(
    (action: 'start' | 'stop') => {
      sendMessage({ type: 'room:set_timer', roomCode, action });
    },
    [roomCode, sendMessage],
  );

  const resetRound = useCallback(() => {
    sendMessage({ type: 'room:reset_round', roomCode });
  }, [roomCode, sendMessage]);

  const refreshRoom = useCallback(async (): Promise<RoomState | null> => {
    try {
      const seatQuery = activeSeat ? `?seat=${activeSeat}` : '';
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}${seatQuery}`);
      if (!res.ok) return null;
      const data = (await res.json()) as RoomState;
      setRoom(data);
      sendMessage({ type: 'room:join', roomCode, seat: activeSeat });
      return data;
    } catch {
      return null;
    }
  }, [activeSeat, roomCode, sendMessage]);

  return {
    room,
    status,
    errorMsg,
    clearError: () => setErrorMsg(null),
    refreshRoom,
    updateTableName,
    setShareOpponent,
    setRoundTimer,
    updateSeatName,
    toggleCard,
    setCards,
    setArrangement,
    clearSeat,
    applyScanToSeat,
    applyTableScan,
    autoFillSeat,
    resetRound,
  };
}
