import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, PeerIdentity, Room } from '@rogue-network/shared';
import {
  copyText,
  formatDeliveryStatus,
  formatRelativeDay,
  formatTime,
  getRoomInviteCode,
  getRoomShareUrl,
} from '../utils/format.js';
import { IconCheck, IconCopy, IconLink, IconLock, IconTerminal } from './Icons.js';

export interface MessageStreamProps {
  room: Room;
  identity: PeerIdentity;
  messages: ChatMessage[];
  onOpenManualPair: () => void;
}

const GROUP_WINDOW_MS = 3 * 60 * 1000;

export function MessageStream({
  room,
  identity,
  messages,
  onOpenManualPair,
}: MessageStreamProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [room.id, messages.length]);

  const inviteCode = getRoomInviteCode(room);
  const shareUrl = getRoomShareUrl(room);

  const handleCopy = async (kind: 'link' | 'code') => {
    const ok = await copyText(kind === 'link' ? shareUrl : inviteCode);
    if (ok) {
      setCopiedTarget(kind);
      window.setTimeout(() => setCopiedTarget(null), 1800);
    }
  };

  if (messages.length === 0) {
    return (
      <div className="message-stream" role="log" aria-live="polite" aria-label={`Messages in ${room.name}`}>
        <div className="empty-state">
          <div>
            <h2 className="empty-state-title"># {room.name}</h2>
            <p className="empty-state-desc">
              No messages yet. Share this encrypted room invite with a peer to connect
              directly over WebRTC, or use manual SDP pairing without relays.
            </p>
          </div>

          <div className="invite-code-box" aria-label="Room invite code">
            {inviteCode}
          </div>

          <div className="empty-state-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleCopy('link')}
            >
              {copiedTarget === 'link' ? <IconCheck size={15} /> : <IconLink size={15} />}
              <span>{copiedTarget === 'link' ? 'Link copied' : 'Copy Invite Link'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleCopy('code')}
            >
              {copiedTarget === 'code' ? <IconCheck size={15} /> : <IconCopy size={15} />}
              <span>{copiedTarget === 'code' ? 'Code copied' : 'Copy Code'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onOpenManualPair}
            >
              <IconTerminal size={15} />
              <span>Manual SDP Pair</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  let lastDayLabel: string | null = null;

  return (
    <div
      className="message-stream"
      role="log"
      aria-live="polite"
      aria-label={`Messages in ${room.name}`}
    >
      {messages.map((message, index) => {
        const dayLabel = formatRelativeDay(message.timestamp);
        const showDayDivider = dayLabel !== lastDayLabel;
        lastDayLabel = dayLabel;

        const prev = index > 0 ? messages[index - 1] : undefined;
        const isSelf = message.senderId === identity.peerId;
        const isCollapsed =
          !showDayDivider &&
          prev !== undefined &&
          prev.senderId === message.senderId &&
          message.timestamp - prev.timestamp < GROUP_WINDOW_MS;

        const delivery = isSelf ? formatDeliveryStatus(message.status) : null;

        return (
          <div key={message.id}>
            {showDayDivider ? (
              <div className="date-divider" role="separator">
                <span>{dayLabel}</span>
              </div>
            ) : null}

            <article
              className={
                isCollapsed ? 'message-row' : 'message-row message-row-grouped'
              }
            >
              {!isCollapsed ? (
                <div className="message-meta">
                  <span
                    className={
                      isSelf
                        ? 'message-sender message-sender-self'
                        : 'message-sender'
                    }
                    title={`Fingerprint: ${message.senderFingerprint}`}
                  >
                    {isSelf ? `${message.senderName} (you)` : message.senderName}
                  </span>
                  <time
                    className="message-time"
                    dateTime={new Date(message.timestamp).toISOString()}
                  >
                    {formatTime(message.timestamp)}
                  </time>
                  {message.signature ? (
                    <span
                      className="message-verified"
                      title="ECDSA P-256 signature verified"
                    >
                      <IconLock size={11} />
                      <span>signed</span>
                    </span>
                  ) : null}
                  {delivery ? (
                    <span
                      className="message-delivery"
                      data-state={delivery.state}
                    >
                      [{delivery.label}]
                    </span>
                  ) : null}
                </div>
              ) : delivery && delivery.state !== 'sent' ? (
                <div className="message-meta">
                  <span
                    className="message-delivery"
                    data-state={delivery.state}
                  >
                    [{delivery.label}]
                  </span>
                </div>
              ) : null}

              <p className="message-body">{message.content}</p>
            </article>
          </div>
        );
      })}
      <div ref={bottomRef} />
    </div>
  );
}
