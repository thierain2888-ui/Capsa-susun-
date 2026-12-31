import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CapsaArrangement } from '../src/types/room.ts';

const execFileAsync = promisify(execFile);

const VALID_SUITS = new Set(['S', 'H', 'C', 'D']);
const VALID_RANKS = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);

export function normalizeCardCode(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim().toUpperCase();

  cleaned = cleaned
    .replace(/♠/g, 'S')
    .replace(/♥/g, 'H')
    .replace(/♣/g, 'C')
    .replace(/♦/g, 'D')
    .replace(/\s+/g, '');

  cleaned = cleaned
    .replace(/SPADES?$/i, 'S')
    .replace(/HEARTS?$/i, 'H')
    .replace(/CLUBS?$/i, 'C')
    .replace(/DIAMONDS?$/i, 'D');

  if (cleaned.length < 2) return null;
  const suit = cleaned.slice(-1);
  let rank = cleaned.slice(0, -1);

  if (rank === 'T') rank = '10';
  if (rank === '1') rank = 'A';

  if (!VALID_RANKS.has(rank) || !VALID_SUITS.has(suit)) {
    return null;
  }
  return `${rank}${suit}`;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi pada server (Settings > Secrets).');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota');
}

async function generateWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (isQuotaError(err)) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('ECONNRESET');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function generateVisionJson(
  ai: GoogleGenAI,
  params: {
    contents: { parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> };
    systemInstruction: string;
    responseSchema: Record<string, unknown>;
    thinkingLevel: ThinkingLevel;
  },
) {
  try {
    return await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel: params.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
        },
      }),
    );
  } catch (err) {
    if (!isQuotaError(err)) {
      throw err;
    }
    // Automatic fallback to gemini-3.1-flash-lite when gemini-4-hydrogen quota is exhausted
    return await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
        },
      }),
    );
  }
}

async function generateFastVisionJson(
  ai: GoogleGenAI,
  params: {
    contents: { parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> };
    systemInstruction: string;
    responseSchema: Record<string, unknown>;
  },
) {
  return await generateWithRetry(() =>
    ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: params.contents,
      config: {
        systemInstruction: params.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
      },
    }),
  );
}

/**
 * Trims black letterbox borders (common in portrait phone screenshots of square/landscape tables)
 * and outputs a compact high-quality JPEG so vision calls stay fast.
 */
async function trimAndSharpenImage(
  base64Data: string,
  mimeType: string,
): Promise<{ data: string; mimeType: string; width: number; height: number }> {
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'capsa-trim-'));
  const srcPath = path.join(tmpDir, `src.${ext}`);
  const outPath = path.join(tmpDir, 'trimmed.jpg');

  try {
    await fs.writeFile(srcPath, Buffer.from(base64Data, 'base64'));
    await execFileAsync('convert', [
      srcPath,
      '-fuzz',
      '6%',
      '-trim',
      '+repage',
      '-quality',
      '90',
      outPath,
    ]);
    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', outPath]);
    const [wStr, hStr] = stdout.trim().split(/\s+/);
    const width = Number(wStr) || 0;
    const height = Number(hStr) || 0;
    if (width >= 200 && height >= 200) {
      const buf = await fs.readFile(outPath);
      return { data: buf.toString('base64'), mimeType: 'image/jpeg', width, height };
    }
  } catch {
    // Graceful fallback if ImageMagick isn't present
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  return { data: base64Data, mimeType, width: 0, height: 0 };
}

/**
 * Generates zoomed 2x overlapping crops for multi-player table screenshots
 * (supports both 4-seat landscape PKV/IDNPoker AND 3-seat portrait/square Classic Blue Capsa).
 */
