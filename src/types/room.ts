export type SeatNumber = 1 | 2 | 3 | 4;

export interface CapsaArrangement {
  front: string[]; // 3 cards (Atas / Kepala)
  middle: string[]; // 5 cards (Tengah / Badan)
  back: string[]; // 5 cards (Bawah / Kaki)
}

export interface SeatState {
  seat: SeatNumber;
  name: string;
  cards: string[];
  arrangement: CapsaArrangement | null;
  isReady: boolean;
  activeDevices: number;
  updatedAt: number;
}

export interface RoomState {
  roomCode: string;
  tableName: string;
  shareOpponent: boolean;
  roundTimerEndsAt: number | null;
  seats: [SeatState, SeatState, SeatState, SeatState];
  updatedAt: number;
}

export type ClientWsMessage =
  | { type: 'room:join'; roomCode: string; seat: SeatNumber | null }
  | { type: 'room:update_meta'; roomCode: string; tableName: string }
  | { type: 'room:set_share_opponent'; roomCode: string; enabled: boolean }
  | { type: 'room:set_timer'; roomCode: string; action: 'start' | 'stop' }
  | { type: 'seat:update_name'; roomCode: string; seat: SeatNumber; name: string }
  | { type: 'seat:toggle_card'; roomCode: string; seat: SeatNumber; card: string }
  | { type: 'seat:set_cards'; roomCode: string; seat: SeatNumber; cards: string[] }
  | {
      type: 'seat:set_arrangement';
      roomCode: string;
      seat: SeatNumber;
      arrangement: CapsaArrangement | null;
      isReady: boolean;
    }
  | { type: 'seat:clear'; roomCode: string; seat: SeatNumber }
  | {
      type: 'seat:apply_scan';
      roomCode: string;
      seat: SeatNumber;
      cards: string[];
      arrangement: CapsaArrangement | null;
      isReady: boolean;
    }
  | {
      type: 'room:apply_table_scan';
      roomCode: string;
      seats: Array<{
        seat: SeatNumber;
        name?: string;
        cards: string[];
        arrangement: CapsaArrangement | null;
      }>;
    }
  | { type: 'room:auto_fill_seat'; roomCode: string; seat: SeatNumber }
  | { type: 'room:reset_round'; roomCode: string };

export type ServerWsMessage =
  | { type: 'room:state'; room: RoomState }
  | { type: 'room:error'; message: string };
