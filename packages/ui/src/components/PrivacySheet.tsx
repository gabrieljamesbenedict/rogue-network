import { useState } from 'react';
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

export interface PrivacySheetProps {
  open: boolean;
  identity: PeerIdentity | null;
  theme: ThemePreference;
  updater?: AppUpdater;
  updateStatus?: UpdateStatus | null;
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

export function PrivacySheet({
  open,
  identity,
  theme,
  updater,
  updateStatus,
  onCheckForUpdates,
  onApplyUpdate,
  onSelectTheme,
  onClose,
}: PrivacySheetProps) {
  const [copiedFp, setCopiedFp] = useState(false);

  const currentVersion = updater?.getCurrentVersion() ?? APP_VERSION;
  const isChecking = updateStatus?.state === 'checking';
  const isDownloading = updateStatus?.state === 'downloading';
  const canApply =
    updateStatus?.state === 'ready' ||
    (updateStatus?.state === 'available' && Boolean(updateStatus.requiresNativeInstall));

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
      title="Privacy & Architecture"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="kv-list">
        <div className="kv-item">
          <span className="kv-label">Version &amp; Updates</span>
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

        {identity ? (
          <div className="kv-item">
            <span className="kv-label">Local Identity Fingerprint</span>
            <div className="fingerprint-row">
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
          <span className="kv-label">7-Day Rolling History (Source of Truth)</span>
          <p className="kv-value">
            Your devices are the sole source of truth. Messages persist locally in
            IndexedDB, reconcile automatically across online and offline devices upon
            reconnect, and are pruned automatically after 7 days so expired history is
            never re-broadcast. As with any honest-client protocol, a modified peer or
            screenshot could still retain older text.
          </p>
        </div>

        <div className="kv-item">
          <span className="kv-label">End-to-End Encryption &amp; Signatures</span>
          <p className="kv-value">
            Every message payload is encrypted with AES-256-GCM (HKDF-SHA-256 key derived
            from the room&apos;s 256-bit secret) and signed with your local ECDSA P-256
            private key, riding over WebRTC DTLS DataChannels.
          </p>
        </div>

        <div className="kv-item">
          <span className="kv-label">Signaling Relays vs. Manual SDP</span>
          <p className="kv-value">
            By default, peers discover each other using a domain-separated SHA-256 topic
            hash on public Nostr relays so no Rogue Network server exists. Relays only
            exchange WebRTC handshake metadata—never plaintext messages. For zero-relay
            operation, use Manual Direct Pair (SDP copy-paste).
          </p>
        </div>

        <div className="kv-item">
          <span className="kv-label">IP Visibility Trade-Off</span>
          <p className="kv-value">
            Direct WebRTC peer connections expose your network IP address to connected
            peers in the same room. Use a VPN or Tor-capable network layer if IP privacy
            against room peers is required.
          </p>
        </div>
      </div>
    </Modal>
  );
}
