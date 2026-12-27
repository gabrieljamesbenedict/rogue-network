import type { PeerIdentity, Room } from '@rogue-network/shared';
import { formatSidebarTime } from '../utils/format.js';
import { IconLink, IconPlus, IconRadio, IconSettings } from './Icons.js';

export interface SidebarProps {
  identity: PeerIdentity;
  rooms: Room[];
  activeRoomId: string | null;
  onSelectRoom: (roomId: string) => void;
  onOpenCreateRoom: () => void;
  onOpenJoinRoom: () => void;
  onOpenProfileSettings: () => void;
}

export function Sidebar({
  identity,
  rooms,
  activeRoomId,
  onSelectRoom,
  onOpenCreateRoom,
  onOpenJoinRoom,
  onOpenProfileSettings,
}: SidebarProps) {
  return (
    <aside className="app-sidebar" aria-label="Rooms">
      <div className="sidebar-header">
        <div className="brand-mark">
          <IconRadio size={18} />
          <span>Rogue Network</span>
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

      <div className="sidebar-rooms">
        {rooms.length === 0 ? (
          <p className="sidebar-empty">
            No rooms yet. Create a new room or paste an invite code to start.
          </p>
        ) : (
          <ul role="list" className="room-list">
            {rooms.map((room) => {
              const isActive = room.id === activeRoomId;
              const timeText = formatSidebarTime(room.lastMessageAt ?? room.updatedAt);

              return (
                <li key={room.id} className="room-list-entry">
                  <button
                    type="button"
                    className="room-item"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => onSelectRoom(room.id)}
                  >
                    <div className="room-item-top">
                      <span className="room-item-name truncate">
                        {room.name}
                      </span>
                      <div className="room-item-top-meta">
                        {room.unreadCount > 0 ? (
                          <span
                            className="room-item-unread"
                            aria-label={`${room.unreadCount} unread messages`}
                          >
                            {room.unreadCount}
                          </span>
                        ) : null}
                        {timeText ? (
                          <span className="room-item-time mono tabular-nums">
                            {timeText}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <span className="room-item-snippet truncate">
                      {room.lastMessagePreview || 'No messages yet'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="profile-row-btn"
          onClick={onOpenProfileSettings}
          aria-label="Open profile, appearance, and privacy settings"
        >
          <div className="identity-info">
            <span className="identity-name truncate">{identity.displayName}</span>
            <span className="identity-fp truncate">{identity.fingerprint}</span>
          </div>
          <span className="profile-row-icon" aria-hidden="true">
            <IconSettings size={16} />
          </span>
        </button>
      </div>
    </aside>
  );
}
