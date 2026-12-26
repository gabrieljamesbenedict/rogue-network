import { useMemo, useState } from 'react';
import type { TransportAdapter } from '@rogue-network/shared';
import { useRogueApp } from '../hooks/useRogueApp.js';
import { getConnectionDotStatus, getConnectionLabel } from '../utils/format.js';
import { Composer } from './Composer.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { CreateRoomModal } from './CreateRoomModal.js';
import {
  IconAlert,
  IconArrowLeft,
  IconClose,
  IconLink,
  IconPlus,
  IconRadio,
  IconTrash,
} from './Icons.js';
import { InvitePairModal, type InvitePairTab } from './InvitePairModal.js';
import { JoinRoomModal } from './JoinRoomModal.js';
import { MessageStream } from './MessageStream.js';
import { OnboardingView } from './OnboardingView.js';
import { PrivacySheet } from './PrivacySheet.js';
import { Sidebar } from './Sidebar.js';

export interface RogueAppProps {
  adapter: TransportAdapter;
}

export function RogueApp({ adapter }: RogueAppProps) {
  const app = useRogueApp(adapter);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [pairModal, setPairModal] = useState<{ open: boolean; tab: InvitePairTab }>({
    open: false,
    tab: 'invite',
  });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const queuedCount = useMemo(
    () =>
      app.activeMessages.filter(
        (m) => m.status === 'pending' || m.status === 'sending',
      ).length,
    [app.activeMessages],
  );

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
          onOpenPrivacy={() => setPrivacyOpen(true)}
          onComplete={app.completeOnboarding}
        />
        <PrivacySheet
          open={privacyOpen}
          identity={app.identity}
          theme={app.theme}
          onSelectTheme={app.setTheme}
          onClose={() => setPrivacyOpen(false)}
        />
      </>
    );
  }

  const activeRoom = app.activeRoom;
  const activeDotStatus = activeRoom
    ? getConnectionDotStatus(activeRoom.connectionState, activeRoom.peerCount)
    : 'offline';
  const activeConnectionText = activeRoom
    ? getConnectionLabel(activeRoom.connectionState, activeRoom.peerCount)
    : '';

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
          theme={app.theme}
          onSelectRoom={app.selectRoom}
          onOpenCreateRoom={() => setCreateOpen(true)}
          onOpenJoinRoom={() => setJoinOpen(true)}
          onOpenPrivacy={() => setPrivacyOpen(true)}
          onCycleTheme={app.cycleTheme}
          onUpdateDisplayName={app.updateDisplayName}
        />

        <main className="app-main" aria-label="Active conversation">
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
            <>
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
                  <div className="room-header-title-group">
                    <h1 className="room-header-title truncate">
                      # {activeRoom.name}
                    </h1>
                    <div className="room-status-badge">
                      <span
                        className="status-dot"
                        data-status={activeDotStatus}
                      />
                      <span>{activeConnectionText}</span>
                    </div>
                  </div>
                </div>

                <div className="room-header-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setPairModal({ open: true, tab: 'invite' })}
                    aria-label="Invite or direct pair"
                  >
                    <IconLink size={15} />
                    <span className="room-header-action-label">Invite &amp; Pair</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => setDeleteDialogOpen(true)}
                    aria-label={`Leave or delete ${activeRoom.name}`}
                    title="Leave or delete room"
                  >
                    <IconTrash size={16} />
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
            </>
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

      <PrivacySheet
        open={privacyOpen}
        identity={app.identity}
        theme={app.theme}
        onSelectTheme={app.setTheme}
        onClose={() => setPrivacyOpen(false)}
      />

      <ConfirmDialog
        open={deleteDialogOpen && activeRoom !== null}
        title={activeRoom ? `Leave or delete #${activeRoom.name}?` : 'Delete room?'}
        description="Messages are stored only on your devices. Deleting this room permanently removes local history and room keys from this device. Leaving disconnects active peers while keeping your local archive."
        secondaryActionLabel="Disconnect only"
        onSecondaryAction={async () => {
          if (!activeRoom) return;
          setDeleteDialogOpen(false);
          await app.leaveRoom(activeRoom.id);
        }}
        confirmLabel="Delete Local History"
        onConfirm={async () => {
          if (!activeRoom) return;
          setDeleteDialogOpen(false);
          await app.deleteRoom(activeRoom.id);
        }}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </>
  );
}
