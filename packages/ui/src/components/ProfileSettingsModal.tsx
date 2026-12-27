import { useEffect, useState, type FormEvent } from 'react';
import {
  APP_VERSION,
  type AppUpdater,
  type PeerIdentity,
  type UpdateStatus,
} from '@rogue-network/shared';
import type { ThemePreference } from '../hooks/useRogueApp.js';
import { copyText } from '../utils/format.js';
import { IconCheck, IconCopy, IconMonitor, IconMoon, IconSun } from './Icons.js';
import { Modal } from './Modal.js';

export interface ProfileSettingsModalProps {
  open: boolean;
  identity: PeerIdentity | null;
  theme: ThemePreference;
  updater?: AppUpdater;
  updateStatus?: UpdateStatus | null;
  onUpdateDisplayName?: (displayName: string) => Promise<void>;
  onCheckForUpdates?: () => void;
  onApplyUpdate?: () => void;
  onSelectTheme: (theme: ThemePreference) => void;
  onClose: () => void;
}

function formatUpdateSummary(
  status: UpdateStatus | null | undefined,
  currentVersion: string,
): string {
  if (!status || status.state === 'idle') {
    return `Version v${currentVersion}`;
  }
  switch (status.state) {
    case 'checking':
      return 'Checking for updates…';
    case 'up-to-date':
      return `Up to date (v${status.currentVersion})`;
    case 'available':
      return status.latestVersion
        ? `Update v${status.latestVersion} available`
        : 'Update available';
    case 'downloading': {
      const pct =
        typeof status.progress === 'number'
          ? ` (${Math.round(status.progress)}%)`
          : '';
      return status.latestVersion
        ? `Downloading v${status.latestVersion}…${pct}`
        : `Downloading update…${pct}`;
    }
    case 'ready':
      return status.latestVersion
        ? `Update v${status.latestVersion} ready to install`
        : 'Update ready to install';
    case 'error':
      return status.error ? `Update check failed: ${status.error}` : 'Update check failed';
  }
}

export function ProfileSettingsModal({
  open,
  identity,
  theme,
  updater,
  updateStatus,
  onUpdateDisplayName,
  onCheckForUpdates,
  onApplyUpdate,
  onSelectTheme,
  onClose,
}: ProfileSettingsModalProps) {
  const [draftName, setDraftName] = useState(identity?.displayName ?? '');
  const [savingName, setSavingName] = useState(false);
  const [savedNameNotice, setSavedNameNotice] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);

  useEffect(() => {
    if (open && identity) {
      setDraftName(identity.displayName);
      setSavedNameNotice(false);
    }
  }, [open, identity]);

  const currentVersion = updater?.getCurrentVersion() ?? APP_VERSION;
  const isChecking = updateStatus?.state === 'checking';
  const isDownloading = updateStatus?.state === 'downloading';
  const canApply =
    updateStatus?.state === 'ready' ||
    (updateStatus?.state === 'available' && Boolean(updateStatus.requiresNativeInstall));

  const trimmedDraft = draftName.trim();
  const isNameDirty = Boolean(identity && trimmedDraft && trimmedDraft !== identity.displayName);

  const handleSaveName = async (event: FormEvent) => {
    event.preventDefault();
    if (!onUpdateDisplayName || !isNameDirty) return;
    setSavingName(true);
    try {
      await onUpdateDisplayName(trimmedDraft);
      setSavedNameNotice(true);
      window.setTimeout(() => setSavedNameNotice(false), 1800);
    } finally {
      setSavingName(false);
    }
  };

  const handleCopyFp = async () => {
    if (!identity) return;
    const ok = await copyText(identity.fingerprint);
    if (ok) {
      setCopiedFp(true);
      window.setTimeout(() => setCopiedFp(false), 1800);
    }
  };

  return (
    <Modal
      open={open}
      title="Profile & Settings"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="kv-list">
        {identity ? (
          <div className="kv-item">
            <span className="kv-label">Profile</span>
            {onUpdateDisplayName ? (
              <form onSubmit={handleSaveName} className="profile-name-form">
                <label className="sr-only" htmlFor="profile-display-name">
                  Display handle
                </label>
                <input
                  id="profile-display-name"
                  type="text"
                  className="input"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={48}
                  placeholder="Display handle"
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!isNameDirty || savingName}
                >
                  {savingName ? 'Saving…' : savedNameNotice ? 'Saved' : 'Save'}
                </button>
              </form>
            ) : null}
            <div className="fingerprint-row" style={{ marginTop: 'var(--space-2)' }}>
              <span className="fingerprint-value">{identity.fingerprint}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleCopyFp}
              >
                {copiedFp ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span>{copiedFp ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        ) : null}

        <div className="kv-item">
          <span className="kv-label">Appearance</span>
          <div className="theme-selector" role="group" aria-label="Color theme">
            <button
              type="button"
              className="mode-tab"
              aria-pressed={theme === 'system'}
              onClick={() => onSelectTheme('system')}
            >
              <IconMonitor size={14} />
              <span>System</span>
            </button>
            <button
              type="button"
              className="mode-tab"
              aria-pressed={theme === 'light'}
              onClick={() => onSelectTheme('light')}
            >
              <IconSun size={14} />
              <span>Light</span>
            </button>
            <button
              type="button"
              className="mode-tab"
              aria-pressed={theme === 'dark'}
              onClick={() => onSelectTheme('dark')}
            >
              <IconMoon size={14} />
              <span>Dark</span>
            </button>
          </div>
        </div>

        <div className="kv-item">
          <span className="kv-label">App &amp; Updates</span>
          <div className="update-row">
            <span className="mono" style={{ fontSize: 'var(--text-sm)' }}>
              v{currentVersion}
            </span>
            {updater ? (
              <div className="banner-actions">
                {canApply && onApplyUpdate ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={onApplyUpdate}
                  >
                    {updateStatus?.state === 'ready'
                      ? 'Restart to update'
                      : 'Download release'}
                  </button>
                ) : null}
                {onCheckForUpdates ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onCheckForUpdates}
                    disabled={isChecking || isDownloading}
                  >
                    {isChecking ? 'Checking…' : 'Check for updates'}
                  </button>
                ) : null}
              </div>
            ) : (
              <span className="field-hint">Web build updates automatically on reload</span>
            )}
          </div>
          {updater && updateStatus && updateStatus.state !== 'idle' ? (
            <span
              className={
                updateStatus.state === 'error' ? 'field-error' : 'field-hint mono'
              }
            >
              {formatUpdateSummary(updateStatus, currentVersion)}
            </span>
          ) : null}
        </div>

        <div className="kv-item">
          <span className="kv-label">Privacy &amp; Boundaries</span>
          <p className="kv-value">
            <strong>E2E Encryption:</strong> Messages are encrypted with AES-256-GCM
            (HKDF-SHA-256 room key) and signed with ECDSA P-256 over WebRTC DTLS
            DataChannels.
          </p>
          <p className="kv-value">
            <strong>7-Day Rolling Sync:</strong> Your devices are the sole source of
            truth. Messages persist in local IndexedDB, reconcile on reconnect, and are
            automatically pruned after 7 days (a modified peer or screenshot could still
            retain older text).
          </p>
          <p className="kv-value">
            <strong>Network Trade-Offs:</strong> Public Nostr relays exchange signaling
            metadata only (or use Manual Direct Pair for zero relays). Direct WebRTC
            connections expose your IP address to connected room peers unless routed over
            a VPN.
          </p>
        </div>
      </div>
    </Modal>
  );
}
