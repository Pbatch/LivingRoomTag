import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildInviteUrl,
  clearSavedPlayerName,
  generateRoomCode,
  getRoomCodeFromUrl,
  loadSavedPlayerName,
  normalizeRoomCode,
  savePlayerName,
  setRoomCodeInUrl,
} from './roomUrl';

function createWindowMock(initialHref = 'https://example.com/game/') {
  const url = new URL(initialHref);
  const storage = new Map<string, string>();
  const replaceState = vi.fn((_data: unknown, _unused: string, nextUrl?: string | URL | null) => {
    if (nextUrl) {
      const updated = new URL(String(nextUrl), url.origin);
      url.href = updated.href;
    }
  });

  const windowMock = {
    crypto: {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i += 1) {
          arr[i] = i * 7 + 3;
        }
        return arr;
      },
    },
    location: {
      get origin() {
        return url.origin;
      },
      get href() {
        return url.href;
      },
      get search() {
        return url.search;
      },
    },
    history: {
      replaceState,
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  };

  return { windowMock, storage, replaceState };
}

describe('roomUrl', () => {
  beforeEach(() => {
    const { windowMock } = createWindowMock();
    vi.stubGlobal('window', windowMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('generates a 6-character code from the unambiguous alphabet', () => {
    const code = generateRoomCode();
    expect(code).toHaveLength(6);
    expect(code).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/);
  });

  it('normalizes raw room codes and rejects invalid lengths', () => {
    expect(normalizeRoomCode('  AbC-123  ')).toBe('abc-123');
    expect(normalizeRoomCode('room_42!!')).toBe('room_42');
    expect(normalizeRoomCode('   ')).toBeNull();
    expect(normalizeRoomCode('ab')).toBeNull();
    expect(normalizeRoomCode('a'.repeat(33))).toBeNull();
  });

  it('extracts and sanitizes room codes pasted as full invite URLs or query strings', () => {
    expect(normalizeRoomCode('https://example.com/LivingRoomTag/?room=XyZ987&foo=1')).toBe(
      'xyz987',
    );
    expect(normalizeRoomCode('?room=My_Room')).toBe('my_room');
  });

  it('reads, builds, and updates the room query parameter in window.location', () => {
    const { windowMock, replaceState } = createWindowMock(
      'https://example.com/game/?room=K9P4M2&debug=1',
    );
    vi.stubGlobal('window', windowMock);

    expect(getRoomCodeFromUrl()).toBe('k9p4m2');
    expect(buildInviteUrl('new999')).toBe('https://example.com/game/?room=new999&debug=1');

    setRoomCodeInUrl('abc123');
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      'https://example.com/game/?room=abc123&debug=1',
    );

    setRoomCodeInUrl(null);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', 'https://example.com/game/?debug=1');
    expect(getRoomCodeFromUrl()).toBeNull();
  });

  it('saves, trims, truncates, loads, and clears player names in localStorage', () => {
    expect(loadSavedPlayerName()).toBeNull();

    savePlayerName('  Chameleon Player With A Very Long Name  ');
    expect(loadSavedPlayerName()).toBe('Chameleon Player W');

    savePlayerName('   ');
    expect(loadSavedPlayerName()).toBeNull();

    savePlayerName('Sprout');
    expect(loadSavedPlayerName()).toBe('Sprout');

    clearSavedPlayerName();
    expect(loadSavedPlayerName()).toBeNull();
  });

  it('ignores localStorage errors gracefully', () => {
    const { windowMock } = createWindowMock();
    windowMock.localStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    vi.stubGlobal('window', windowMock);

    expect(() => savePlayerName('Sprout')).not.toThrow();
    expect(loadSavedPlayerName()).toBeNull();
    expect(() => clearSavedPlayerName()).not.toThrow();
  });
});
