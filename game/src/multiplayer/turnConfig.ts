/**
 * TURN relay servers for players whose networks block direct WebRTC connections
 * (symmetric NAT, CGNAT on mobile data, strict corporate/school firewalls).
 *
 * Configured at build time via Vite env vars (see README "Multiplayer TURN relay"):
 *   VITE_TURN_URLS        comma-separated, e.g. "turn:host:80,turns:host:443?transport=tcp"
 *   VITE_TURN_USERNAME
 *   VITE_TURN_CREDENTIAL
 *
 * The values ship inside the public bundle, so use a provider/plan with a usage cap.
 */
export interface TurnServer {
  urls: string[];
  username?: string;
  credential?: string;
}

function readTurnConfig(): TurnServer[] {
  const urls = (import.meta.env.VITE_TURN_URLS ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u));
  if (urls.length === 0) return [];
  return [
    {
      urls,
      username: import.meta.env.VITE_TURN_USERNAME || undefined,
      credential: import.meta.env.VITE_TURN_CREDENTIAL || undefined,
    },
  ];
}

export const TURN_CONFIG: TurnServer[] = readTurnConfig();
export const TURN_CONFIGURED = TURN_CONFIG.length > 0;
