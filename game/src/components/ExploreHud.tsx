import { type FormEvent, useEffect, useRef, useState } from 'react';
import { buildInviteUrl } from '../multiplayer/roomUrl';
import type { MultiplayerController } from '../multiplayer/useMultiplayerRoom';
import type { InteractTarget } from './ChameleonController';

export interface ExploreHudProps {
  interactTarget: InteractTarget | null;
  /** Item id -> whether its light is on. */
  lightsOn: Record<string, boolean>;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: Record<'left' | 'right', boolean>;
  openTableDrawers: Record<'left' | 'right', boolean>;
  /** Inside a drawer that is shut (sofa or coffee table). */
  isShutIn: boolean;
  multiplayer: MultiplayerController;
}

export function ExploreHud({
  interactTarget,
  lightsOn,
  closedCurtains,
  openSofaDrawers,
  openTableDrawers,
  isShutIn,
  multiplayer,
}: ExploreHudProps) {
  const [copied, setCopied] = useState(false);
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(multiplayer.playerName);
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

  let promptAction: string | null = null;
  if (interactTarget?.kind === 'light') {
    promptAction = `turn ${lightsOn[interactTarget.itemId] ? 'off' : 'on'} ${interactTarget.label}`;
  } else if (interactTarget?.kind === 'light-switch') {
    promptAction = `flip the ${interactTarget.label}`;
  } else if (interactTarget?.kind === 'curtains') {
    const isClosed = Boolean(closedCurtains[interactTarget.openingId]);
    promptAction = `${isClosed ? 'open' : 'close'} ${interactTarget.label}`;
  } else if (interactTarget?.kind === 'drawer') {
    const isOpen =
      interactTarget.drawerId === 'sofa-left'
        ? openSofaDrawers.left
        : interactTarget.drawerId === 'sofa-right'
          ? openSofaDrawers.right
          : interactTarget.drawerId === 'table-left'
            ? openTableDrawers.left
            : openTableDrawers.right;
    promptAction = `${isOpen ? 'close' : 'open'} ${interactTarget.label}`;
  } else if (interactTarget?.kind === 'cushion') {
    promptAction = 'bounce onto the Coffee Table';
  }

  const totalPlayers = multiplayer.remotePeerIds.length + 1;
  let statusText = 'Solo';
  if (multiplayer.status === 'connecting') statusText = 'Connecting...';
  else if (multiplayer.status === 'waiting') statusText = 'Waiting for friends';
  else if (multiplayer.status === 'connected') {
    statusText = `${totalPlayers} ${totalPlayers === 1 ? 'player' : 'players'} online`;
  } else if (multiplayer.status === 'error') statusText = 'Connection issue';

  return (
    <div className="hud-overlay">
      <div className={`hud-sofa-vignette${isShutIn ? ' is-active' : ''}`} />
      <div className="hud-multiplayer">
        {!multiplayer.roomCode ? (
          <div className="hud-mp-row">
            <button
              type="button"
              className="hud-btn hud-btn-primary"
              onClick={handleInviteClick}
            >
              Invite Friends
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

      {promptAction && (
        <div className="hud-interact-prompt">
          Press <b>E</b> to {promptAction}
        </div>
      )}

      <div className="hud-bottom-bar">
        <span>
          <b>WASD</b> Move • <b>J / L</b> Turn • <b>Space</b> Jump • <b>K</b> Crouch •{' '}
          <b>Space + K</b> Slide • <b>R</b> Respawn
        </span>
      </div>
    </div>
  );
}
