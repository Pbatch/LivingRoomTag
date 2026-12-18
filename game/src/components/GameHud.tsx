import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { InteractPrompt } from '../interactions/interactables';
import { buildInviteUrl } from '../multiplayer/roomUrl';
import type { MultiplayerController } from '../multiplayer/useMultiplayerRoom';
import {
  computeLiveTimes,
  HIDE_DURATION_SECONDS,
  STARTING_SECONDS,
  type TagGameState,
  type TagRole,
  TOTAL_POOL_SECONDS,
} from '../tag/tagGame';
import { defaultNameForCharacter, otherCharacterId } from './PlantCharacter';

export interface TagHudInfo {
  tagGame: TagGameState;
  phaseStartedAt: number;
  localRole: TagRole | null;
  chaserName: string;
  hiderName: string;
  winnerName: string;
  localWon: boolean;
  replayPlaying: boolean;
  onPlayAgain: () => void;
  onWatchReplay: () => void;
}

function formatClock(seconds: number): string {
  const clamped = Math.max(0, seconds);
  return `${Math.ceil(clamped)}s`;
}

export interface GameHudProps {
  interactPrompt: InteractPrompt | null;
  /** Inside a drawer that is shut (sofa or coffee table). */
  isShutIn: boolean;
  /** Carrying a scoop of birdseed (shown in the inventory). */
  hasBirdseed: boolean;
  multiplayer: MultiplayerController;
  tagHud: TagHudInfo;
  botMode: boolean;
  onStartBotMode: () => void;
  onExitBotMode: () => void;
}

