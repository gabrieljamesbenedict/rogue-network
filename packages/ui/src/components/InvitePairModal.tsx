import { useEffect, useState } from 'react';
import type { ManualSignalPayload, PeerInfo, Room } from '@rogue-network/shared';
import { copyText, getRoomInviteCode, getRoomShareUrl } from '../utils/format.js';
import {
  IconCheck,
  IconCopy,
  IconLink,
  IconLock,
  IconTerminal,
  IconUsers,
} from './Icons.js';
import { Modal } from './Modal.js';

export type InvitePairTab = 'invite' | 'manual';

export interface InvitePairModalProps {
  open: boolean;
  initialTab?: InvitePairTab;
  room: Room | null;
  peers: PeerInfo[];
  onClose: () => void;
  onCreateManualOffer: (roomId: string) => Promise<ManualSignalPayload>;
  onAcceptManualOffer: (
    roomId: string,
    offerSignal: string,
  ) => Promise<ManualSignalPayload>;
  onAcceptManualAnswer: (roomId: string, answerSignal: string) => Promise<void>;
}

export function InvitePairModal({
  open,
  initialTab = 'invite',
  room,
  peers,
  onClose,
  onCreateManualOffer,
  onAcceptManualOffer,
  onAcceptManualAnswer,
}: InvitePairModalProps) {
  const [tab, setTab] = useState<InvitePairTab>(initialTab);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Manual Direct Pair state
  const [pairRole, setPairRole] = useState<'offerer' | 'answerer'>('offerer');
  const [localSignal, setLocalSignal] = useState<string>('');
  const [remoteSignal, setRemoteSignal] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairStatus, setPairStatus] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setPairError(null);
      setPairStatus(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    setLocalSignal('');
    setRemoteSignal('');
    setPairError(null);
    setPairStatus(null);
  }, [room?.id, pairRole]);

  if (!room) return null;

  const inviteCode = getRoomInviteCode(room);
  const shareUrl = getRoomShareUrl(room);

  const handleCopy = async (key: string, value: string) => {
    const ok = await copyText(value);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleGenerateOffer = async () => {
    setBusy(true);
    setPairError(null);
    setPairStatus(null);
    try {
      const offer = await onCreateManualOffer(room.id);
      setLocalSignal(offer.encoded);
      setPairStatus('Offer generated. Send this payload to your peer and paste their answer below.');
    } catch (err) {
      setPairError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyAnswer = async () => {
    const trimmed = remoteSignal.trim();
    if (!trimmed) {
      setPairError('Paste the remote peer answer payload first.');
      return;
    }
    setBusy(true);
    setPairError(null);
    setPairStatus(null);
    try {
      await onAcceptManualAnswer(room.id, trimmed);
      setPairStatus('Remote answer applied. Direct WebRTC DataChannel handshake initiated.');
      setRemoteSignal('');
    } catch (err) {
      setPairError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptOffer = async () => {
    const trimmed = remoteSignal.trim();
    if (!trimmed) {
      setPairError('Paste the remote peer offer payload first.');
      return;
    }
    setBusy(true);
    setPairError(null);
    setPairStatus(null);
    try {
      const answer = await onAcceptManualOffer(room.id, trimmed);
      setLocalSignal(answer.encoded);
      setPairStatus('Answer generated. Send this payload back to the peer who created the offer.');
    } catch (err) {
      setPairError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`Room access — #${room.name}`}
      onClose={onClose}
      tabs={
        <div className="tab-list" role="tablist" aria-label="Room pairing options">
          <button
            type="button"
            role="tab"
            className="tab-button"
            aria-selected={tab === 'invite'}
            onClick={() => setTab('invite')}
          >
            <IconLink size={15} />
            <span>Share Invite</span>
          </button>
          <button
            type="button"
            role="tab"
            className="tab-button"
            aria-selected={tab === 'manual'}
            onClick={() => setTab('manual')}
          >
            <IconTerminal size={15} />
            <span>Manual Direct Pair (No Relays)</span>
          </button>
        </div>
      }
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      {tab === 'invite' ? (
        <div className="kv-list">
          <div className="notice-box">
            <IconLock size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
            Messages are encrypted end-to-end with AES-256-GCM derived from this room&apos;s
            256-bit secret and signed with each peer&apos;s ECDSA P-256 key. Anyone with the
            invite link or code can join and read new messages.
          </div>

          <div className="field">
            <span className="field-label">Web invite link</span>
            <div className="invite-code-box">{shareUrl}</div>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleCopy('url', shareUrl)}
              >
                {copiedKey === 'url' ? <IconCheck size={15} /> : <IconLink size={15} />}
                <span>{copiedKey === 'url' ? 'Invite Link Copied' : 'Copy Invite Link'}</span>
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field-label">Desktop &amp; mobile invite code</span>
            <div className="invite-code-box">{inviteCode}</div>
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleCopy('code', inviteCode)}
              >
                {copiedKey === 'code' ? <IconCheck size={15} /> : <IconCopy size={15} />}
                <span>{copiedKey === 'code' ? 'Code Copied' : 'Copy rogue://v1/ Code'}</span>
              </button>
            </div>
          </div>

          <div className="kv-item">
            <span className="kv-label">Signaling Topic Hash (SHA-256)</span>
            <span className="mono" style={{ fontSize: 'var(--text-xs)', wordBreak: 'break-all' }}>
              {room.topicHash}
            </span>
          </div>

          <div className="kv-item">
            <span className="kv-label">
              <IconUsers size={12} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 5 }} />
              Connected Peers ({peers.length})
            </span>
            {peers.length === 0 ? (
              <span className="field-hint">
                No peers connected yet. Share the invite above or use Manual Direct Pair.
              </span>
            ) : (
              <div className="peer-chip-list">
                {peers.map((peer) => (
                  <span key={peer.peerId} className="peer-chip">
                    <span className="status-dot" data-status="connected" />
                    <span>{peer.displayName}</span>
                    <span className="mono muted">{peer.fingerprint}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="kv-list">
          <p className="field-hint">
            Establish a direct WebRTC DataChannel without signaling relays by exchanging
            SDP offer/answer payloads over any out-of-band channel.
          </p>

          <div className="onboarding-mode-tabs" role="group" aria-label="Manual SDP role">
            <button
              type="button"
              className="mode-tab"
              aria-pressed={pairRole === 'offerer'}
              onClick={() => setPairRole('offerer')}
            >
              Start handshake (Offer)
            </button>
            <button
              type="button"
              className="mode-tab"
              aria-pressed={pairRole === 'answerer'}
              onClick={() => setPairRole('answerer')}
            >
              Respond to offer (Answer)
            </button>
          </div>

          {pairRole === 'offerer' ? (
            <>
              <div className="step-box">
                <div className="step-header">
                  <span className="step-title">Step 1 — Generate local SDP offer</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleGenerateOffer}
                    disabled={busy}
                  >
                    {busy ? 'Generating…' : localSignal ? 'Regenerate' : 'Create Offer'}
                  </button>
                </div>
                {localSignal ? (
                  <>
                    <textarea
                      readOnly
                      className="textarea textarea-mono"
                      rows={3}
                      value={localSignal}
                      aria-label="Local SDP offer payload"
                    />
                    <div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleCopy('offer', localSignal)}
                      >
                        {copiedKey === 'offer' ? <IconCheck size={14} /> : <IconCopy size={14} />}
                        <span>{copiedKey === 'offer' ? 'Offer Copied' : 'Copy Offer Payload'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <span className="field-hint">
                    Click &ldquo;Create Offer&rdquo; to gather ICE candidates and build a copyable offer payload.
                  </span>
                )}
              </div>

              <div className="step-box">
                <span className="step-title">Step 2 — Paste remote SDP answer</span>
                <textarea
                  className="textarea textarea-mono"
                  rows={3}
                  value={remoteSignal}
                  onChange={(e) => setRemoteSignal(e.target.value)}
                  placeholder="Paste the encoded SDP answer from your peer…"
                  aria-label="Remote SDP answer payload"
                />
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleApplyAnswer}
                    disabled={busy || !remoteSignal.trim()}
                  >
                    {busy ? 'Connecting…' : 'Connect Peer'}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="step-box">
                <span className="step-title">Step 1 — Paste remote SDP offer</span>
                <textarea
                  className="textarea textarea-mono"
                  rows={3}
                  value={remoteSignal}
                  onChange={(e) => setRemoteSignal(e.target.value)}
                  placeholder="Paste the encoded SDP offer from your peer…"
                  aria-label="Remote SDP offer payload"
                />
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleAcceptOffer}
                    disabled={busy || !remoteSignal.trim()}
                  >
                    {busy ? 'Generating answer…' : 'Accept Offer & Create Answer'}
                  </button>
                </div>
              </div>

              {localSignal ? (
                <div className="step-box">
                  <span className="step-title">Step 2 — Send local SDP answer back</span>
                  <textarea
                    readOnly
                    className="textarea textarea-mono"
                    rows={3}
                    value={localSignal}
                    aria-label="Local SDP answer payload"
                  />
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleCopy('answer', localSignal)}
                    >
                      {copiedKey === 'answer' ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      <span>{copiedKey === 'answer' ? 'Answer Copied' : 'Copy Answer Payload'}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}

          {pairError ? (
            <p className="field-error" role="alert">
              {pairError}
            </p>
          ) : null}

          {pairStatus ? <p className="success-text">{pairStatus}</p> : null}
        </div>
      )}
    </Modal>
  );
}
