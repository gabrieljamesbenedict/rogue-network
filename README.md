# Rogue Network

Private, local-first peer-to-peer text messaging over WebRTC DataChannels.

No central message database, no user accounts, and no phone numbers. Peers connect directly via WebRTC with application-layer end-to-end encryption (AES-256-GCM) and ECDSA P-256 message signing.

## Downloads and Live App

- **Web App (GitHub Pages):** https://gabrieljamesbenedict.github.io/rogue-network/
- **Desktop (Windows, Linux, macOS) and Android APK:** https://github.com/gabrieljamesbenedict/rogue-network/releases

## How It Works

1. **Local Cryptographic Identity:** On first launch, your device generates an ECDSA P-256 keypair in IndexedDB via the Web Crypto API. Your peer ID is the SHA-256 hash of your public key, displayed as a 16-character grouped fingerprint (e.g. `A4F2-9C18-3E0B-7D41`).
2. **End-to-End Encryption:** Each room has a 256-bit random secret shared only in the invite code (`rogue://v1/...`) or URL fragment (`#join=...`, which browsers do not transmit to HTTP servers). Room keys are derived with HKDF-SHA-256 and every message and sync packet is encrypted with AES-256-GCM (on top of WebRTC DTLS) and signed with the sender's ECDSA P-256 key.
3. **Serverless Discovery + Manual Fallback:**
   - **Automatic signaling:** Peers discover each other via public Nostr relays (`trystero`) using a domain-separated SHA-256 topic hash. Relays never see plaintext room names, room secrets, or message contents.
   - **Manual Direct Pair (zero relays):** Peers can exchange a WebRTC SDP offer and answer out-of-band to establish a direct DataChannel with no signaling relays involved.
4. **7-Day Rolling Local-First Sync:** Messages sent when no peers are connected are persisted locally in IndexedDB as `pending`. When a peer connects over automatic signaling or manual SDP, both sides exchange compact message-ID manifests and sync missing encrypted messages in deterministic `(timestamp, id)` order with future clock-skew clamping. Messages older than 7 days are automatically pruned locally and dropped on sync so offline devices cannot resurrect expired history.
5. **Automatic Updates:**
   - **Web:** Always serves the latest build from GitHub Pages on reload.
   - **Desktop (`electron-updater`):** Windows and Linux builds check GitHub Releases automatically, download updates in the background, and prompt to restart. Unsigned macOS builds check the latest GitHub Release and link directly to the download.
   - **Android (`@capgo/capacitor-updater`):** Checks `latest-web.json` from GitHub Releases, downloads the SHA-256-verified web bundle over the air with automatic rollback protection on failed boot, and falls back to linking the APK release when a native shell upgrade is required.

## Privacy Boundaries

Rogue Network is transparent about what peer-to-peer WebRTC can and cannot hide:

- **Direct IP visibility:** Standard WebRTC peer-to-peer connections expose your IP address to connected peers in the same room and to public STUN servers used for NAT traversal. Use a VPN or Tor-capable tunnel if IP anonymity is required.
- **Signaling relay metadata:** When using automatic signaling, public Nostr relays observe your IP address, connection timing, and the opaque SHA-256 room topic hash (never plaintext room names, secrets, or messages). Use **Manual Direct Pair** to avoid signaling relays altogether.
- **Web host trust:** The hosted Web version is served as static files from GitHub Pages. For reduced trust in web delivery, install the standalone Desktop or Android release from GitHub Releases or build from source.
- **Local storage:** Keys, room metadata, and message history are stored only on your device (IndexedDB). Clearing browser data or deleting a room permanently removes local history; there is no cloud backup.

## Repository Structure

```text
packages/
  shared/     @rogue-network/shared   Domain types, TransportAdapter contract, Web Crypto primitives
  p2p-core/   @rogue-network/p2p-core IndexedDB storage, WebRTC/Trystero + manual SDP adapter, mock adapter
  ui/         @rogue-network/ui       Shared React 18 UI and handcrafted OKLCH CSS design system
apps/
  web/        @rogue-network/web      Vite web client (GitHub Pages + base renderer for desktop/mobile)
  desktop/    @rogue-network/desktop  Electron wrapper and electron-builder packaging (Win/Linux/macOS)
  mobile/     @rogue-network/mobile   Capacitor 7 Android project and Gradle release signing config
```

See [DESIGN.md](DESIGN.md) for the UI architecture, color tokens, and interaction specification.

## Local Development

Requirements: Node.js 20+ (and Java 21 + Android SDK only if building the Android APK locally).

```bash
# Install all workspace dependencies
npm install

# Build shared libraries and web client
npm run build --workspace=@rogue-network/shared
npm run build --workspace=@rogue-network/p2p-core
npm run build --workspace=@rogue-network/ui
npm run build:web

# Typecheck and run unit tests
npm run typecheck
npm test

# Start the web dev server (append ?transport=mock for deterministic multi-tab testing)
npm run dev --workspace=@rogue-network/web
```

### Desktop Packaging

```bash
npm run build:desktop
npm run dist --workspace=@rogue-network/desktop
```

Installers are written to `apps/desktop/release/`.

### Android Sync & Build

```bash
npm run build:web
npm run sync --workspace=@rogue-network/mobile
cd apps/mobile/android && ./gradlew assembleRelease
```
