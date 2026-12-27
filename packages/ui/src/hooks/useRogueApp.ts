import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compareMessages,
  extractInviteFromUrl,
  type AppError,
  type ChatMessage,
  type ManualSignalPayload,
  type PeerIdentity,
  type PeerInfo,
  type Room,
  type RoomInvite,
  type TransportAdapter,
  type TransportEvent,
} from '@rogue-network/shared';

export type ThemePreference = 'system' | 'light' | 'dark';
export type MobileView = 'list' | 'room';

const THEME_STORAGE_KEY = 'rogue-network:theme';
const ONBOARDED_STORAGE_KEY = 'rogue-network:onboarded';

function readStoredTheme(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return 'system';
}

function readStoredOnboarded(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(ONBOARDED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredOnboarded(value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) {
      window.localStorage.setItem(ONBOARDED_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(ONBOARDED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function applyThemeToDocument(theme: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme);
  }

  const resolvedDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const metaTheme = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]:not([media])',
  );
  if (metaTheme) {
    metaTheme.content = resolvedDark ? '#131517' : '#F6F5F1';
  }
}

function sortRooms(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => {
    const aTime = a.lastMessageAt ?? a.updatedAt ?? a.createdAt;
    const bTime = b.lastMessageAt ?? b.updatedAt ?? b.createdAt;
    return bTime - aTime;
  });
}

function upsertRoom(rooms: Room[], incoming: Room): Room[] {
  const index = rooms.findIndex((r) => r.id === incoming.id);
  if (index === -1) {
    return sortRooms([...rooms, incoming]);
  }
  const next = [...rooms];
  next[index] = incoming;
  return sortRooms(next);
}

function upsertMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const index = messages.findIndex((m) => m.id === incoming.id);
  if (index === -1) {
    const next = [...messages, incoming];
    next.sort(compareMessages);
    return next;
  }
  const next = [...messages];
  next[index] = incoming;
  next.sort(compareMessages);
  return next;
}

function clearUrlInviteHash(): void {
  if (typeof window === 'undefined') return;
  if (window.location.hash.includes('join=')) {
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', cleanUrl);
  }
}

export interface UseRogueAppResult {
  initializing: boolean;
  identity: PeerIdentity | null;
  hasCompletedOnboarding: boolean;
  pendingInvite: { url: string; preview: RoomInvite } | null;
  rooms: Room[];
  activeRoomId: string | null;
  activeRoom: Room | null;
  activeMessages: ChatMessage[];
  activePeers: PeerInfo[];
  error: AppError | null;
  theme: ThemePreference;
  mobileView: MobileView;
  setTheme: (theme: ThemePreference) => void;
  cycleTheme: () => void;
  setMobileView: (view: MobileView) => void;
  selectRoom: (roomId: string) => void;
  dismissError: () => void;
  completeOnboarding: (options: {
    displayName: string;
    mode: 'create' | 'join';
    roomName?: string;
    inviteInput?: string;
  }) => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<void>;
  createRoom: (name: string) => Promise<{ room: Room; inviteCode: string }>;
  joinRoom: (inviteCodeOrUrl: string) => Promise<Room>;
  sendMessage: (roomId: string, content: string) => Promise<ChatMessage>;
  leaveRoom: (roomId: string) => Promise<void>;
  deleteRoom: (roomId: string) => Promise<void>;
  createManualOffer: (roomId: string) => Promise<ManualSignalPayload>;
  acceptManualOffer: (roomId: string, offerSignal: string) => Promise<ManualSignalPayload>;
  acceptManualAnswer: (roomId: string, answerSignal: string) => Promise<void>;
}

