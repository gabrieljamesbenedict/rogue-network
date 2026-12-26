import { useState, type FormEvent } from 'react';
import type { PeerIdentity, Room } from '@rogue-network/shared';
import type { ThemePreference } from '../hooks/useRogueApp.js';
import {
  copyText,
  formatSidebarTime,
  getConnectionDotStatus,
} from '../utils/format.js';
import {
  IconCheck,
  IconCopy,
  IconEdit,
  IconLink,
  IconMoon,
  IconPlus,
  IconRadio,
  IconShield,
  IconSun,
} from './Icons.js';

export interface SidebarProps {
  identity: PeerIdentity;
  rooms: Room[];
  activeRoomId: string | null;
  theme: ThemePreference;
  onSelectRoom: (roomId: string) => void;
  onOpenCreateRoom: () => void;
  onOpenJoinRoom: () => void;
  onOpenPrivacy: () => void;
  onCycleTheme: () => void;
  onUpdateDisplayName: (displayName: string) => Promise<void>;
}

export function Sidebar({
  identity,
  rooms,
  activeRoomId,
  theme,
  onSelectRoom,
  onOpenCreateRoom,
  onOpenJoinRoom,
  onOpenPrivacy,
  onCycleTheme,
  onUpdateDisplayName,
}: SidebarProps) {
  const [copiedFp, setCopiedFp] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(identity.displayName);

  const handleCopyFp = async () => {
    const ok = await copyText(identity.fingerprint);
    if (ok) {
      setCopiedFp(true);
      window.setTimeout(() => setCopiedFp(false), 1800);
    }
  };

  const handleSaveName = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    await onUpdateDisplayName(trimmed);
    setEditingName(false);
  };

  return (
    <aside className="app-sidebar" aria-label="Rooms">
      <div className="sidebar-header">
        <div className="brand-mark">
          <IconRadio size={18} />
          <span>Rogue Network</span>
        </div>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onCycleTheme}
            aria-label={`Switch theme (current: ${theme})`}
            title={`Theme: ${theme}`}
          >
            {theme === 'dark' ? <IconMoon size={16} /> : <IconSun size={16} />}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onOpenPrivacy}
            aria-label="Privacy and architecture"
            title="Privacy & Architecture"
          >
            <IconShield size={16} />
          </button>
        </div>
      </div>

      <div className="sidebar-actions-bar">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onOpenCreateRoom}
        >
          <IconPlus size={15} />
          <span>New room</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onOpenJoinRoom}
        >
          <IconLink size={15} />
          <span>Join room</span>
        </button>
      </div>

      <div className="sidebar-section-heading">
        <span>Rooms</span>
        <span className="mono tabular-nums">{rooms.length}</span>
      </div>

      <div className="sidebar-rooms">
        {rooms.length === 0 ? (
          <p className="sidebar-empty">
            No rooms yet. Create a new room or paste an invite code to start.
          </p>
        ) : (
          <ul role="list" className="room-list">
            {rooms.map((room) => {
              const isActive = room.id === activeRoomId;
              const dotStatus = getConnectionDotStatus(
                room.connectionState,
                room.peerCount,
              );
              const peerText =
                room.peerCount === 1
                  ? '1 peer'
                  : `${room.peerCount} peers`;
              const timeText = formatSidebarTime(room.lastMessageAt ?? room.updatedAt);

              return (
                <li key={room.id}>
                  <button
                    type="button"
                    className="room-item"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => onSelectRoom(room.id)}
                  >
                    <div className="room-item-top">
                      <span className="room-item-name truncate">
                        # {room.name}
                      </span>
                      {room.unreadCount > 0 ? (
                        <span
                          className="room-item-unread"
                          aria-label={`${room.unreadCount} unread messages`}
                        >
                          {room.unreadCount}
                        </span>
                      ) : null}
                    </div>
                    <div className="room-item-meta">
                      <span className="room-item-status">
                        <span className="status-dot" data-status={dotStatus} />
                        <span className="mono tabular-nums">{peerText}</span>
                      </span>
                      {timeText ? (
                        <span className="mono tabular-nums">{timeText}</span>
                      ) : null}
                    </div>
                    {room.lastMessagePreview ? (
                      <span className="room-item-snippet truncate">
                        {room.lastMessagePreview}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sidebar-footer">
        {editingName ? (
          <form onSubmit={handleSaveName} className="field">
            <label className="sr-only" htmlFor="sidebar-edit-name">
              Display handle
            </label>
            <input
              id="sidebar-edit-name"
              type="text"
              className="input"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              maxLength={48}
              autoFocus
            />
            <div className="empty-state-actions">
              <button type="submit" className="btn btn-primary btn-sm">
                Save
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setDraftName(identity.displayName);
                  setEditingName(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="identity-row">
            <div className="identity-info">
              <span className="identity-name truncate">{identity.displayName}</span>
              <span className="identity-fp truncate" title={identity.fingerprint}>
                {identity.fingerprint}
              </span>
            </div>
            <div className="identity-actions">
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => {
                  setDraftName(identity.displayName);
                  setEditingName(true);
                }}
                aria-label="Edit display handle"
                title="Edit display handle"
              >
                <IconEdit size={14} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={handleCopyFp}
                aria-label="Copy local fingerprint"
                title={copiedFp ? 'Fingerprint copied' : 'Copy fingerprint'}
              >
                {copiedFp ? <IconCheck size={14} /> : <IconCopy size={14} />}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          className="btn btn-ghost sidebar-privacy-btn"
          onClick={onOpenPrivacy}
        >
          <IconShield size={14} />
          <span>Privacy &amp; Boundaries</span>
        </button>
      </div>
    </aside>
  );
}
