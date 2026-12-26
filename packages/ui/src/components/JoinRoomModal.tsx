import { useState, type FormEvent } from 'react';
import { Modal } from './Modal.js';

export interface JoinRoomModalProps {
  open: boolean;
  onClose: () => void;
  onJoin: (inviteCodeOrUrl: string) => Promise<void>;
}

export function JoinRoomModal({ open, onClose, onJoin }: JoinRoomModalProps) {
  const [invite, setInvite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    setInvite('');
    setError(null);
    onClose();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = invite.trim();
    if (!trimmed) {
      setError('Paste a rogue://v1/ invite code or #join= URL.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onJoin(trimmed);
      setInvite('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Join room from invite"
      onClose={handleClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="join-room-form"
            className="btn btn-primary"
            disabled={submitting || !invite.trim()}
          >
            {submitting ? 'Joining…' : 'Join Room'}
          </button>
        </>
      }
    >
      <form id="join-room-form" onSubmit={handleSubmit} className="kv-list" noValidate>
        <div className="field">
          <label className="field-label" htmlFor="join-invite-input">
            Invite code or share URL
          </label>
          <textarea
            id="join-invite-input"
            className="textarea textarea-mono"
            rows={4}
            value={invite}
            onChange={(e) => setInvite(e.target.value)}
            placeholder="rogue://v1/... or https://...#join=..."
            autoFocus
          />
          <span className="field-hint">
            Supports both desktop/mobile <code>rogue://v1/</code> codes and web{' '}
            <code>#join=</code> links.
          </span>
        </div>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
