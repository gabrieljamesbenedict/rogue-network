import {
  buildInviteShareUrl,
  encodeRoomInvite,
  type ConnectionState,
  type MessageStatus,
  type Room,
} from '@rogue-network/shared';

export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function getRoomInviteCode(room: Room): string {
  if (room.inviteCode) return room.inviteCode;
  return encodeRoomInvite({
    version: 1,
    roomId: room.id,
    roomName: room.name,
    secret: room.secret,
    createdAt: room.createdAt,
  });
}

export function getRoomShareUrl(room: Room): string {
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://gabrieljamesbenedict.github.io/rogue-network/';
  return buildInviteShareUrl(
    {
      version: 1,
      roomId: room.id,
      roomName: room.name,
      secret: room.secret,
      createdAt: room.createdAt,
    },
    baseUrl,
  );
}

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatRelativeDay(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export function formatSidebarTime(timestamp?: number): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return formatTime(timestamp);
  }
  return formatRelativeDay(timestamp);
}

export function getConnectionLabel(state: ConnectionState, peerCount: number): string {
  if (peerCount > 0) {
    return peerCount === 1 ? '1 peer connected' : `${peerCount} peers connected`;
  }
  switch (state) {
    case 'connected':
      return 'Connected';
    case 'connecting':
    case 'signaling':
      return 'Searching for peers…';
    case 'degraded':
      return 'Degraded link';
    case 'error':
      return 'Connection error';
    case 'offline':
    default:
      return 'Offline';
  }
}

export function getConnectionDotStatus(
  state: ConnectionState,
  peerCount: number,
): 'connected' | 'syncing' | 'error' | 'offline' {
  if (peerCount > 0 || state === 'connected') return 'connected';
  if (state === 'connecting' || state === 'signaling') return 'syncing';
  if (state === 'error' || state === 'degraded') return 'error';
  return 'offline';
}

export function formatDeliveryStatus(status: MessageStatus): {
  label: string;
  state: 'queued' | 'sent' | 'delivered' | 'failed';
} {
  switch (status) {
    case 'pending':
    case 'sending':
      return { label: 'queued', state: 'queued' };
    case 'delivered':
      return { label: 'delivered', state: 'delivered' };
    case 'failed':
      return { label: 'failed', state: 'failed' };
    case 'sent':
    default:
      return { label: 'sent', state: 'sent' };
  }
}
