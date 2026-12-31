import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { scanFullTableFromImage, scanSingleHandFromImage } from './server/scanCards.ts';
import { registerApkV310Routes } from './server/apkV310Compat.ts';
import { solveBestCapsa, validateArrangement } from './src/lib/capsa.ts';
import type {
  CapsaArrangement,
  ClientWsMessage,
  RoomState,
  SeatNumber,
  SeatState,
  ServerWsMessage,
} from './src/types/room.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_SUITS = new Set(['S', 'H', 'C', 'D']);
const VALID_RANKS = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

const ALL_DECK_CARDS: string[] = ['S', 'H', 'C', 'D'].flatMap((suit) =>
  ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'].map(
    (rank) => `${rank}${suit}`,
  ),
);

function isValidCardId(card: unknown): card is string {
  if (typeof card !== 'string' || card.length < 2 || card.length > 3) return false;
  const suit = card.slice(-1);
  const rank = card.slice(0, -1);
  return VALID_SUITS.has(suit) && VALID_RANKS.has(rank);
}

function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '9198';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return cleaned || '9198';
}

function createEmptySeat(seat: SeatNumber): SeatState {
  return {
    seat,
    name: `P${seat}`,
    cards: [],
    arrangement: null,
    isReady: false,
    activeDevices: 0,
    updatedAt: Date.now(),
  };
}

const ROUND_DURATION_MS = 45_000;

function createRoom(roomCode: string): RoomState {
  return {
    roomCode,
    tableName: 'Beta39',
    shareOpponent: true,
    roundTimerEndsAt: null,
    seats: [createEmptySeat(1), createEmptySeat(2), createEmptySeat(3), createEmptySeat(4)],
    updatedAt: Date.now(),
  };
}

function sanitizeRoomForSeat(room: RoomState, seat: SeatNumber | null): RoomState {
  if (room.shareOpponent || seat === null || seat === 4) {
    return room;
  }
  const p4 = room.seats[3];
  const hiddenP4: SeatState = {
    ...p4,
    cards: [],
    arrangement: null,
    isReady: false,
  };
  return {
    ...room,
    seats: [room.seats[0], room.seats[1], room.seats[2], hiddenP4],
  };
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(rawCode: string): RoomState {
  const code = normalizeRoomCode(rawCode);
  let room = rooms.get(code);
  if (!room) {
    room = createRoom(code);
    rooms.set(code, room);
  }
  return room;
}

// Track which room & seat each WebSocket client is currently viewing
interface ClientMeta {
  roomCode: string | null;
  seat: SeatNumber | null;
}

const clientMetaMap = new Map<WebSocket, ClientMeta>();

function recomputePresence(roomCode: string) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const counts: Record<SeatNumber, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const [ws, meta] of clientMetaMap.entries()) {
    if (ws.readyState === WebSocket.OPEN && meta.roomCode === roomCode && meta.seat) {
      counts[meta.seat]++;
    }
  }
  for (const s of room.seats) {
    s.activeDevices = counts[s.seat];
  }
}

function broadcastRoom(roomCode: string) {
  const room = rooms.get(roomCode);
  if (!room) return;
  // Auto-calculate P4 (13 remaining cards) whenever P1, P2, and P3 each have 13 cards;
  // clear stale P4 if P1-P3 aren't all 13 cards yet or overlap.
  const [p1, p2, p3, p4] = room.seats;
  if (p1.cards.length === 13 && p2.cards.length === 13 && p3.cards.length === 13) {
    const used39 = new Set([...p1.cards, ...p2.cards, ...p3.cards]);
    if (used39.size === 39) {
      const rem13 = ALL_DECK_CARDS.filter((c) => !used39.has(c));
      const p4Set = new Set(p4.cards);
      const p4MatchesRem =
        p4.cards.length === 13 && rem13.every((c) => p4Set.has(c));
      if (!p4MatchesRem && rem13.length === 13) {
        p4.cards = rem13;
        const solved = solveBestCapsa(rem13);
        p4.arrangement = solved[0]?.arrangement ?? null;
        p4.isReady = Boolean(p4.arrangement);
        p4.updatedAt = Date.now();
      }
    }
  } else if (p4.cards.length > 0) {
    const usedBeta = new Set([...p1.cards, ...p2.cards, ...p3.cards]);
    if (p4.cards.some((c) => usedBeta.has(c))) {
      p4.cards = [];
      p4.arrangement = null;
      p4.isReady = false;
      p4.updatedAt = Date.now();
    }
  }
  recomputePresence(roomCode);
  const fullSerialized = JSON.stringify({ type: 'room:state', room } satisfies ServerWsMessage);
  const betaSerialized = room.shareOpponent
    ? fullSerialized
    : JSON.stringify({
        type: 'room:state',
        room: sanitizeRoomForSeat(room, 1),
      } satisfies ServerWsMessage);

  for (const [ws, meta] of clientMetaMap.entries()) {
    if (ws.readyState === WebSocket.OPEN && meta.roomCode === roomCode) {
      const isBeta = meta.seat === 1 || meta.seat === 2 || meta.seat === 3;
      ws.send(isBeta ? betaSerialized : fullSerialized);
    }
  }
}