export function GameHud({
  interactPrompt,
  isShutIn,
  hasBirdseed,
  multiplayer,
  tagHud,
  botMode,
  onStartBotMode,
  onExitBotMode,
}: GameHudProps) {
  const [copied, setCopied] = useState(false);
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(multiplayer.playerName);
  const [nowMs, setNowMs] = useState(() => performance.now());
  const copyTimerRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const joinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setNameDraft(multiplayer.playerName);
  }, [multiplayer.playerName]);

  useEffect(() => {
    if (isEditingName) {
      nameInputRef.current?.focus();
    }
  }, [isEditingName]);

  useEffect(() => {
    if (showJoinInput) {
      joinInputRef.current?.focus();
    }
  }, [showJoinInput]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const triggerCopiedBadge = () => {
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2200);
  };

  const copyLinkToClipboard = (url: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(url)
        .then(() => {
          triggerCopiedBadge();
        })
        .catch(() => {
          window.prompt('Copy invite link:', url);
        });
    } else {
      window.prompt('Copy invite link:', url);
    }
  };

  const handleInviteClick = () => {
    const code = multiplayer.createRoom();
    const url = buildInviteUrl(code);
    setShowJoinInput(false);
    copyLinkToClipboard(url);
  };

  const handleCopyClick = () => {
    if (!multiplayer.inviteUrl) return;
    copyLinkToClipboard(multiplayer.inviteUrl);
  };

  const handleJoinSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (multiplayer.joinRoomByCode(joinInput)) {
      setJoinInput('');
      setShowJoinInput(false);
    }
  };

  const handleNameSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    multiplayer.setPlayerName(nameDraft);
    setIsEditingName(false);
  };

  const promptAction = interactPrompt?.action ?? null;
  const promptHint = interactPrompt?.hint ?? null;

  const totalPlayers = multiplayer.remotePeerIds.length + 1;
  let statusText = 'Solo';
  if (multiplayer.status === 'connecting') statusText = 'Connecting...';
  else if (multiplayer.status === 'waiting') statusText = 'Waiting for friends';
  else if (multiplayer.status === 'connected') {
    statusText = `${totalPlayers} ${totalPlayers === 1 ? 'player' : 'players'} online`;
  } else if (multiplayer.status === 'error') statusText = 'Connection issue';

  const tagPhase = tagHud.tagGame.phase;
  useEffect(() => {
    setNowMs(tagHud.phaseStartedAt);
    if (tagPhase !== 'hiding' && tagPhase !== 'chasing') return;
    const timer = window.setInterval(() => {
      setNowMs(performance.now());
    }, 100);
    return () => window.clearInterval(timer);
  }, [tagPhase, tagHud.phaseStartedAt]);

  const isTagActive = tagPhase !== 'lobby';
  const phaseElapsedSec = Math.max(0, (nowMs - tagHud.phaseStartedAt) / 1000);
  const liveTimes = computeLiveTimes(tagHud.tagGame, phaseElapsedSec);
  const chaserTime = tagPhase === 'lobby' ? STARTING_SECONDS : liveTimes.chaserTime;
  const hiderTime = tagPhase === 'lobby' ? STARTING_SECONDS : liveTimes.hiderTime;
  const hideSecondsLeft =
    tagPhase === 'hiding' ? Math.max(0, HIDE_DURATION_SECONDS - phaseElapsedSec) : 0;
  const chaserPct = Math.max(0, Math.min(100, (chaserTime / TOTAL_POOL_SECONDS) * 100));
  const hideCountdown = Math.max(1, Math.ceil(hideSecondsLeft));

  return (
    <div className="hud-overlay">
      <div className={`hud-sofa-vignette${isShutIn ? ' is-active' : ''}`} />

      {tagPhase === 'hiding' && tagHud.localRole === 'chaser' && (
        <div className="hud-tag-blindfold">
          <div className="hud-tag-blindfold-card">
            <div className="hud-tag-role-title role-chaser">You are the chaser</div>
            <div className="hud-tag-countdown">{hideCountdown}</div>
            <div className="hud-tag-blindfold-sub">
              Wait while <b>{tagHud.hiderName}</b> hides
            </div>
          </div>
        </div>
      )}

      {tagPhase === 'hiding' && tagHud.localRole === 'hider' && (
        <div className="hud-tag-hide-banner">
          <div className="hud-tag-hide-title">You are the hider</div>
          <div className="hud-tag-hide-sub">
            {tagHud.chaserName} is released in <b>{hideCountdown}s</b>
          </div>
        </div>
      )}

      {isTagActive && tagHud.localRole && (
        <div className="hud-tag-panel">
          <div className="hud-tag-clocks">
            <div
              className={`hud-tag-clock role-chaser${tagPhase === 'chasing' && chaserTime <= 10 ? ' is-urgent' : ''}`}
            >
              <span className="hud-tag-clock-name">{tagHud.chaserName}</span>
              <span className="hud-tag-clock-time">{formatClock(chaserTime)}</span>
            </div>
            <div className="hud-tag-clock role-hider">
              <span className="hud-tag-clock-name">{tagHud.hiderName}</span>
              <span className="hud-tag-clock-time">{formatClock(hiderTime)}</span>
            </div>
          </div>

          <div className="hud-tag-bar" aria-hidden="true">
            <div className="hud-tag-bar-chaser" style={{ width: `${chaserPct}%` }} />
          </div>
        </div>
      )}

      {(tagPhase === 'round-end' || tagPhase === 'finished') && tagHud.replayPlaying && (
        <div className="hud-tag-replay-badge">
          <span className="hud-tag-replay-dot" aria-hidden="true" />
          <span>
            REPLAY • LAST 3s (
            {tagHud.localRole === 'chaser' ? tagHud.hiderName : tagHud.chaserName}&apos;s View)
          </span>
        </div>
      )}

      {tagPhase === 'round-end' && !tagHud.replayPlaying && tagHud.localRole && (
        <div className="hud-tag-winner-backdrop">
          <div
            className={`hud-tag-winner-card${tagHud.localRole === 'chaser' ? ' is-win' : ' is-loss'}`}
          >
            <div
              className={`hud-tag-winner-title${tagHud.localRole === 'chaser' ? ' is-win' : ' is-loss'}`}
            >
              {tagHud.localRole === 'chaser'
                ? `You Caught ${tagHud.hiderName}!`
                : `${tagHud.chaserName} Caught You!`}
            </div>
          </div>
        </div>
      )}

      {tagPhase === 'finished' && !tagHud.replayPlaying && (
        <div className="hud-tag-winner-backdrop">
          <div className={`hud-tag-winner-card${tagHud.localWon ? ' is-win' : ' is-loss'}`}>
            <div className={`hud-tag-winner-title${tagHud.localWon ? ' is-win' : ' is-loss'}`}>
              {tagHud.winnerName} Wins!
            </div>
            <div className="hud-tag-winner-actions">
              <button
                type="button"
                className="hud-btn hud-btn-primary hud-tag-play-again"
                onClick={tagHud.onPlayAgain}
              >
                Play Again
              </button>
              <button
                type="button"
                className="hud-btn hud-tag-watch-replay"
                onClick={tagHud.onWatchReplay}
              >
                Watch Replay
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="hud-multiplayer">
        {botMode ? (
          <div className="hud-mp-row">
            <span className="hud-mp-status">
              <span className="hud-status-dot status-connected" />
              <span>
                vs {defaultNameForCharacter(otherCharacterId(multiplayer.characterId))}{' '}
                (Bot)
              </span>
            </span>
            <button
              type="button"
              className="hud-btn hud-btn-danger"
              onClick={onExitBotMode}
            >
              Exit Bot Match
            </button>
          </div>
        ) : !multiplayer.roomCode ? (
          <div className="hud-mp-row">
            <button
              type="button"
              className="hud-btn hud-btn-primary"
              onClick={() => {
                setShowJoinInput(false);
                onStartBotMode();
              }}
            >
              Play vs Bot
            </button>
            <button
              type="button"
              className="hud-btn"
              onClick={handleInviteClick}
            >
              Challenge a friend
            </button>
            <button
              type="button"
              className="hud-btn"
              onClick={() => setShowJoinInput((prev) => !prev)}
            >
              {showJoinInput ? 'Cancel' : 'Join Room'}
            </button>
          </div>
        ) : (
          <div className="hud-mp-row">
            <span className="hud-mp-status">
              <span className={`hud-status-dot status-${multiplayer.status}`} />
              <span>{statusText}</span>
            </span>

            <span className="hud-mp-code" title="Room code">
              {multiplayer.roomCode}
            </span>

            {isEditingName ? (
              <form className="hud-mp-inline-form" onSubmit={handleNameSubmit}>
                <input
                  ref={nameInputRef}
                  type="text"
                  className="hud-input hud-name-input"
                  value={nameDraft}
                  maxLength={18}
                  aria-label="Display name"
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => {
                    multiplayer.setPlayerName(nameDraft);
                    setIsEditingName(false);
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                className="hud-btn hud-btn-subtle"
                title="Click to change your name"
                onClick={() => setIsEditingName(true)}
              >
                {multiplayer.playerName}
              </button>
            )}

            <button
              type="button"
              className="hud-btn hud-btn-primary"
              onClick={handleCopyClick}
            >
              {copied ? 'Link Copied!' : 'Copy Link'}
            </button>

            <button
              type="button"
              className="hud-btn hud-btn-danger"
              onClick={multiplayer.leaveRoom}
            >
              Leave
            </button>
          </div>
        )}

        {showJoinInput && !multiplayer.roomCode && (
          <form className="hud-mp-join-form" onSubmit={handleJoinSubmit}>
            <input
              ref={joinInputRef}
              type="text"
              className="hud-input"
              placeholder="Paste invite link or room code..."
              value={joinInput}
              aria-label="Invite link or room code"
              onChange={(e) => setJoinInput(e.target.value)}
            />
            <button type="submit" className="hud-btn hud-btn-primary">
              Join
            </button>
          </form>
        )}

        {multiplayer.errorMessage && (
          <div className="hud-mp-error">{multiplayer.errorMessage}</div>
        )}
      </div>

      {promptAction ? (
        <div className="hud-interact-prompt">
          Press <b>E</b> to {promptAction}
        </div>
      ) : (
        promptHint && <div className="hud-interact-prompt">{promptHint}</div>
      )}

      {hasBirdseed && (
        <div className="hud-inventory" title="Inventory">
          <span className="hud-inventory-seed" aria-hidden="true" />
          Birdseed
        </div>
      )}

      <div className="hud-bottom-bar">
        <span>
          <b>WASD</b> Move • <b>J / L</b> Turn • <b>Space</b> Jump • <b>K</b> Crouch •{' '}
          <b>Space + K</b> Slide
          {!isTagActive && (
            <>
              {' '}
              • <b>R</b> Respawn • <b>T</b> Ceiling lights
            </>
          )}
        </span>
      </div>
    </div>
  );
}
