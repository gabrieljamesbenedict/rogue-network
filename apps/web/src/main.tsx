import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MockTransportAdapter,
  WebRtcTransportAdapter,
} from '@rogue-network/p2p-core';
import type { TransportAdapter } from '@rogue-network/shared';
import { RogueApp } from '@rogue-network/ui';
import '@rogue-network/ui/styles/tokens.css';
import '@rogue-network/ui/styles/base.css';
import '@rogue-network/ui/styles/app.css';
import { createAppUpdater } from './updaters/createAppUpdater.js';

function createTransportAdapter(): TransportAdapter {
  const params = new URLSearchParams(window.location.search);
  const transportMode = params.get('transport');
  if (transportMode === 'mock') {
    const channelName = params.get('channel') || 'rogue-network-mock-v1';
    return new MockTransportAdapter({
      useBroadcastChannel: true,
      channelName,
    });
  }
  return new WebRtcTransportAdapter();
}

const adapter = createTransportAdapter();
const updater = createAppUpdater();
const rootEl = document.getElementById('root');

if (!rootEl) {
  throw new Error('Root container #root not found.');
}

createRoot(rootEl).render(
  <StrictMode>
    <RogueApp adapter={adapter} updater={updater} />
  </StrictMode>,
);
