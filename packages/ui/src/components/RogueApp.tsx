import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppUpdater,
  TransportAdapter,
  UpdateStatus,
} from '@rogue-network/shared';
import { useRogueApp } from '../hooks/useRogueApp.js';
import { Composer } from './Composer.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { CreateRoomModal } from './CreateRoomModal.js';
import {
  IconAlert,
  IconArrowLeft,
  IconClose,
  IconLink,
  IconPanelRight,
  IconPlus,
  IconRadio,
} from './Icons.js';
import { InvitePairModal, type InvitePairTab } from './InvitePairModal.js';
import { JoinRoomModal } from './JoinRoomModal.js';
import { MessageStream } from './MessageStream.js';
import { OnboardingView } from './OnboardingView.js';
import { ProfileSettingsModal } from './ProfileSettingsModal.js';
import { RoomSidebar } from './RoomSidebar.js';
import { Sidebar } from './Sidebar.js';

export interface RogueAppProps {
  adapter: TransportAdapter;
  updater?: AppUpdater;
}

export function RogueApp({ adapter, updater }: RogueAppProps) {
  const app = useRogueApp(adapter);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const [roomSidebarOpen, setRoomSidebarOpen] = useState(false);
  const [pairModal, setPairModal] = useState<{ open: boolean; tab: InvitePairTab }>({
    open: false,
    tab: 'invite',
  });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [dismissedUpdateKey, setDismissedUpdateKey] = useState<string | null>(null);

  useEffect(() => {
    if (!updater) {
      setUpdateStatus(null);
      return;
    }

    const unsubscribe = updater.subscribe((next) => {
      setUpdateStatus(next);
    });

    const timer = window.setTimeout(() => {
      void updater.checkForUpdates().catch(() => {
        // Errors are surfaced via UpdateStatus; never block startup.
      });
    }, 2_000);

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [updater]);

  const handleCheckForUpdates = useCallback(() => {
    if (!updater) return;
    setDismissedUpdateKey(null);
    void updater.checkForUpdates().catch(() => {
      // Errors are surfaced via UpdateStatus.
    });
  }, [updater]);

  const handleApplyUpdate = useCallback(() => {
    if (!updater) return;
    void updater.applyUpdate().catch(() => {
      // Errors are surfaced via UpdateStatus.
    });
  }, [updater]);

  const queuedCount = useMemo(
    () =>
      app.activeMessages.filter(
        (m) => m.status === 'pending' || m.status === 'sending',
      ).length,
    [app.activeMessages],
  );

  const updateKey =
    updateStatus &&
    (updateStatus.state === 'available' ||
      updateStatus.state === 'downloading' ||
      updateStatus.state === 'ready')
      ? `${updateStatus.state}:${updateStatus.latestVersion ?? ''}`
      : null;

  const showUpdateBanner =
    updateStatus !== null &&
    updateKey !== null &&
    dismissedUpdateKey !== updateKey &&
    (updateStatus.state === 'downloading' ||
      updateStatus.state === 'ready' ||
      (updateStatus.state === 'available' && Boolean(updateStatus.requiresNativeInstall)));

  if (app.initializing) {
    return (
      <div className="boot-screen" role="status" aria-live="polite">
        <div className="boot-brand">
          <IconRadio size={18} />
          <span>ROGUE NETWORK</span>
        </div>
        <span>Loading local identity and encrypted store…</span>
      </div>
    );
  }

  if (!app.identity) {
    return (
      <div className="boot-screen" role="alert">
        <div className="boot-brand">
          <IconAlert size={18} />
          <span>Initialization failed</span>
        </div>
        <span>
          {app.error?.message ??
            'Web Crypto or local storage is unavailable in this environment.'}
        </span>
      </div>
    );
  }

  if (!app.hasCompletedOnboarding) {
    return (
      <>
        <OnboardingView
          identity={app.identity}
          pendingInvite={app.pendingInvite}
          theme={app.theme}
          onCycleTheme={app.cycleTheme}
          onOpenPrivacy={() => setProfileSettingsOpen(true)}
          onComplete={app.completeOnboarding}
        />
        <ProfileSettingsModal
          open={profileSettingsOpen}
          identity={app.identity}
          theme={app.theme}
          updater={updater}
          updateStatus={updateStatus}
          onCheckForUpdates={handleCheckForUpdates}
          onApplyUpdate={handleApplyUpdate}
          onSelectTheme={app.setTheme}
          onClose={() => setProfileSettingsOpen(false)}
        />
      </>
    );
  }

  const activeRoom = app.activeRoom;
  const onlineCount = activeRoom ? Math.max(activeRoom.peerCount, app.activePeers.length) : 0;

  return (
    <>
      <a className="skip-link" href="#message-composer-input">
        Skip to message composer
      </a>

      <div className="app-shell" data-mobile-view={app.mobileView}>
        <Sidebar
          identity={app.identity}
          rooms={app.rooms}
          activeRoomId={app.activeRoomId}
          onSelectRoom={app.selectRoom}
          onOpenCreateRoom={() => setCreateOpen(true)}
          onOpenJoinRoom={() => setJoinOpen(true)}
          onOpenProfileSettings={() => setProfileSettingsOpen(true)}
        />

        <main className="app-main" aria-label="Active conversation">
          {showUpdateBanner && updateStatus ? (
            <div className="banner banner-update" role="status" aria-live="polite">
              <div className="banner-content">
                <span
                  className="status-dot"
                  data-status={
                    updateStatus.state === 'downloading' ? 'syncing' : 'connected'
                  }
                />
                <span>
                  {updateStatus.state === 'available' ? (
                    <>
                      Update{' '}
                      <span className="mono">
                        v{updateStatus.latestVersion ?? 'new'}
                      </span>{' '}
                      available
                    </>
                  ) : updateStatus.state === 'downloading' ? (
                    <>
                      Downloading update{' '}
                      <span className="mono">
                        v{updateStatus.latestVersion ?? ''}
                      </span>
                      …
                      {typeof updateStatus.progress === 'number' ? (
                        <span className="mono tabular-nums">
                          {' '}
                          {Math.round(updateStatus.progress)}%
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <>
                      Update{' '}
                      <span className="mono">
                        v{updateStatus.latestVersion ?? 'new'}
                      </span>{' '}
                      ready
                    </>
                  )}
                </span>
              </div>
              <div className="banner-actions">
                {updateStatus.state === 'available' &&
                updateStatus.requiresNativeInstall ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleApplyUpdate}
                  >
                    Download release
                  </button>
                ) : null}
                {updateStatus.state === 'ready' ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleApplyUpdate}
                  >
                    Restart to update
                  </button>
                ) : null}
                {updateStatus.state !== 'downloading' ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => setDismissedUpdateKey(updateKey)}
                    aria-label="Dismiss update notice"
                  >
                    <IconClose size={15} />
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {app.error ? (
            <div className="banner banner-error" role="alert">
              <div className="banner-content">
                <IconAlert size={16} style={{ flexShrink: 0 }} />
                <span>{app.error.message}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={app.dismissError}
                aria-label="Dismiss error"
              >
                <IconClose size={15} />
              </button>
            </div>
          ) : null}

          {activeRoom ? (
            <div className="room-workspace">
              <div className="room-conversation">
                <header className="room-header">
                  <div className="room-header-left">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon mobile-back-btn"
                      onClick={() => app.setMobileView('list')}
                      aria-label="Back to rooms"
                    >
                      <IconArrowLeft size={18} />
                    </button>
                    <div className="room-header-title-row">
                      <h1 className="room-header-title truncate">
                        # {activeRoom.name}
                      </h1>
                      {onlineCount > 0 ? (
                        <span className="room-header-online mono tabular-nums">
                          {onlineCount} online
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="room-header-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      onClick={() => setRoomSidebarOpen((open) => !open)}
                      aria-label="Toggle room details"
                      aria-expanded={roomSidebarOpen}
                      title="Room details"
                    >
                      <IconPanelRight size={18} />
                    </button>
                  </div>
                </header>

                {queuedCount > 0 ? (
                  <div className="banner banner-syncing" role="status">
                    <div className="banner-content">
                      <span className="status-dot" data-status="syncing" />
                      <span>
                        Offline — {queuedCount}{' '}
                        {queuedCount === 1 ? 'message' : 'messages'} queued locally.
                        They will sync automatically when a peer connects.
                      </span>
                    </div>
                  </div>
                ) : null}

                <MessageStream
                  room={activeRoom}
                  identity={app.identity}
                  messages={app.activeMessages}
                  onOpenManualPair={() => setPairModal({ open: true, tab: 'manual' })}
                />

                <Composer
                  roomName={activeRoom.name}
                  onSend={async (content) => {
                    await app.sendMessage(activeRoom.id, content);
                  }}
                />
              </div>

              <RoomSidebar
                open={roomSidebarOpen}
                room={activeRoom}
                peers={app.activePeers}
                onClose={() => setRoomSidebarOpen(false)}
                onOpenManualPair={() => setPairModal({ open: true, tab: 'manual' })}
                onOpenDeleteDialog={() => setDeleteDialogOpen(true)}
              />
            </div>
          ) : (
            <div className="empty-state">
              <div>
                <h1 className="empty-state-title">No room selected</h1>
                <p className="empty-state-desc">
                  Create an encrypted P2P room or paste an invite link from a peer to
                  begin messaging.
                </p>
              </div>
              <div className="empty-state-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setCreateOpen(true)}
                >
                  <IconPlus size={15} />
                  <span>New room</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setJoinOpen(true)}
                >
                  <IconLink size={15} />
                  <span>Join room</span>
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      <CreateRoomModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={async (name) => {
          await app.createRoom(name);
        }}
      />

      <JoinRoomModal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        onJoin={async (invite) => {
          await app.joinRoom(invite);
        }}
      />

      <InvitePairModal
        open={pairModal.open}
        initialTab={pairModal.tab}
        room={activeRoom}
        peers={app.activePeers}
        onClose={() => setPairModal((prev) => ({ ...prev, open: false }))}
        onCreateManualOffer={app.createManualOffer}
        onAcceptManualOffer={app.acceptManualOffer}
        onAcceptManualAnswer={app.acceptManualAnswer}
      />

      <ProfileSettingsModal
        open={profileSettingsOpen}
        identity={app.identity}
        theme={app.theme}
        updater={updater}
        updateStatus={updateStatus}
        onUpdateDisplayName={app.updateDisplayName}
        onCheckForUpdates={handleCheckForUpdates}
        onApplyUpdate={handleApplyUpdate}
        onSelectTheme={app.setTheme}
        onClose={() => setProfileSettingsOpen(false)}
      />

      <ConfirmDialog
        open={deleteDialogOpen && activeRoom !== null}
        title={activeRoom ? `Leave or delete #${activeRoom.name}?` : 'Delete room?'}
        description="Messages are stored only on your devices. Deleting this room permanently removes local history and room keys from this device. Leaving disconnects active peers while keeping your local archive."
        secondaryActionLabel="Disconnect only"
        onSecondaryAction={async () => {
          if (!activeRoom) return;
          setDeleteDialogOpen(false);
          setRoomSidebarOpen(false);
          await app.leaveRoom(activeRoom.id);
        }}
        confirmLabel="Delete Local History"
        onConfirm={async () => {
          if (!activeRoom) return;
          setDeleteDialogOpen(false);
          setRoomSidebarOpen(false);
          await app.deleteRoom(activeRoom.id);
        }}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </>
  );
}
