'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataConnection } from 'peerjs';
import Peer from 'peerjs';
import clsx from 'classnames';

interface ChatMessage {
  id: string;
  sender: 'me' | 'partner';
  text: string;
  timestamp: number;
}

const STORAGE_KEY = 'couple-messenger-profile';

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(timestamp));
}

const defaultIceServers = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478?transport=udp' }
];

export function ChatClient() {
  const [myId, setMyId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [ready, setReady] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('Disconnected');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [partnerTyping, setPartnerTyping] = useState(false);

  useEffect(() => {
    const storedProfile = localStorage.getItem(STORAGE_KEY);
    if (!storedProfile) return;
    try {
      const parsed = JSON.parse(storedProfile) as { myId?: string; partnerId?: string } | null;
      if (parsed?.myId) setMyId(parsed.myId);
      if (parsed?.partnerId) setPartnerId(parsed.partnerId);
    } catch (storageError) {
      console.warn('Failed to parse stored profile', storageError);
    }
  }, []);

  const persistProfile = useCallback(
    (profile: { myId: string; partnerId: string }) => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    },
    []
  );

  const tearDownPeer = useCallback(() => {
    connRef.current?.close();
    connRef.current = null;
    peerRef.current?.disconnect();
    peerRef.current?.destroy();
    peerRef.current = null;
  }, []);

  useEffect(() => () => {
      tearDownPeer();
    },
    [tearDownPeer]
  );

  const appendMessage = useCallback((message: ChatMessage) => {
    setMessages((prev) => [...prev, message]);
  }, []);

  const handleConnection = useCallback(
    (conn: DataConnection) => {
      connRef.current = conn;
      setConnectionStatus('Connected');
      setError(null);

      conn.on('data', (payload: unknown) => {
        if (!payload || typeof payload !== 'object') return;
        if (payload && 'type' in (payload as Record<string, unknown>)) {
          const { type } = payload as { type: string; message?: string; timestamp?: number };
          if (type === 'message' && typeof (payload as { message: string }).message === 'string') {
            appendMessage({
              id: crypto.randomUUID(),
              sender: 'partner',
              text: (payload as { message: string; timestamp?: number }).message,
              timestamp: (payload as { timestamp?: number }).timestamp ?? Date.now()
            });
            setPartnerTyping(false);
          }
          if (type === 'typing') {
            setPartnerTyping(true);
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(() => setPartnerTyping(false), 2500);
          }
        }
      });

      conn.on('close', () => {
        setConnectionStatus('Disconnected');
      });

      conn.on('error', (connError) => {
        console.error(connError);
        setError('Connection error, please reconnect.');
        setConnectionStatus('Disconnected');
      });
    },
    [appendMessage]
  );

  const initPeer = useCallback(() => {
    if (!myId.trim()) {
      setError('Enter your ID first.');
      return;
    }

    tearDownPeer();
    setMessages([]);
    setPartnerTyping(false);
    setConnectionStatus('Connecting');
    setError(null);

    const peer = new Peer(myId.trim(), {
      debug: 1,
      config: { iceServers: defaultIceServers }
    });

    peerRef.current = peer;

    peer.on('open', () => {
      setReady(true);
      setConnectionStatus('Ready');
      persistProfile({ myId: myId.trim(), partnerId: partnerId.trim() });

      if (partnerId.trim()) {
        const connection = peer.connect(partnerId.trim(), { reliable: true });
        connection.on('open', () => handleConnection(connection));
        connection.on('error', (connError) => {
          console.error(connError);
          setError('Failed to reach partner. Double-check the Partner ID.');
        });
      }
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => handleConnection(conn));
    });

    peer.on('error', (peerError) => {
      console.error(peerError);
      setError(peerError.message);
      setConnectionStatus('Disconnected');
    });
  }, [handleConnection, myId, partnerId, persistProfile, tearDownPeer]);

  const sendTypingSignal = useMemo(() => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    return () => {
      if (!connRef.current || connRef.current.open === false) return;
      connRef.current.send({ type: 'typing' });
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        timeout = null;
      }, 1000);
    };
  }, []);

  const handleSend = useCallback(() => {
    const text = draft.trim();
    if (!text) return;
    if (!connRef.current || connRef.current.open === false) {
      setError('No connection. Wait until the link is ready or reconnect.');
      return;
    }

    const messagePayload = { type: 'message', message: text, timestamp: Date.now() };

    connRef.current.send(messagePayload);
    appendMessage({
      id: crypto.randomUUID(),
      sender: 'me',
      text,
      timestamp: messagePayload.timestamp
    });
    setDraft('');
  }, [appendMessage, draft]);

  const handleReconnect = useCallback(() => {
    initPeer();
  }, [initPeer]);

  useEffect(() => {
    const keyHandler = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        handleSend();
      }
    };

    window.addEventListener('keydown', keyHandler);
    return () => window.removeEventListener('keydown', keyHandler);
  }, [handleSend]);

  return (
    <div className="chat-shell">
      <div className="card">
        <header className="card__header">
          <h1>Private Messenger</h1>
          <p>Share secret IDs with your partner to chat securely.</p>
        </header>

        <section className="card__section">
          <div className="field-group">
            <label htmlFor="myId">Your ID</label>
            <input
              id="myId"
              value={myId}
              onChange={(event) => setMyId(event.target.value)}
              placeholder="e.g. alex"
            />
          </div>
          <div className="field-group">
            <label htmlFor="partnerId">Partner ID</label>
            <input
              id="partnerId"
              value={partnerId}
              onChange={(event) => setPartnerId(event.target.value)}
              placeholder="e.g. taylor"
            />
          </div>
          <div className="actions">
            <button type="button" onClick={initPeer} className="primary">
              Connect
            </button>
            <button type="button" onClick={handleReconnect} className="secondary">
              Reconnect
            </button>
          </div>
          <div className="status">
            <span className="status__indicator" data-status={connectionStatus.toLowerCase()} />
            <span>{connectionStatus}</span>
          </div>
          {error ? <div className="error-banner">{error}</div> : null}
        </section>

        <section className="chat-window">
          {messages.length === 0 ? (
            <div className="empty-state">
              {ready ? 'Start the conversation!' : 'Connect with your partner to begin chatting.'}
            </div>
          ) : (
            <ul className="message-list">
              {messages.map((message) => (
                <li
                  key={message.id}
                  className={clsx('message', message.sender === 'me' ? 'message--outgoing' : 'message--incoming')}
                >
                  <div className="message__bubble">
                    <span>{message.text}</span>
                  </div>
                  <time>{formatTime(message.timestamp)}</time>
                </li>
              ))}
            </ul>
          )}
          {partnerTyping ? <div className="typing-indicator">Partner is typing...</div> : null}
        </section>

        <section className="composer">
          <textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              sendTypingSignal();
            }}
            placeholder={ready ? 'Type a message…' : 'Connect to start chatting'}
            disabled={!ready}
            rows={2}
          />
          <button type="button" onClick={handleSend} className="primary" disabled={!ready || !draft.trim()}>
            Send
          </button>
        </section>
      </div>

      <style jsx>{`
        .chat-shell {
          width: min(100%, 420px);
          padding: 2rem 1rem;
        }
        .card {
          background: rgba(12, 18, 30, 0.85);
          border-radius: 24px;
          padding: 1.75rem;
          box-shadow: 0 30px 60px rgba(0, 0, 0, 0.35);
          border: 1px solid rgba(255, 255, 255, 0.05);
          backdrop-filter: blur(16px);
        }
        .card__header {
          text-align: center;
          margin-bottom: 1.5rem;
        }
        .card__header h1 {
          margin: 0;
          font-size: 1.75rem;
          letter-spacing: -0.01em;
        }
        .card__header p {
          color: rgba(241, 246, 255, 0.7);
          margin: 0.5rem 0 0;
          font-size: 0.95rem;
        }
        .card__section {
          display: grid;
          gap: 1rem;
          margin-bottom: 1.5rem;
        }
        .field-group {
          display: grid;
          gap: 0.35rem;
        }
        label {
          font-size: 0.85rem;
          font-weight: 600;
          color: rgba(241, 246, 255, 0.8);
        }
        input,
        textarea {
          font: inherit;
          padding: 0.75rem 0.9rem;
          border-radius: 12px;
          border: 1px solid rgba(255, 255, 255, 0.12);
          background: rgba(8, 12, 21, 0.9);
          color: inherit;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        input:focus,
        textarea:focus {
          outline: none;
          border-color: rgba(102, 153, 255, 0.7);
          box-shadow: 0 0 0 4px rgba(102, 153, 255, 0.15);
        }
        textarea[disabled] {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .actions {
          display: flex;
          gap: 0.75rem;
          justify-content: space-between;
        }
        button {
          font: inherit;
          border: none;
          border-radius: 12px;
          padding: 0.7rem 1.2rem;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.2s ease, background 0.2s ease;
        }
        button.primary {
          background: linear-gradient(135deg, #4c6ef5, #7950f2);
          color: white;
          box-shadow: 0 12px 24px rgba(76, 110, 245, 0.35);
        }
        button.primary:disabled {
          opacity: 0.5;
          cursor: not-allowed;
          box-shadow: none;
        }
        button.secondary {
          background: rgba(255, 255, 255, 0.08);
          color: rgba(255, 255, 255, 0.85);
          border: 1px solid rgba(255, 255, 255, 0.12);
        }
        button:hover:not(:disabled) {
          transform: translateY(-1px);
        }
        .status {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          font-size: 0.9rem;
          color: rgba(241, 246, 255, 0.8);
        }
        .status__indicator {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          display: inline-block;
          background: rgba(255, 255, 255, 0.3);
        }
        .status__indicator[data-status='ready'],
        .status__indicator[data-status='connected'] {
          background: #51cf66;
          box-shadow: 0 0 0 4px rgba(81, 207, 102, 0.15);
        }
        .status__indicator[data-status='connecting'] {
          background: #ffd43b;
          box-shadow: 0 0 0 4px rgba(255, 212, 59, 0.1);
        }
        .status__indicator[data-status='disconnected'] {
          background: #ff6b6b;
          box-shadow: 0 0 0 4px rgba(255, 107, 107, 0.15);
        }
        .error-banner {
          background: rgba(255, 107, 107, 0.15);
          border: 1px solid rgba(255, 107, 107, 0.4);
          padding: 0.75rem;
          border-radius: 12px;
          color: #ffa8a8;
          font-size: 0.85rem;
        }
        .chat-window {
          background: rgba(8, 12, 21, 0.55);
          border-radius: 16px;
          padding: 1rem;
          min-height: 260px;
          max-height: 320px;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 0.4rem;
          border: 1px solid rgba(255, 255, 255, 0.05);
        }
        .empty-state {
          margin: auto;
          text-align: center;
          color: rgba(241, 246, 255, 0.6);
        }
        .message-list {
          list-style: none;
          display: flex;
          flex-direction: column;
          gap: 0.75rem;
          margin: 0;
          padding: 0;
        }
        .message {
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
          max-width: 80%;
        }
        .message--outgoing {
          align-self: flex-end;
          text-align: right;
        }
        .message--incoming {
          align-self: flex-start;
        }
        .message__bubble {
          padding: 0.65rem 0.85rem;
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.08);
          line-height: 1.45;
          word-break: break-word;
        }
        .message--outgoing .message__bubble {
          background: linear-gradient(135deg, #5c7cfa, #845ef7);
        }
        time {
          font-size: 0.7rem;
          color: rgba(241, 246, 255, 0.55);
        }
        .typing-indicator {
          font-size: 0.8rem;
          color: rgba(102, 153, 255, 0.85);
          margin-top: 0.5rem;
        }
        .composer {
          margin-top: 1.5rem;
          display: grid;
          gap: 0.75rem;
        }
        .composer textarea {
          resize: none;
          min-height: 72px;
        }
        @media (max-width: 480px) {
          .card {
            padding: 1.25rem;
            border-radius: 20px;
          }
        }
      `}</style>
    </div>
  );
}
