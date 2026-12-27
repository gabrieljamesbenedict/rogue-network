import { useEffect, useState } from 'react';
import type { PeerInfo, Room } from '@rogue-network/shared';
import { copyText, getRoomInviteCode, getRoomShareUrl } from '../utils/format.js';
import {
  IconCheck,
  IconClose,
  IconCopy,
  IconLink,
  IconTerminal,
  IconTrash,
  IconUsers,
} from './Icons.js';

export interface RoomSidebarProps {
  open: boolean;
  room: Room;
  peers: PeerInfo[];
  onClose: () => void;
  onOpenManualPair: () => void;
  onOpenDeleteDialog: () => void;
}

export function RoomSidebar({
  open,
  room,
  peers,
  onClose,
  onOpenManualPair,
  onOpenDeleteDialog,
}: RoomSidebarProps) {
  const [copiedKey, setCopiedKey] = useState<'link' | 'code' | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const inviteCode = getRoomInviteCode(room);
  const shareUrl = getRoomShareUrl(room);

  const handleCopy = async (kind: 'link' | 'code') => {
    const ok = await copyText(kind === 'link' ? shareUrl : inviteCode);
    if (ok) {
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const peerSummary =
    peers.length > 0
      ? peers.length === 1
        ? '1 peer connected'
        : `${peers.length} peers connected`
      : 'No other peers online — messages will sync when a peer joins.';

  return (
    <>
      <div
        className="room-drawer-scrim"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside className="room-sidebar" aria-label="Room details">
        <div className="room-sidebar-header">
          <h2 className="room-sidebar-title">Room details</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close room details"
          >
            <IconClose size={16} />
          </button>
        </div>

        <div className="room-sidebar-body">
          <section className="room-sidebar-section">
            <span className="kv-label">
              <IconUsers
                size={12}
                style={{ display: 'inline', verticalAlign: '-1px', marginRight: 5 }}
              />
              Status &amp; Peers
            </span>
            <p className="room-sidebar-status">
              <span
                className="status-dot"
                data-status={peers.length > 0 ? 'connected' : 'offline'}
              />
              <span>{peerSummary}</span>
            </p>
            {peers.length > 0 ? (
              <ul role="list" className="room-peer-list">
                {peers.map((peer) => (
                  <li key={peer.peerId} className="room-peer-item">
                    <span className="room-peer-name truncate">{peer.displayName}</span>
                    <span className="room-peer-fp mono">{peer.fingerprint}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className="room-sidebar-section">
            <span className="kv-label">Invite &amp; Pair</span>
            <div className="room-sidebar-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleCopy('link')}
              >
                {copiedKey === 'link' ? <IconCheck size={15} /> : <IconLink size={15} />}
                <span>{copiedKey === 'link' ? 'Invite Link Copied' : 'Copy Invite Link'}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleCopy('code')}
              >
                {copiedKey === 'code' ? <IconCheck size={15} /> : <IconCopy size={15} />}
                <span>{copiedKey === 'code' ? 'Code Copied' : 'Copy Invite Code'}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onOpenManualPair}
              >
                <IconTerminal size={15} />
                <span>Manual Direct Pair (SDP)</span>
              </button>
            </div>
          </section>
        </div>

        <div className="room-sidebar-footer">
          <button
            type="button"
            className="btn btn-secondary room-danger-btn"
            onClick={onOpenDeleteDialog}
          >
            <IconTrash size={15} />
            <span>Leave or delete room</span>
          </button>
        </div>
      </aside>
    </>
  );
}
