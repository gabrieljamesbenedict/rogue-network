import { useState, type FormEvent } from 'react';
import type { PeerIdentity, RoomInvite } from '@rogue-network/shared';
import type { ThemePreference } from '../hooks/useRogueApp.js';
import { copyText } from '../utils/format.js';
import {
  IconCheck,
  IconCopy,
  IconLink,
  IconMoon,
  IconPlus,
  IconRadio,
  IconShield,
  IconSun,
} from './Icons.js';

export interface OnboardingViewProps {
  identity: PeerIdentity;
  pendingInvite: { url: string; preview: RoomInvite } | null;
  theme: ThemePreference;
  onCycleTheme: () => void;
  onOpenPrivacy: () => void;
  onComplete: (options: {
    displayName: string;
    mode: 'create' | 'join';
    roomName?: string;
    inviteInput?: string;
  }) => Promise<void>;
}

export function OnboardingView({
  identity,
  pendingInvite,
  theme,
  onCycleTheme,
  onOpenPrivacy,
  onComplete,
}: OnboardingViewProps) {
  const [displayName, setDisplayName] = useState(
    identity.displayName === 'Rogue Peer' ? '' : identity.displayName,
  );
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [roomName, setRoomName] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [copiedFp, setCopiedFp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleCopyFingerprint = async () => {
    const ok = await copyText(identity.fingerprint);
    if (ok) {
      setCopiedFp(true);
      window.setTimeout(() => setCopiedFp(false), 1800);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setFormError('Choose a local display handle so peers know who is speaking.');
      return;
    }

    if (!pendingInvite) {
      if (mode === 'create' && !roomName.trim()) {
        setFormError('Enter a name for your first room.');
        return;
      }
      if (mode === 'join' && !inviteInput.trim()) {
        setFormError('Paste a rogue://v1/ invite code or #join= link.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await onComplete({
        displayName: trimmedName,
        mode,
        roomName: roomName.trim() || undefined,
        inviteInput: inviteInput.trim() || undefined,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="onboarding-page">
      <main className="onboarding-sheet">
        <div className="onboarding-header">
          <div className="brand-mark">
            <IconRadio size={18} />
            <span>Rogue Network</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onCycleTheme}
            aria-label={`Switch theme (current: ${theme})`}
            title={`Theme: ${theme}`}
          >
            {theme === 'dark' ? <IconMoon size={16} /> : <IconSun size={16} />}
          </button>
        </div>

        <div>
          <h1 className="onboarding-title">Local identity ready</h1>
          <p className="onboarding-subtitle">
            An ECDSA P-256 keypair was generated on this device. No account, phone number,
            or central server is used.
          </p>
        </div>

        <div className="fingerprint-block">
          <span className="kv-label">Device Fingerprint</span>
          <div className="fingerprint-row">
            <span className="fingerprint-value">{identity.fingerprint}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCopyFingerprint}
              aria-label="Copy device fingerprint"
            >
              {copiedFp ? <IconCheck size={14} /> : <IconCopy size={14} />}
              <span>{copiedFp ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="kv-list" noValidate>
          <div className="field">
            <label className="field-label" htmlFor="onboarding-display-name">
              Display handle
            </label>
            <input
              id="onboarding-display-name"
              type="text"
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. marta, field-unit-2"
              autoComplete="nickname"
              maxLength={48}
              autoFocus
            />
            <span className="field-hint">
              Stored locally and shared only with peers in your rooms. Editable anytime.
            </span>
          </div>

          {pendingInvite ? (
            <div className="onboarding-invite-notice">
              Joining invited room: <strong># {pendingInvite.preview.roomName}</strong>
            </div>
          ) : (
            <>
              <div className="onboarding-mode-tabs" role="group" aria-label="First room action">
                <button
                  type="button"
                  className="mode-tab"
                  aria-pressed={mode === 'create'}
                  onClick={() => {
                    setMode('create');
                    setFormError(null);
                  }}
                >
                  <IconPlus size={15} />
                  <span>Create room</span>
                </button>
                <button
                  type="button"
                  className="mode-tab"
                  aria-pressed={mode === 'join'}
                  onClick={() => {
                    setMode('join');
                    setFormError(null);
                  }}
                >
                  <IconLink size={15} />
                  <span>Join invite</span>
                </button>
              </div>

              {mode === 'create' ? (
                <div className="field">
                  <label className="field-label" htmlFor="onboarding-room-name">
                    First room name
                  </label>
                  <input
                    id="onboarding-room-name"
                    type="text"
                    className="input"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="e.g. field-ops"
                    maxLength={64}
                  />
                </div>
              ) : (
                <div className="field">
                  <label className="field-label" htmlFor="onboarding-invite-code">
                    Invite code or URL
                  </label>
                  <textarea
                    id="onboarding-invite-code"
                    className="textarea textarea-mono"
                    rows={3}
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    placeholder="rogue://v1/... or https://...#join=..."
                  />
                </div>
              )}
            </>
          )}

          {formError ? (
            <p className="field-error" role="alert">
              {formError}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? 'Initializing…'
              : pendingInvite
                ? 'Enter & Join Room'
                : mode === 'create'
                  ? 'Create Identity & Room'
                  : 'Create Identity & Join'}
          </button>
        </form>

        <div className="onboarding-footer">
          <span>AES-256-GCM + WebRTC DTLS</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onOpenPrivacy}
          >
            <IconShield size={14} />
            <span>Privacy &amp; Architecture</span>
          </button>
        </div>
      </main>
    </div>
  );
}