function sendError(ws: WebSocket, message: string) {
  if (ws.readyState === WebSocket.OPEN) {
    const payload: ServerWsMessage = { type: 'room:error', message };
    ws.send(JSON.stringify(payload));
  }
}

function getTakenByOtherSeats(room: RoomState, targetSeat: SeatNumber): Map<string, SeatNumber> {
  const taken = new Map<string, SeatNumber>();
  for (const s of room.seats) {
    // Beta seats (P1-P3) only check collisions against other Beta seats so stale P4 never blocks scans
    if (s.seat !== targetSeat && (targetSeat === 4 || s.seat !== 4)) {
      for (const c of s.cards) {
        taken.set(c, s.seat);
      }
    }
  }
  return taken;
}

function sanitizeArrangement(
  arrangement: unknown,
  ownedCards: string[],
): CapsaArrangement | null {
  if (!arrangement || typeof arrangement !== 'object') return null;
  const raw = arrangement as Record<string, unknown>;
  if (!Array.isArray(raw.front) || !Array.isArray(raw.middle) || !Array.isArray(raw.back)) {
    return null;
  }
  const ownedSet = new Set(ownedCards);
  const seen = new Set<string>();
  const cleanRow = (arr: unknown[], maxLen: number): string[] => {
    const out: string[] = [];
    for (const item of arr) {
      if (typeof item === 'string' && ownedSet.has(item) && !seen.has(item) && out.length < maxLen) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  };
  return {
    front: cleanRow(raw.front, 3),
    middle: cleanRow(raw.middle, 5),
    back: cleanRow(raw.back, 5),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  // Separate v3.10 APK compatibility routes — uses pivot-proof anti-bust solver + Raja Keliling + IDN Flush
  registerApkV310Routes(app, {
    getOrCreateRoom,
    broadcastRoom,
    normalizeRoomCode,
    resetRoomState: (room) => {
      for (const s of room.seats) {
        s.cards = [];
        s.arrangement = null;
        s.isReady = false;
        s.updatedAt = Date.now();
      }
      room.roundTimerEndsAt = null;
      room.updatedAt = Date.now();
    },
  });

  app.get('/api/rooms/:code', (req, res) => {
    const room = getOrCreateRoom(req.params.code);
    recomputePresence(room.roomCode);
    const rawSeat = Number(req.query.seat);
    const seat: SeatNumber | null =
      rawSeat === 1 || rawSeat === 2 || rawSeat === 3 || rawSeat === 4 ? rawSeat : null;
    res.json(sanitizeRoomForSeat(room, seat));
  });

  // Direct HTTP push endpoint for external Beta39 APK or shortcuts
  app.post('/api/rooms/:code/push', async (req, res) => {
    try {
      const room = getOrCreateRoom(req.params.code);
      const { seat, cards, imageBase64, mimeType, name, platformHint } = req.body as {
        seat?: number;
        cards?: string[];
        imageBase64?: string;
        mimeType?: string;
        name?: string;
        platformHint?: 'auto' | 'pkv' | 'idn';
      };

      const seatNum: SeatNumber =
        seat === 1 || seat === 2 || seat === 3 || seat === 4 ? seat : 1;
      const seatState = room.seats[seatNum - 1];

      let incomingCards: string[] = Array.isArray(cards) ? cards : [];
      let incomingArr: CapsaArrangement | null = null;

      if (imageBase64 && typeof imageBase64 === 'string') {
        const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
        const safeMime =
          typeof mimeType === 'string' && mimeType.startsWith('image/')
            ? mimeType
            : 'image/jpeg';
        // Exclude cards held by P1-P3 (other Beta seats) so stale P4 cards never block a fresh Beta scan
        const takenBeta: string[] = [];
        for (const s of room.seats.slice(0, 3)) {
          if (s.seat !== seatNum) takenBeta.push(...s.cards);
        }
        const safeHint = platformHint === 'pkv' || platformHint === 'idn' ? platformHint : 'auto';
        const scan = await scanSingleHandFromImage(rawBase64, safeMime, takenBeta, {
          platformHint: safeHint,
        });
        incomingCards = scan.cards;
        incomingArr = scan.arrangement;
      }

      // When Beta P1-P3 pushes new cards, exclude only other Beta seats (P1-P3), not stale P4
      const takenBy = new Map<string, SeatNumber>();
      for (const s of room.seats) {
        if (s.seat !== seatNum && (seatNum === 4 || s.seat !== 4)) {
          for (const c of s.cards) takenBy.set(c, s.seat);
        }
      }

      const cleanCards: string[] = [];
      const seen = new Set<string>();
      for (const c of incomingCards) {
        if (isValidCardId(c) && !seen.has(c) && !takenBy.has(c) && cleanCards.length < 13) {
          seen.add(c);
          cleanCards.push(c);
        }
      }

      seatState.cards = cleanCards;
      if (typeof name === 'string' && name.trim()) {
        seatState.name = name.trim().slice(0, 16);
      }

      if (cleanCards.length === 13) {
        if (incomingArr && validateArrangement(incomingArr).isValid) {
          seatState.arrangement = incomingArr;
          seatState.isReady = true;
        } else {
          const solved = solveBestCapsa(cleanCards);
          seatState.arrangement = solved[0]?.arrangement ?? null;
          seatState.isReady = Boolean(seatState.arrangement);
        }
      } else {
        seatState.arrangement = null;
        seatState.isReady = false;
      }

      seatState.updatedAt = Date.now();
      room.updatedAt = Date.now();
      broadcastRoom(room.roomCode);
      res.json({
        ok: true,
        cardCount: cleanCards.length,
        missing: Math.max(0, 13 - cleanCards.length),
        seat: seatState,
        room: sanitizeRoomForSeat(room, seatNum),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim data kartu.';
      const isQuota =
        message.includes('429') ||
        message.includes('RESOURCE_EXHAUSTED') ||
        message.toLowerCase().includes('quota');
      if (isQuota) {
        res.status(429).json({ error: 'Kuota scan AI sedang penuh (429). Coba lagi sebentar.' });
        return;
      }
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/scan-cards', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType,
        mode,
        roomCode,
        seat,
        retryAttempt,
        previousCards,
        platformHint,
        gamePlatform,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        mode?: 'single' | 'table';
        roomCode?: string;
        seat?: SeatNumber;
        retryAttempt?: number;
        previousCards?: string[];
        platformHint?: 'auto' | 'pkv' | 'idn';
        gamePlatform?: 'auto' | 'pkv' | 'idn';
      };

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Gambar tidak ditemukan. Silakan pilih foto atau screenshot.' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' && mimeType.startsWith('image/')
          ? mimeType
          : 'image/jpeg';

      const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      const requestedHint = platformHint ?? gamePlatform;
      const safeHint =
        requestedHint === 'pkv' || requestedHint === 'idn' ? requestedHint : 'auto';

      if (mode === 'table') {
        const result = await scanFullTableFromImage(rawBase64, safeMime, safeHint);
        res.json(result);
        return;
      }

      const excludedCards: string[] = [];
      if (roomCode && (seat === 1 || seat === 2 || seat === 3 || seat === 4)) {
        const room = getOrCreateRoom(roomCode);
        for (const s of room.seats) {
          if (s.seat !== seat) {
            excludedCards.push(...s.cards);
          }
        }
      }

      const result = await scanSingleHandFromImage(rawBase64, safeMime, excludedCards, {
        retryAttempt: typeof retryAttempt === 'number' ? retryAttempt : 0,
        previousCards: Array.isArray(previousCards) ? previousCards : [],
        platformHint: safeHint,
      });
      res.json(result);
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Gagal membaca kartu dari gambar.';
      const isQuota =
        rawMsg.includes('429') ||
        rawMsg.includes('RESOURCE_EXHAUSTED') ||
        rawMsg.toLowerCase().includes('quota');

      if (isQuota) {
        console.warn('Scan cards rate/quota limit reached (429).');
        res.status(429).json({
          code: 'QUOTA_EXCEEDED',
          error:
            'Kuota harian scan AI sedang habis (429). Tunggu sebentar atau pakai Koreksi Manual (Papan 52 Kartu).',
        });
        return;
      }

      console.error('Scan cards error:', err);
      const friendly =
        rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE')
          ? 'Server AI sedang padat sementara. Silakan ulangi scan.'
          : rawMsg.includes('API_KEY') || rawMsg.includes('PERMISSION_DENIED')
            ? 'API key Gemini belum aktif atau tidak valid di Settings > Secrets.'
            : rawMsg;
      res.status(500).json({ error: friendly });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    clientMetaMap.set(ws, { roomCode: null, seat: null });

    ws.on('message', (rawData) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(rawData.toString()) as ClientWsMessage;
      } catch {
        sendError(ws, 'Format pesan tidak valid');
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }

      if (msg.type === 'room:join') {
        const prevMeta = clientMetaMap.get(ws);
        const prevRoomCode = prevMeta?.roomCode ?? null;
        const nextRoomCode = normalizeRoomCode(msg.roomCode);
        const nextSeat =
          msg.seat === 1 || msg.seat === 2 || msg.seat === 3 || msg.seat === 4 ? msg.seat : null;

        getOrCreateRoom(nextRoomCode);
        clientMetaMap.set(ws, { roomCode: nextRoomCode, seat: nextSeat });

        if (prevRoomCode && prevRoomCode !== nextRoomCode) {
          broadcastRoom(prevRoomCode);
        }
        broadcastRoom(nextRoomCode);
        return;
      }

      const code = normalizeRoomCode(msg.roomCode);
      const room = getOrCreateRoom(code);

      if (msg.type === 'room:update_meta') {
        const nextName =
          typeof msg.tableName === 'string' ? msg.tableName.trim().slice(0, 20) : '';
        room.tableName = nextName || 'Beta39';
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'room:set_share_opponent') {
        room.shareOpponent = Boolean(msg.enabled);
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'room:set_timer') {
        if (msg.action === 'start') {
          room.roundTimerEndsAt = Date.now() + ROUND_DURATION_MS;
        } else {
          room.roundTimerEndsAt = null;
        }
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'room:reset_round') {
        for (const s of room.seats) {
          s.cards = [];
          s.arrangement = null;
          s.isReady = false;
          s.updatedAt = Date.now();
        }
        room.roundTimerEndsAt = null;
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'room:apply_table_scan') {
        if (!Array.isArray(msg.seats)) return;
        const globalUsed = new Set<string>();
        for (const item of msg.seats) {
          const targetIdx = (item.seat ?? 0) - 1;
          const targetSeat = room.seats[targetIdx];
          if (!targetSeat || !Array.isArray(item.cards)) continue;

          const cleanCards: string[] = [];
          for (const c of item.cards) {
            if (isValidCardId(c) && !globalUsed.has(c) && cleanCards.length < 13) {
              globalUsed.add(c);
              cleanCards.push(c);
            }
          }
          targetSeat.cards = cleanCards;
          if (typeof item.name === 'string' && item.name.trim()) {
            targetSeat.name = item.name.trim().slice(0, 16);
          }
          const cleanArr = sanitizeArrangement(item.arrangement, cleanCards);
          targetSeat.arrangement = cleanArr;
          targetSeat.isReady = Boolean(cleanArr && cleanCards.length === 13);
          targetSeat.updatedAt = Date.now();
        }
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      const seatIndex = (msg.seat ?? 0) - 1;
      const seatState = room.seats[seatIndex];
      if (!seatState) return;

      if (msg.type === 'seat:update_name') {
        const cleaned = typeof msg.name === 'string' ? msg.name.trim().slice(0, 16) : '';
        seatState.name = cleaned || `P${seatState.seat}`;
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'seat:toggle_card') {
        if (!isValidCardId(msg.card)) return;
        const existingIdx = seatState.cards.indexOf(msg.card);
        if (existingIdx >= 0) {
          seatState.cards.splice(existingIdx, 1);
          seatState.arrangement = null;
          seatState.isReady = false;
        } else {
          const takenBy = getTakenByOtherSeats(room, seatState.seat);
          const owner = takenBy.get(msg.card);
          if (owner) {
            sendError(ws, `Kartu ${msg.card} sudah dipakai oleh Pemain ${owner}`);
            return;
          }
          if (seatState.cards.length >= 13) {
            sendError(ws, 'Maksimal 13 kartu per pemain');
            return;
          }
          seatState.cards.push(msg.card);
          seatState.arrangement = null;
          seatState.isReady = false;
        }
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'seat:set_cards') {
        if (!Array.isArray(msg.cards)) return;
        const takenBy = getTakenByOtherSeats(room, seatState.seat);
        const nextCards: string[] = [];
        const seen = new Set<string>();
        for (const c of msg.cards) {
          if (isValidCardId(c) && !seen.has(c) && !takenBy.has(c) && nextCards.length < 13) {
            seen.add(c);
            nextCards.push(c);
          }
        }
        seatState.cards = nextCards;
        seatState.arrangement = null;
        seatState.isReady = false;
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'seat:apply_scan') {
        if (!Array.isArray(msg.cards)) return;
        const takenBy = getTakenByOtherSeats(room, seatState.seat);
        const nextCards: string[] = [];
        const seen = new Set<string>();
        const skipped: string[] = [];
        for (const c of msg.cards) {
          if (!isValidCardId(c) || seen.has(c)) continue;
          if (takenBy.has(c)) {
            skipped.push(`${c} (P${takenBy.get(c)})`);
            continue;
          }
          if (nextCards.length < 13) {
            seen.add(c);
            nextCards.push(c);
          }
        }
        seatState.cards = nextCards;
        const cleanArr = sanitizeArrangement(msg.arrangement, nextCards);
        seatState.arrangement = cleanArr;
        seatState.isReady = Boolean(msg.isReady && cleanArr && nextCards.length === 13);
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        if (skipped.length > 0) {
          sendError(ws, `Kartu dilewati karena sudah dipakai HP lain: ${skipped.join(', ')}`);
        }
        return;
      }

      if (msg.type === 'seat:set_arrangement') {
        const cleanArr = sanitizeArrangement(msg.arrangement, seatState.cards);
        seatState.arrangement = cleanArr;
        seatState.isReady = Boolean(msg.isReady && cleanArr && seatState.cards.length === 13);
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'seat:clear') {
        seatState.cards = [];
        seatState.arrangement = null;
        seatState.isReady = false;
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
        return;
      }

      if (msg.type === 'room:auto_fill_seat') {
        const takenGlobal = new Set<string>();
        for (const s of room.seats) {
          for (const c of s.cards) takenGlobal.add(c);
        }
        const remaining = ALL_DECK_CARDS.filter((c) => !takenGlobal.has(c));
        for (let i = remaining.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
        }
        while (seatState.cards.length < 13 && remaining.length > 0) {
          const next = remaining.shift();
          if (next) seatState.cards.push(next);
        }
        if (seatState.cards.length === 13) {
          const solved = solveBestCapsa(seatState.cards);
          seatState.arrangement = solved[0]?.arrangement ?? null;
          seatState.isReady = Boolean(seatState.arrangement);
        } else {
          seatState.arrangement = null;
          seatState.isReady = false;
        }
        seatState.updatedAt = Date.now();
        room.updatedAt = Date.now();
        broadcastRoom(code);
      }
    });

    ws.on('close', () => {
      const meta = clientMetaMap.get(ws);
      clientMetaMap.delete(ws);
      if (meta?.roomCode) {
        broadcastRoom(meta.roomCode);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Capsa Susun 4 HP Sinkron server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