async function buildTableSeatCrops(
  base64Data: string,
  mimeType: string,
): Promise<Array<{ label: string; mimeType: string; data: string }>> {
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'capsa-scan-'));
  const srcPath = path.join(tmpDir, `src.${ext}`);

  try {
    await fs.writeFile(srcPath, Buffer.from(base64Data, 'base64'));
    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', srcPath]);
    const [wStr, hStr] = stdout.trim().split(/\s+/);
    const w = Number(wStr);
    const h = Number(hStr);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 300 || h < 220) {
      return [];
    }

    const aspect = w / h;
    // Landscape (PKV/IDNPoker 4-seat) vs Square/Portrait (Classic Blue-Table Capsa 3-4 seats)
    const regions =
      aspect >= 1.35
        ? [
            { label: 'Zoom Kursi Kiri (left)', x: 0.12, y: 0.18, cw: 0.30, ch: 0.48 },
            { label: 'Zoom Kursi Atas (top)', x: 0.35, y: 0.01, cw: 0.32, ch: 0.42 },
            { label: 'Zoom Kursi Bawah (bottom)', x: 0.35, y: 0.44, cw: 0.32, ch: 0.46 },
            { label: 'Zoom Kursi Kanan (right)', x: 0.58, y: 0.18, cw: 0.32, ch: 0.48 },
          ]
        : [
            { label: 'Zoom Kursi Atas (top)', x: 0.20, y: 0.12, cw: 0.60, ch: 0.42 },
            { label: 'Zoom Kursi Kiri-Bawah (left)', x: 0.02, y: 0.48, cw: 0.48, ch: 0.44 },
            { label: 'Zoom Kursi Kanan-Bawah (right)', x: 0.50, y: 0.48, cw: 0.48, ch: 0.44 },
          ];

    const results: Array<{ label: string; mimeType: string; data: string }> = [];
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      const cw = Math.round(w * r.cw);
      const ch = Math.round(h * r.ch);
      const cx = Math.round(w * r.x);
      const cy = Math.round(h * r.y);
      const outPath = path.join(tmpDir, `crop_${i}.png`);

      await execFileAsync('convert', [
        srcPath,
        '-crop',
        `${cw}x${ch}+${cx}+${cy}`,
        '+repage',
        '-filter',
        'Mitchell',
        '-resize',
        '250%',
        outPath,
      ]);

      const buf = await fs.readFile(outPath);
      results.push({
        label: r.label,
        mimeType: 'image/png',
        data: buf.toString('base64'),
      });
    }
    return results;
  } catch {
    return [];
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Generates 2 overlapping 1.4x zoomed JPEG crops of the IDNPoker 13-card bottom tray
 * on landscape phone screenshots (e.g. 1600x720, 20:9) so tiny corner pips (♠ vs ♣ on K/Q/J)
 * are razor-sharp while keeping payload tiny (~70 KB total) for ~2-3s scanning.
 */
async function buildIdnBottomTrayCrops(
  base64Data: string,
  mimeType: string,
): Promise<Array<{ label: string; mimeType: string; data: string }>> {
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'capsa-idn-tray-'));
  const srcPath = path.join(tmpDir, `src.${ext}`);

  try {
    await fs.writeFile(srcPath, Buffer.from(base64Data, 'base64'));
    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', srcPath]);
    const [wStr, hStr] = stdout.trim().split(/\s+/);
    const w = Number(wStr);
    const h = Number(hStr);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 500 || h < 240) {
      return [];
    }

    const aspect = w / h;
    if (aspect < 1.65) {
      return [];
    }

    const strips = [
      { label: 'Zoom Tray Bawah Kiri (kartu 1–7)', x: 0.115, y: 0.77, cw: 0.455, ch: 0.215 },
      { label: 'Zoom Tray Bawah Kanan (kartu 7–13)', x: 0.475, y: 0.77, cw: 0.425, ch: 0.215 },
    ];

    const out: Array<{ label: string; mimeType: string; data: string }> = [];
    for (let i = 0; i < strips.length; i++) {
      const r = strips[i];
      const cw = Math.round(w * r.cw);
      const ch = Math.round(h * r.ch);
      const cx = Math.round(w * r.x);
      const cy = Math.round(h * r.y);
      const outPath = path.join(tmpDir, `tray_${i}.jpg`);

      await execFileAsync('convert', [
        srcPath,
        '-crop',
        `${cw}x${ch}+${cx}+${cy}`,
        '+repage',
        '-filter',
        'Mitchell',
        '-resize',
        '140%',
        '-quality',
        '90',
        outPath,
      ]);

      const buf = await fs.readFile(outPath);
      out.push({
        label: r.label,
        mimeType: 'image/jpeg',
        data: buf.toString('base64'),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Generates a zoomed 1.6x JPEG crop of the IDNPoker center 3-5-5 glass card box
 * (when the player has already placed their 13 cards inside the box, like WA0005/WA0006)
 * so tiny corner pips (♠ vs ♣ on K/Q/J) read 13/13 cleanly in ~3 seconds.
 */
async function buildIdnCenterBoardCrop(
  base64Data: string,
  mimeType: string,
): Promise<{ label: string; mimeType: string; data: string } | null> {
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'capsa-idn-box-'));
  const srcPath = path.join(tmpDir, `src.${ext}`);
  const outPath = path.join(tmpDir, 'box.jpg');

  try {
    await fs.writeFile(srcPath, Buffer.from(base64Data, 'base64'));
    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', srcPath]);
    const [wStr, hStr] = stdout.trim().split(/\s+/);
    const w = Number(wStr);
    const h = Number(hStr);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 500 || h < 240 || w / h < 1.65) {
      return null;
    }

    const cw = Math.round(w * 0.34);
    const ch = Math.round(h * 0.56);
    const cx = Math.round(w * 0.33);
    const cy = Math.round(h * 0.14);

    await execFileAsync('convert', [
      srcPath,
      '-crop',
      `${cw}x${ch}+${cx}+${cy}`,
      '+repage',
      '-filter',
      'Mitchell',
      '-resize',
      '160%',
      '-quality',
      '92',
      outPath,
    ]);

    const buf = await fs.readFile(outPath);
    return {
      label: 'Zoom Kotak 3-5-5 Tengah IDNPoker',
      mimeType: 'image/jpeg',
      data: buf.toString('base64'),
    };
  } catch {
    return null;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

const CAPSA_DECK_VISUAL_GUIDE = `Kamu adalah scanner kartu remi Capsa Susun ultra-cepat dan presisi tinggi untuk:
A) PKV Games & IDNPoker (meja ungu/hijau, pita label hijau/biru/ungu di bawah kartu, indeks kiri-atas + pip besar tengah-kanan), DAN
B) Capsa Susun Klasik Meja Biru (kartu putih cerah bertumpuk rapat vertikal & horizontal, angka ramping tinggi, lambang kembang kecil tepat di bawah angka pada pojok kiri-atas, kartu J/Q/K bergambar tokoh klasik, kartu 2–10 menunjukkan titik kembang di badan kartu).

ATURAN PEMBACAAN PRESISI:
1. Format kode kartu WAJIB: "<RANK><SUIT>":
   - RANK: A, K, Q, J, 10, 9, 8, 7, 6, 5, 4, 3, 2 (pakai "10", JANGAN "T").
   - SUIT: S (Sekop ♠), H (Hati ♥), C (Keriting ♣), D (Wajik ♦).
2. CEK WARNA KEMBANG MUTLAK DULU:
   - MERAH / MERAH TUA = mutlak H (♥) atau D (♦). DILARANG mengubah kartu merah menjadi S/C!
   - HITAM PEKAT (atau hijau tua di tema 4-warna) = mutlak S (♠) atau C (♣). DILARANG mengubah kartu hitam menjadi H/D!
3. MEMBEDAKAN KEMBANG SAMA WARNA (TELITI PIP BESAR + POJOK KIRI-ATAS):
   - S (♠ Sekop) vs C (♣ Keriting):
     * ♠ Sekop: ujung atas 1 puncak lancip seperti mata tombak, bagian bawah lebar membulat tanpa 3 bulatan terpisah.
     * ♣ Keriting: 3 bulatan semanggi terpisah jelas (kiri, atas, kanan) dengan pinggang menyempit di bawah sebelum tangkai.
   - H (♥ Hati) vs D (♦ Wajik):
     * ♥ Hati: dua lengkungan bulat terpisah di puncak atas (lekukan huruf M), meruncing ke bawah.
     * ♦ Wajik: 1 sudut lancip di atas dan 4 sisi lurus belah ketupat.
   - KHUSUS KARTU MEJA BIRU KLASIK (2–10): selain ikon kecil di bawah angka pojok kiri-atas, periksa juga deretan pip besar di sisi kiri badan kartu yang terbuka (kolom pip merah ♦ berbentuk belah ketupat tajam; ♥ berbentuk dua lengkungan atas).
4. MEMBEDAKAN ANGKA/HURUF MIRIP PADA KARTU TUMPUK RAPAT:
   - 10: dua digit sempit "1" dan "0" bersebelahan.
   - 6 vs 9: bulatan 6 di BAWAH; bulatan 9 di ATAS.
   - J / Q / K: fokus 100% pada ikon kembang kecil tepat di bawah huruf pojok kiri-atas (JANGAN menebak kembang dari warna baju tokoh).
   - 2 vs 3 vs 5 vs 8: periksa ujung kiri angka pada strip kiri kartu yang terbuka.
5. VERIFIKASI JUMLAH & KOMBINASI:
   - Setiap tangan Capsa Susun terdiri dari 13 kartu (3 Atas + 5 Tengah + 5 Bawah), TANPA duplikat.
   - Jika ada pita teks PKV ("One Pair", "Three of a kind", "Straight", "Full House"), cocokkan dengan angka kartu.
   - Pada meja tanpa pita teks (Meja Biru klasik), hitung tepat 3 kartu di baris atas, 5 di tengah, dan 5 di bawah dari kiri ke kanan.
6. KHUSUS IDNPOKER LAYAR PENUH (13 KARTU BERDERET DI BAWAH):
   - Jika tersedia gambar perbesaran "Zoom Tray Bawah Kiri (kartu 1–7)" dan "Zoom Tray Bawah Kanan (kartu 7–13)", WAJIB baca berurutan dari kiri ke kanan (kartu ke-7 muncul di kedua gambar sebagai jangkar tumpang-tindih — JANGAN dihitung dua kali!).
   - Untuk kartu J, Q, K IDNPoker, periksa ikon kembang kecil hitam/merah tepat di bawah huruf pojok kiri-atas (JANGAN tertukar ♠ dengan ♣!).
   - Pada kartu angka IDNPoker (2–10), cocokkan pip kecil di bawah angka pojok kiri-atas dengan pip besar di tengah kartu (sekop ♠ 1 puncak lancip; keriting ♣ 3 bulatan semanggi; hati ♥ 2 lengkungan; wajik ♦ belah ketupat).`;

export interface SingleScanResponse {
  mode: 'single';
  platformGuess: string;
  cards: string[];
  arrangement: CapsaArrangement | null;
  uncertainCards: string[];
  notes: string;
}

export interface TableSeatScan {
  seatPosition: 'bottom' | 'left' | 'top' | 'right';
  suggestedSeat: 1 | 2 | 3 | 4;
  playerName: string;
  cards: string[];
  arrangement: CapsaArrangement | null;
  uncertainCards: string[];
}

export interface TableScanResponse {
  mode: 'table';
  platformGuess: string;
  seats: TableSeatScan[];
  notes: string;
}

export async function scanSingleHandFromImage(
  base64Data: string,
  mimeType: string,
  excludedCards: string[] = [],
  options?: { retryAttempt?: number; previousCards?: string[]; platformHint?: 'auto' | 'pkv' | 'idn' },
): Promise<SingleScanResponse> {
  const ai = getAiClient();
  const trimmed = await trimAndSharpenImage(base64Data, mimeType);
  const retryAttempt = options?.retryAttempt ?? 0;
  const prev = options?.previousCards ?? [];
  const platformNote =
    options?.platformHint === 'pkv'
      ? '\nFokus tampilan: PKV Games.'
      : options?.platformHint === 'idn'
        ? '\nFokus tampilan: IDNPoker.'
        : '';

  const exclusionHint =
    excludedCards.length > 0
      ? `\nCatatan dek: Kartu berikut sudah terpakai HP lain di kamar ini: ${excludedCards.join(', ')}.`
      : '';

  const retryHint =
    retryAttempt > 0 && prev.length > 0 && prev.length < 13
      ? `\nPERCOBAAN ULANG (${retryAttempt + 1}): Scan sebelumnya baru menemukan ${prev.length}/13 kartu (${prev.join(', ')}). Periksa lebih teliti kartu-kartu yang tumpang tindih di sela kiri/kanan agar genap 13 kartu yang benar.`
      : '';

  const dedupeNormalize = (list: unknown, maxLen: number): string[] => {
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const norm = normalizeCardCode(String(item));
      if (norm && !seen.has(norm) && out.length < maxLen) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  };

  const singleSchema = {
    type: Type.OBJECT,
    properties: {
      platformGuess: {
        type: Type.STRING,
        description: 'Nama tampilan: PKV Games, IDNPoker, Capsa Meja Biru, atau Lainnya.',
      },
      front: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '3 kartu baris atas/kepala jika tersusun 3-5-5, atau [].',
      },
      middle: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '5 kartu baris tengah/badan jika tersusun 3-5-5, atau [].',
      },
      back: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '5 kartu baris bawah/kaki jika tersusun 3-5-5, atau [].',
      },
      allCards: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Semua 13 kartu tangan pemain (contoh: AS, 10H, KD, 7C).',
      },
      uncertainCards: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Kartu dari allCards yang buram/agak samar.',
      },
      notes: {
        type: Type.STRING,
        description: 'Catatan singkat kondisi foto.',
      },
    },
    required: ['platformGuess', 'front', 'middle', 'back', 'allCards', 'uncertainCards', 'notes'],
  };

  const shouldZoomIdnTray =
    !options?.platformHint || options.platformHint === 'idn' || options.platformHint === 'auto';
  const idnTrayCrops = shouldZoomIdnTray
    ? await buildIdnBottomTrayCrops(trimmed.data, trimmed.mimeType)
    : [];

  // Ultra-fast IDNPoker bottom-tray pass (~2–3 seconds) using 2 lightweight zoomed JPEG strips
  if (idnTrayCrops.length === 2 && retryAttempt === 0) {
    try {
      const trayParts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
        { text: `${idnTrayCrops[0].label}:` },
        { inlineData: { mimeType: idnTrayCrops[0].mimeType, data: idnTrayCrops[0].data } },
        { text: `${idnTrayCrops[1].label}:` },
        { inlineData: { mimeType: idnTrayCrops[1].mimeType, data: idnTrayCrops[1].data } },
        {
          text: `Baca tepat 13 kartu unik berurutan dari kiri ke kanan dari deret bawah IDNPoker ini (format AS, 10H, KD, 7C).${exclusionHint}
- Kartu ke-7 muncul di kedua gambar sebagai jangkar tumpang-tindih (JANGAN dihitung 2 kali).
- Teliti ikon kembang kecil di bawah huruf J/Q/K dan angka (♠ sekop 1 puncak lancip vs ♣ keriting 3 bulatan semanggi; ♥ hati 2 lengkungan vs ♦ wajik lancip).
- Jika di tray ini tidak terlihat 13 kartu putih (misal kartu sudah dipindah ke kotak tengah), kembalikan allCards sesuai yang terlihat saja.`,
        },
      ];
      const trayRes = await generateFastVisionJson(ai, {
        contents: { parts: trayParts },
        systemInstruction: CAPSA_DECK_VISUAL_GUIDE,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            allCards: { type: Type.ARRAY, items: { type: Type.STRING } },
            uncertainCards: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['allCards', 'uncertainCards'],
        },
      });
      const trayParsed = JSON.parse((trayRes.text ?? '{}').trim()) as {
        allCards?: string[];
        uncertainCards?: string[];
      };
      const trayCards = dedupeNormalize(trayParsed.allCards, 13);
      if (trayCards.length === 13) {
        const traySet = new Set(trayCards);
        return {
          mode: 'single',
          platformGuess: 'IDNPoker',
          cards: trayCards,
          arrangement: null,
          uncertainCards: dedupeNormalize(trayParsed.uncertainCards, 13).filter((c) => traySet.has(c)),
          notes: 'IDNPoker Tray Cepat (13/13)',
        };
      }
    } catch {
      // Fall through cleanly to full-frame scan below
    }
  }

  // When the bottom tray doesn't contain 13 cards, try zoomed IDNPoker center 3-5-5 box (~3s)
  const idnCenterBox = shouldZoomIdnTray
    ? await buildIdnCenterBoardCrop(trimmed.data, trimmed.mimeType)
    : null;

  if (idnCenterBox && retryAttempt === 0) {
    try {
      const boxParts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
        { text: `${idnCenterBox.label}:` },
        { inlineData: { mimeType: idnCenterBox.mimeType, data: idnCenterBox.data } },
        {
          text: `Baca kotak 3-5-5 IDNPoker ini baris demi baris dari kiri ke kanan (format AS, 10H, KD, 7C):${exclusionHint}
- Baris Atas (front): tepat 3 kartu (rata kiri).
- Baris Tengah (middle): tepat 5 kartu.
- Baris Bawah (back): tepat 5 kartu.
- WAJIB TELITI ikon kembang kecil hitam tepat di bawah huruf J/Q/K dan angka!
  * ♠ Sekop: 1 puncak lancip atas, dasar lebar bulat.
  * ♣ Keriting: 3 bulatan semanggi terpisah jelas.
- Pastikan TIDAK ADA kartu kembar/duplikat di antara 13 kartu (setiap K/Q/J/A punya kembang berbeda).`,
        },
      ];
      const boxRes = await generateFastVisionJson(ai, {
        contents: { parts: boxParts },
        systemInstruction: CAPSA_DECK_VISUAL_GUIDE,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            front: { type: Type.ARRAY, items: { type: Type.STRING } },
            middle: { type: Type.ARRAY, items: { type: Type.STRING } },
            back: { type: Type.ARRAY, items: { type: Type.STRING } },
            uncertainCards: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['front', 'middle', 'back', 'uncertainCards'],
        },
      });
      const bp = JSON.parse((boxRes.text ?? '{}').trim()) as {
        front?: string[];
        middle?: string[];
        back?: string[];
        uncertainCards?: string[];
      };
      const f = dedupeNormalize(bp.front, 3);
      const m = dedupeNormalize(bp.middle, 5);
      const b = dedupeNormalize(bp.back, 5);
      const boxSet = new Set<string>();
      const boxCards: string[] = [];
      for (const c of [...f, ...m, ...b]) {
        if (!boxSet.has(c) && boxCards.length < 13) {
          boxSet.add(c);
          boxCards.push(c);
        }
      }
      if (boxCards.length === 13 && f.length === 3 && m.length === 5 && b.length === 5) {
        return {
          mode: 'single',
          platformGuess: 'IDNPoker',
          cards: boxCards,
          arrangement: { front: f, middle: m, back: b },
          uncertainCards: dedupeNormalize(bp.uncertainCards, 13).filter((c) => boxSet.has(c)),
          notes: 'IDNPoker Kotak 3-5-5 Cepat (13/13)',
        };
      }
    } catch {
      // Fall through cleanly to full-frame scan below
    }
  }

  const trayNote =
    idnTrayCrops.length > 0
      ? '\n- Gambar tambahan berisi perbesaran deret 13 kartu bawah atau kotak 3-5-5 tengah IDNPoker. Gunakan gambar perbesaran itu untuk memverifikasi angka dan ikon kembang kecil (terutama ♠ vs ♣ pada J/Q/K) hingga genap 13 kartu unik.'
      : '';

  const prompt = `Baca seluruh 13 kartu pemain utama dari gambar Capsa Susun (PKV Games / IDNPoker / Meja Biru) ini.${platformNote}${exclusionHint}${retryHint}

Instruksi:
- Jika gambar menampilkan beberapa kursi, fokus pada kursi utama (posisi bawah atau kiri-bawah yang paling jelas) atau jika sudah di-crop ke 1 tangan, baca seluruh 13 kartu dari kiri ke kanan.${trayNote}
- Jika tersusun 3 baris (Atas 3, Tengah 5, Bawah 5), isi front (3), middle (5), back (5) dan allCards (13). Jika kipas belum disusun, biarkan front/middle/back [] dan isi allCards.`;

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
    {
      inlineData: {
        mimeType: trimmed.mimeType,
        data: trimmed.data,
      },
    },
  ];
  if (idnCenterBox) {
    parts.push({ text: `${idnCenterBox.label}:` });
    parts.push({
      inlineData: {
        mimeType: idnCenterBox.mimeType,
        data: idnCenterBox.data,
      },
    });
  }
  for (const crop of idnTrayCrops) {
    parts.push({ text: `${crop.label}:` });
    parts.push({
      inlineData: {
        mimeType: crop.mimeType,
        data: crop.data,
      },
    });
  }
  parts.push({ text: prompt });

  // Fast flash-lite on Pass 1 so scans stay crisp within the 45s game timer; hydrogen on retry
  const response =
    retryAttempt === 0
      ? await generateFastVisionJson(ai, {
          contents: { parts },
          systemInstruction: CAPSA_DECK_VISUAL_GUIDE,
          responseSchema: singleSchema,
        })
      : await generateVisionJson(ai, {
          contents: { parts },
          systemInstruction: CAPSA_DECK_VISUAL_GUIDE,
          thinkingLevel: ThinkingLevel.LOW,
          responseSchema: singleSchema,
        });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    platformGuess?: string;
    front?: string[];
    middle?: string[];
    back?: string[];
    allCards?: string[];
    uncertainCards?: string[];
    notes?: string;
  };

  const front = dedupeNormalize(parsed.front, 3);
  const middle = dedupeNormalize(parsed.middle, 5);
  const back = dedupeNormalize(parsed.back, 5);

  const combined = new Set<string>();
  const cards: string[] = [];
  for (const c of [...front, ...middle, ...back, ...dedupeNormalize(parsed.allCards, 13)]) {
    if (!combined.has(c) && cards.length < 13) {
      combined.add(c);
      cards.push(c);
    }
  }

  const hasValidRows = front.length === 3 && middle.length === 5 && back.length === 5;
  const arrangement: CapsaArrangement | null = hasValidRows ? { front, middle, back } : null;
  const uncertainCards = dedupeNormalize(parsed.uncertainCards, 13).filter((c) => combined.has(c));

  return {
    mode: 'single',
    platformGuess: parsed.platformGuess || 'PKV / Capsa Susun',
    cards,
    arrangement,
    uncertainCards,
    notes: parsed.notes || '',
  };
}

