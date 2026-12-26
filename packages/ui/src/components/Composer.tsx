import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { IconSend } from './Icons.js';

export interface ComposerProps {
  roomName: string;
  disabled?: boolean;
  onSend: (content: string) => Promise<void>;
}

export function Composer({ roomName, disabled = false, onSend }: ComposerProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const submitMessage = async () => {
    const trimmed = text.trim();
    if (!trimmed || sending || disabled) return;
    setSending(true);
    try {
      await onSend(trimmed);
      setText('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  return (
    <form className="composer" onSubmit={handleSubmit}>
      <label className="sr-only" htmlFor="message-composer-input">
        Write a message to {roomName}
      </label>
      <textarea
        ref={textareaRef}
        id="message-composer-input"
        className="composer-input"
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={`Write a message to #${roomName}…`}
        disabled={disabled || sending}
      />
      <button
        type="submit"
        className="btn btn-primary"
        disabled={disabled || sending || !text.trim()}
        aria-label="Send message"
      >
        <IconSend size={15} />
        <span>Send</span>
      </button>
    </form>
  );
}
