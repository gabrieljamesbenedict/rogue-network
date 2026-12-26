import { useState, type FormEvent } from 'react';
import { Modal } from './Modal.js';

export interface CreateRoomModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}

export function CreateRoomModal({ open, onClose, onCreate }: CreateRoomModalProps) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    setName('');
    setError(null);
    onClose();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a room name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreate(trimmed);
      setName('');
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
      title="New encrypted room"
      onClose={handleClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="create-room-form"
            className="btn btn-primary"
            disabled={submitting || !name.trim()}
          >
            {submitting ? 'Creating…' : 'Create Room'}
          </button>
        </>
      }
    >
      <form id="create-room-form" onSubmit={handleSubmit} className="kv-list" noValidate>
        <div className="field">
          <label className="field-label" htmlFor="new-room-name">
            Room name
          </label>
          <input
            id="new-room-name"
            type="text"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. field-ops, lab-notes"
            maxLength={64}
            autoFocus
          />
          <span className="field-hint">
            A random 256-bit room secret is generated locally to derive the AES-256-GCM key.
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