export async function scanFullTableFromImage(
  base64Data: string,
  mimeType: string,
  platformHint: 'auto' | 'pkv' | 'idn' = 'auto',
): Promise<TableScanResponse> {
  const ai = getAiClient();
  const trimmed = await trimAndSharpenImage(base64Data, mimeType);
  const zoomedCrops = await buildTableSeatCrops(trimmed.data, trimmed.mimeType);
  const platformFocus =
    platformHint === 'pkv'
      ? 'Fokus meja PKV Games.'
      : platformHint === 'idn'
        ? 'Fokus meja IDNPoker.'
        : 'Mendukung PKV Games, IDNPoker, maupun Meja Biru Klasik.';

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
    {
      inlineData: {
        mimeType: trimmed.mimeType,
        data: trimmed.data,
      },
    },
  ];

  for (const crop of zoomedCrops) {
    parts.push({ text: `Perbesaran 2x untuk ${crop.label}:` });
    parts.push({
      inlineData: {
        mimeType: crop.mimeType,
        data: crop.data,
      },
    });
  }

  const prompt = `Baca seluruh kartu terbuka dari meja Capsa Susun (3 atau 4 pemain) pada gambar ini (${platformFocus}).
Gambar pertama adalah meja penuh; gambar-gambar berikutnya adalah perbesaran 2x tiap area kursi.

Petakan kursi yang terlihat (untuk meja 3 pemain: isi posisi atas + kiri + kanan atau bawah):
- "bottom" (Kursi Bawah-Tengah -> suggestedSeat: 1)
- "left" (Kursi Kiri atau Kiri-Bawah -> suggestedSeat: 1 atau 2; jika ada 4 pemain: left=2, bottom=1; jika hanya 3 pemain tanpa bottom-tengah: top=3, left=1, right=2)
- "top" (Kursi Atas -> suggestedSeat: 3)
- "right" (Kursi Kanan atau Kanan-Bawah -> suggestedSeat: 2 atau 4)

Untuk setiap kursi yang kartunya terbuka:
1. Baca username pemain di dekat kotaknya (misal View7126, Surgery3807, inter2026, P30960867).
2. Baca tepat 3 kartu Atas (front), 5 kartu Tengah (middle), 5 kartu Bawah (back) dari kiri ke kanan menggunakan gambar perbesaran 2x.
3. Pastikan warna merah (H/D) vs hitam (S/C) 100% sesuai sudut kiri-atas kartu, dan tidak ada duplikat di seluruh meja!`;

  parts.push({ text: prompt });

  const response = await generateVisionJson(ai, {
    contents: { parts },
    systemInstruction: CAPSA_DECK_VISUAL_GUIDE,
    thinkingLevel: ThinkingLevel.MEDIUM,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        platformGuess: { type: Type.STRING },
        seats: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              seatPosition: {
                type: Type.STRING,
                description: 'Salah satu dari: bottom, left, top, right',
              },
              playerName: {
                type: Type.STRING,
                description: 'Username pemain di dekat kotak kartu.',
              },
              front: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 kartu baris atas (kepala).',
              },
              middle: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '5 kartu baris tengah (badan).',
              },
              back: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '5 kartu baris bawah (kaki).',
              },
              uncertainCards: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['seatPosition', 'front', 'middle', 'back'],
          },
        },
        notes: { type: Type.STRING },
      },
      required: ['platformGuess', 'seats', 'notes'],
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    platformGuess?: string;
    seats?: Array<{
      seatPosition?: string;
      playerName?: string;
      front?: string[];
      middle?: string[];
      back?: string[];
      uncertainCards?: string[];
    }>;
    notes?: string;
  };

  const seatPositions = (parsed.seats ?? []).map((s) => (s.seatPosition ?? '').toLowerCase());
  const isThreeSeatLayout = !seatPositions.includes('bottom') && seatPositions.length <= 3;

  // For 3-player Beta tables (left, right, top), map directly to Beta P1, P2, P3
  const posToSeat: Record<string, 1 | 2 | 3 | 4> = isThreeSeatLayout
    ? { left: 1, right: 2, top: 3, bottom: 1 }
    : { bottom: 1, left: 2, top: 3, right: 4 };

  const globalUsed = new Set<string>();
  const collisions: string[] = [];
  const seats: TableSeatScan[] = [];

  for (const s of parsed.seats ?? []) {
    const pos = (s.seatPosition ?? '').toLowerCase() as 'bottom' | 'left' | 'top' | 'right';
    const suggestedSeat = posToSeat[pos];
    if (!suggestedSeat) continue;

    const cleanList = (arr: unknown, maxLen: number): string[] => {
      if (!Array.isArray(arr)) return [];
      const out: string[] = [];
      for (const raw of arr) {
        const norm = normalizeCardCode(String(raw));
        if (!norm) continue;
        if (globalUsed.has(norm)) {
          collisions.push(`${norm} (P${suggestedSeat})`);
          continue;
        }
        if (out.length < maxLen) {
          globalUsed.add(norm);
          out.push(norm);
        }
      }
      return out;
    };

    const front = cleanList(s.front, 3);
    const middle = cleanList(s.middle, 5);
    const back = cleanList(s.back, 5);
    const cards = [...front, ...middle, ...back];
    const hasRows = front.length === 3 && middle.length === 5 && back.length === 5;

    const uncertainCards = Array.isArray(s.uncertainCards)
      ? s.uncertainCards
          .map((c) => normalizeCardCode(String(c)))
          .filter((c): c is string => Boolean(c && cards.includes(c)))
      : [];

    seats.push({
      seatPosition: pos,
      suggestedSeat,
      playerName: (s.playerName ?? '').trim().slice(0, 16) || `P${suggestedSeat}`,
      cards,
      arrangement: hasRows ? { front, middle, back } : null,
      uncertainCards,
    });
  }

  let notes = parsed.notes || '';
  if (collisions.length > 0) {
    notes = `${notes ? notes + ' ' : ''}Duplikat dilewati: ${collisions.join(', ')}.`;
  }

  return {
    mode: 'table',
    platformGuess: parsed.platformGuess || 'Capsa Susun',
    seats,
    notes,
  };
}
