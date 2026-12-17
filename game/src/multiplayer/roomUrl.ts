const ROOM_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const ROOM_CODE_LENGTH = 6;
const NAME_STORAGE_KEY = 'living-room-explorer:player-name';

const DEFAULT_PLANT_NAMES = [
  'Sprout',
  'Fern',
  'Moss',
  'Petal',
  'Clover',
  'Sage',
  'Bloom',
  'Twig',
  'Basil',
  'Ivy',
];

export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  window.crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Support pasting a full invite URL as well as a raw room code
  try {
    if (trimmed.includes('://') || trimmed.includes('?')) {
      const parsed = new URL(trimmed, window.location.origin);
      const fromParam = parsed.searchParams.get('room');
      if (fromParam) {
        return sanitizeRoomCode(fromParam);
      }
    }
  } catch {
    // Fall through to raw code sanitization
  }

  return sanitizeRoomCode(trimmed);
}

function sanitizeRoomCode(value: string): string | null {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '');
  if (cleaned.length < 3 || cleaned.length > 32) {
    return null;
  }
  return cleaned;
}

export function getRoomCodeFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  return raw ? sanitizeRoomCode(raw) : null;
}

export function buildInviteUrl(roomCode: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export function setRoomCodeInUrl(roomCode: string | null): void {
  const url = new URL(window.location.href);
  if (roomCode) {
    url.searchParams.set('room', roomCode);
  } else {
    url.searchParams.delete('room');
  }
  window.history.replaceState(null, '', url.toString());
}

export function loadOrCreatePlayerName(): string {
  try {
    const saved = window.localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim().slice(0, 18);
    }
  } catch {
    // Ignore storage access errors in private browsing
  }

  const index = Math.floor(Math.random() * DEFAULT_PLANT_NAMES.length);
  const generated = DEFAULT_PLANT_NAMES[index] ?? 'Sprout';
  savePlayerName(generated);
  return generated;
}

export function savePlayerName(name: string): void {
  try {
    window.localStorage.setItem(NAME_STORAGE_KEY, name.trim().slice(0, 18));
  } catch {
    // Ignore storage access errors
  }
}