export function useRogueApp(adapter: TransportAdapter): UseRogueAppResult {
  const [initializing, setInitializing] = useState(true);
  const [identity, setIdentity] = useState<PeerIdentity | null>(null);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(
    () => readStoredOnboarded(),
  );
  const [pendingInvite, setPendingInvite] = useState<{
    url: string;
    preview: RoomInvite;
  } | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>({});
  const [peersByRoom, setPeersByRoom] = useState<Record<string, PeerInfo[]>>({});
  const [error, setError] = useState<AppError | null>(null);
  const [theme, setThemeState] = useState<ThemePreference>(() => readStoredTheme());
  const [mobileView, setMobileView] = useState<MobileView>('list');

  const activeRoomIdRef = useRef<string | null>(activeRoomId);
  activeRoomIdRef.current = activeRoomId;

  const onboardedRef = useRef<boolean>(hasCompletedOnboarding);
  onboardedRef.current = hasCompletedOnboarding;

  const reportError = useCallback((err: unknown, fallbackCode: AppError['code'] = 'UNKNOWN') => {
    const message = err instanceof Error ? err.message : String(err);
    setError({
      code: fallbackCode,
      message,
      timestamp: Date.now(),
    });
  }, []);

  // Theme application & persistence
  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
  }, []);

  const cycleTheme = useCallback(() => {
    setThemeState((current) => {
      if (current === 'light') return 'dark';
      if (current === 'dark') return 'system';
      return 'light';
    });
  }, []);

  const loadRoomDetails = useCallback(
    async (roomId: string) => {
      try {
        const [messages, peers] = await Promise.all([
          adapter.listMessages(roomId),
          adapter.getPeers(roomId),
        ]);
        setMessagesByRoom((prev) => ({ ...prev, [roomId]: messages }));
        setPeersByRoom((prev) => ({ ...prev, [roomId]: peers }));
      } catch (err) {
        reportError(err, 'STORAGE_ERROR');
      }
    },
    [adapter, reportError],
  );

  // Initialize adapter, subscribe to events, and inspect URL hash invite
  useEffect(() => {
    let cancelled = false;

    const handleEvent = (event: TransportEvent) => {
      if (cancelled) return;
      switch (event.type) {
        case 'identity:updated':
          setIdentity(event.identity);
          break;
        case 'room:created':
          setRooms((prev) => upsertRoom(prev, event.room));
          break;
        case 'room:updated':
          setRooms((prev) => {
            const nextRoom =
              event.room.id === activeRoomIdRef.current
                ? { ...event.room, unreadCount: 0 }
                : event.room;
            return upsertRoom(prev, nextRoom);
          });
          break;
        case 'room:deleted':
          setRooms((prev) => {
            const remaining = prev.filter((r) => r.id !== event.roomId);
            if (activeRoomIdRef.current === event.roomId) {
              const nextActive = remaining[0]?.id ?? null;
              setActiveRoomId(nextActive);
              if (!nextActive) {
                setMobileView('list');
              }
            }
            return remaining;
          });
          setMessagesByRoom((prev) => {
            const next = { ...prev };
            delete next[event.roomId];
            return next;
          });
          setPeersByRoom((prev) => {
            const next = { ...prev };
            delete next[event.roomId];
            return next;
          });
          break;
        case 'room:connection':
          setRooms((prev) =>
            prev.map((r) =>
              r.id === event.roomId ? { ...r, connectionState: event.state } : r,
            ),
          );
          break;
        case 'message:received':
          setMessagesByRoom((prev) => ({
            ...prev,
            [event.roomId]: upsertMessage(prev[event.roomId] ?? [], event.message),
          }));
          if (event.roomId === activeRoomIdRef.current) {
            setRooms((prev) =>
              prev.map((r) =>
                r.id === event.roomId ? { ...r, unreadCount: 0 } : r,
              ),
            );
          }
          break;
        case 'message:updated':
          setMessagesByRoom((prev) => ({
            ...prev,
            [event.roomId]: upsertMessage(prev[event.roomId] ?? [], event.message),
          }));
          break;
        case 'peer:joined':
        case 'peer:updated':
          setPeersByRoom((prev) => {
            const existing = prev[event.roomId] ?? [];
            const idx = existing.findIndex((p) => p.peerId === event.peer.peerId);
            const nextList =
              idx === -1
                ? [...existing, event.peer]
                : existing.map((p, i) => (i === idx ? event.peer : p));
            return { ...prev, [event.roomId]: nextList };
          });
          break;
        case 'peer:left':
          setPeersByRoom((prev) => {
            const existing = prev[event.roomId] ?? [];
            return {
              ...prev,
              [event.roomId]: existing.filter((p) => p.peerId !== event.peerId),
            };
          });
          break;
        case 'sync:completed':
          void loadRoomDetails(event.roomId);
          break;
        case 'messages:pruned': {
          const currentActive = activeRoomIdRef.current;
          if (event.roomId) {
            if (event.roomId === currentActive) {
              void loadRoomDetails(event.roomId);
            }
          } else if (currentActive) {
            void loadRoomDetails(currentActive);
          }
          void adapter
            .listRooms()
            .then((refreshed) => {
              if (!cancelled) {
                setRooms(sortRooms(refreshed));
              }
            })
            .catch(() => {
              // Ignore transient refresh errors after background prune.
            });
          break;
        }
        case 'error':
          setError(event.error);
          break;
      }
    };

    const unsubscribe = adapter.subscribe(handleEvent);

    const bootstrap = async () => {
      try {
        const localIdentity = await adapter.init();
        if (cancelled) return;
        setIdentity(localIdentity);

        const initialRooms = sortRooms(await adapter.listRooms());
        if (cancelled) return;
        setRooms(initialRooms);

        const alreadyOnboarded = readStoredOnboarded() || initialRooms.length > 0;
        if (alreadyOnboarded) {
          setHasCompletedOnboarding(true);
          writeStoredOnboarded(true);
        }

        // Check URL hash for #join=...
        let joinedFromHash: Room | null = null;
        if (typeof window !== 'undefined' && window.location.hash.includes('join=')) {
          try {
            const invitePreview = extractInviteFromUrl(window.location.href);
            if (invitePreview) {
              if (alreadyOnboarded) {
                joinedFromHash = await adapter.joinRoom(window.location.href);
                clearUrlInviteHash();
              } else {
                setPendingInvite({
                  url: window.location.href,
                  preview: invitePreview,
                });
              }
            }
          } catch (inviteErr) {
            reportError(inviteErr, 'INVALID_INVITE');
            clearUrlInviteHash();
          }
        }

        if (cancelled) return;

        if (joinedFromHash) {
          setRooms((prev) => upsertRoom(prev, { ...joinedFromHash, unreadCount: 0 }));
          setActiveRoomId(joinedFromHash.id);
          setMobileView('room');
          await loadRoomDetails(joinedFromHash.id);
        } else if (initialRooms[0]) {
          setActiveRoomId(initialRooms[0].id);
          await loadRoomDetails(initialRooms[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          reportError(err, 'INIT_FAILED');
        }
      } finally {
        if (!cancelled) {
          setInitializing(false);
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [adapter, loadRoomDetails, reportError]);

  // Listen for runtime hashchange (#join=...) while app is open
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = async () => {
      if (!window.location.hash.includes('join=')) return;
      try {
        const preview = extractInviteFromUrl(window.location.href);
        if (!preview) return;
        if (!onboardedRef.current) {
          setPendingInvite({ url: window.location.href, preview });
          return;
        }
        const room = await adapter.joinRoom(window.location.href);
        clearUrlInviteHash();
        setRooms((prev) => upsertRoom(prev, { ...room, unreadCount: 0 }));
        setActiveRoomId(room.id);
        setMobileView('room');
        await loadRoomDetails(room.id);
      } catch (err) {
        reportError(err, 'INVALID_INVITE');
        clearUrlInviteHash();
      }
    };

    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [adapter, loadRoomDetails, reportError]);

  const selectRoom = useCallback(
    (roomId: string) => {
      setActiveRoomId(roomId);
      setMobileView('room');
      setRooms((prev) =>
        prev.map((r) => (r.id === roomId ? { ...r, unreadCount: 0 } : r)),
      );
      void loadRoomDetails(roomId);
    },
    [loadRoomDetails],
  );

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  const updateDisplayName = useCallback(
    async (displayName: string) => {
      const trimmed = displayName.trim();
      if (!trimmed) return;
      try {
        const updated = await adapter.updateDisplayName(trimmed);
        setIdentity(updated);
      } catch (err) {
        reportError(err, 'STORAGE_ERROR');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const createRoom = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) {
        throw new Error('Room name cannot be empty.');
      }
      try {
        const result = await adapter.createRoom(trimmed);
        setRooms((prev) => upsertRoom(prev, { ...result.room, unreadCount: 0 }));
        setActiveRoomId(result.room.id);
        setMobileView('room');
        await loadRoomDetails(result.room.id);
        return result;
      } catch (err) {
        reportError(err, 'UNKNOWN');
        throw err;
      }
    },
    [adapter, loadRoomDetails, reportError],
  );

  const joinRoom = useCallback(
    async (inviteCodeOrUrl: string) => {
      const trimmed = inviteCodeOrUrl.trim();
      if (!trimmed) {
        throw new Error('Paste a rogue://v1/ invite code or #join= link.');
      }
      try {
        const room = await adapter.joinRoom(trimmed);
        setRooms((prev) => upsertRoom(prev, { ...room, unreadCount: 0 }));
        setActiveRoomId(room.id);
        setMobileView('room');
        await loadRoomDetails(room.id);
        return room;
      } catch (err) {
        reportError(err, 'INVALID_INVITE');
        throw err;
      }
    },
    [adapter, loadRoomDetails, reportError],
  );

  const completeOnboarding = useCallback(
    async (options: {
      displayName: string;
      mode: 'create' | 'join';
      roomName?: string;
      inviteInput?: string;
    }) => {
      const trimmedName = options.displayName.trim();
      if (trimmedName) {
        const updated = await adapter.updateDisplayName(trimmedName);
        setIdentity(updated);
      }

      if (pendingInvite) {
        const room = await joinRoom(pendingInvite.url);
        setPendingInvite(null);
        clearUrlInviteHash();
        setActiveRoomId(room.id);
        setMobileView('room');
      } else if (options.mode === 'join' && options.inviteInput?.trim()) {
        await joinRoom(options.inviteInput);
      } else if (options.mode === 'create' && options.roomName?.trim()) {
        await createRoom(options.roomName);
      }

      setHasCompletedOnboarding(true);
      writeStoredOnboarded(true);
    },
    [adapter, createRoom, joinRoom, pendingInvite],
  );

  const sendMessage = useCallback(
    async (roomId: string, content: string) => {
      try {
        const msg = await adapter.sendMessage(roomId, content);
        setMessagesByRoom((prev) => ({
          ...prev,
          [roomId]: upsertMessage(prev[roomId] ?? [], msg),
        }));
        return msg;
      } catch (err) {
        reportError(err, 'SEND_FAILED');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const leaveRoom = useCallback(
    async (roomId: string) => {
      try {
        await adapter.leaveRoom(roomId);
      } catch (err) {
        reportError(err, 'UNKNOWN');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const deleteRoom = useCallback(
    async (roomId: string) => {
      try {
        await adapter.deleteRoom(roomId);
      } catch (err) {
        reportError(err, 'STORAGE_ERROR');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const createManualOffer = useCallback(
    async (roomId: string) => {
      try {
        return await adapter.createManualOffer(roomId);
      } catch (err) {
        reportError(err, 'MANUAL_SDP_ERROR');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const acceptManualOffer = useCallback(
    async (roomId: string, offerSignal: string) => {
      try {
        return await adapter.acceptManualOffer(roomId, offerSignal);
      } catch (err) {
        reportError(err, 'MANUAL_SDP_ERROR');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const acceptManualAnswer = useCallback(
    async (roomId: string, answerSignal: string) => {
      try {
        await adapter.acceptManualAnswer(roomId, answerSignal);
      } catch (err) {
        reportError(err, 'MANUAL_SDP_ERROR');
        throw err;
      }
    },
    [adapter, reportError],
  );

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  const activeMessages = useMemo(
    () => (activeRoomId ? (messagesByRoom[activeRoomId] ?? []) : []),
    [messagesByRoom, activeRoomId],
  );

  const activePeers = useMemo(
    () => (activeRoomId ? (peersByRoom[activeRoomId] ?? []) : []),
    [peersByRoom, activeRoomId],
  );

  return {
    initializing,
    identity,
    hasCompletedOnboarding,
    pendingInvite,
    rooms,
    activeRoomId,
    activeRoom,
    activeMessages,
    activePeers,
    error,
    theme,
    mobileView,
    setTheme,
    cycleTheme,
    setMobileView,
    selectRoom,
    dismissError,
    completeOnboarding,
    updateDisplayName,
    createRoom,
    joinRoom,
    sendMessage,
    leaveRoom,
    deleteRoom,
    createManualOffer,
    acceptManualOffer,
    acceptManualAnswer,
  };
}
