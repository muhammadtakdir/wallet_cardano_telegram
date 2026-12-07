# Cardano Wallet - Telegram Mini App

A non-custodial Cardano wallet built as a Telegram Mini App. All private keys are encrypted and stored locally on the user's device - we never have access to your funds.

## 🚀 Tech Stack

- **Framework:** Next.js 16 (App Router, Webpack WASM) with TypeScript
- **Styling:** Tailwind CSS (Mobile-first)
- **Cardano SDK:** MeshJS (`@meshsdk/core`, `@meshsdk/react`) & Lucid Evolution (`@lucid-evolution/lucid`)
- **Cardano Node API:** Demeter Blockfrost-compatible API via hardened server-side proxy
- **State Management:** Zustand
- **Telegram Integration:** @twa-dev/sdk
- **Encryption:** CryptoJS (AES-256)
- **Mnemonic:** BIP-39 standard

## 📁 Project Structure

```
/src
├── /app                    # Next.js App Router pages & API routes
│   ├── /api
│   │   ├── /blockfrost/[network]/[...path]/route.ts  # Hardened Demeter/Blockfrost proxy
│   │   ├── /dexhunter      # Swap quote, build, sign, token-info & lucid-sign routes
│   │   ├── /koios          # Stake pools & DRep governance proxies
│   │   └── /user           # Telegram WebApp auth & points API
│   ├── globals.css         # Global styles + Telegram theme vars
│   ├── layout.tsx          # Root layout with providers
│   └── page.tsx            # Main wallet page
├── /components
│   ├── /ui                 # Reusable UI components
│   │   ├── Button.tsx
│   │   ├── Card.tsx
│   │   ├── Input.tsx
│   │   └── PinInput.tsx
│   ├── /wallet             # Wallet-specific components
│   │   ├── BalanceCard.tsx
│   │   ├── MnemonicDisplay.tsx
│   │   ├── TransactionList.tsx
│   │   └── WalletDashboard.tsx
│   └── /providers          # Context providers
│       └── Providers.tsx   # MeshProvider wrapper
├── /hooks
│   ├── useTelegram.ts      # Telegram WebApp integration
│   └── useWalletStore.ts   # Zustand wallet state
└── /lib
    ├── /cardano            # Cardano/MeshJS/Lucid utilities
    │   ├── blockfrost-server.ts  # Server-side Demeter upstream & fallback resolver
    │   ├── mnemonic.ts     # BIP-39 mnemonic functions
    │   ├── types.ts        # Type definitions & network/proxy helpers
    │   └── wallet.ts       # Wallet operations
    └── /storage            # Local storage utilities
        ├── encryption.ts   # AES encryption helpers
        └── index.ts        # Storage helpers
```

## 🛠️ Setup Instructions

### Prerequisites

- Node.js 20+
- npm or yarn
- Demeter Blockfrost Port API keys (get from [https://console.demeter.run](https://console.demeter.run), or via Blockfrost Dashboard 1-click migration)

### Installation

1. **Clone and install dependencies:**
   ```bash
   cd wallet_cardano_telegram
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   
   Edit `.env.local` and add your server-only Demeter endpoints and API keys (do **not** prefix API keys with `NEXT_PUBLIC_`):
   ```env
   NEXT_PUBLIC_CARDANO_NETWORK=mainnet

   # Demeter Blockfrost-compatible endpoints & keys (Server-only — do NOT prefix keys with NEXT_PUBLIC_)
   BLOCKFROST_API_URL_MAINNET=https://cardano-mainnet.blockfrost-m1.demeter.run
   BLOCKFROST_DEMETER_KEY_MAINNET=blockfrost1_your_mainnet_key_here

   BLOCKFROST_API_URL_PREPROD=https://cardano-preprod.blockfrost-m1.demeter.run
   BLOCKFROST_DEMETER_KEY_PREPROD=blockfrost1_your_preprod_key_here

   BLOCKFROST_API_URL_PREVIEW=https://cardano-preview.blockfrost-m1.demeter.run
   BLOCKFROST_DEMETER_KEY_PREVIEW=blockfrost1_your_preview_key_here

   # Optional legacy Blockfrost fallback keys (active until Blockfrost shutdown on Jan 31, 2027)
   # BLOCKFROST_KEY_MAINNET=...
   ```

   #### Blockfrost → Demeter Migration & Deployment Notes
   - **Server-Only Secrets:** Secret keys (`BLOCKFROST_*` and `DEXHUNTER_API_HEADER`) have been moved off `NEXT_PUBLIC_*` variables and `next.config.ts` `env` so they are never bundled into browser JavaScript.
   - **Proxy & Fallback Architecture:** Browser calls automatically route through `/api/blockfrost/{network}/{...path}`, while server routes (`lucid-sign`, `token-info`, `delegate`) call Demeter directly using dual headers (`dmtr-api-key` + `project_id`) with automatic fallback to legacy `blockfrost.io` only on auth/gateway failures (`401`/`403`/`5xx`).
   - **Production Hosting (Vercel / Server):** Update your hosting dashboard Environment Variables to the new server-only `BLOCKFROST_*` names and delete old `NEXT_PUBLIC_BLOCKFROST_*` and `NEXT_PUBLIC_DEXHUNTER_PARTNER_CODE` entries.

3. **Run development server:**
   ```bash
   npm run dev
   ```

4. **Open in browser:**
   Navigate to `http://localhost:3000`

## 🔐 Security Features

- **Client-Side Only Wallet Keys:** All private key operations happen in the browser
- **Zero Client API Key Exposure:** Demeter, Blockfrost, and DexHunter API keys are strictly server-only and excluded from client JavaScript bundles (`nextConfig.env`)
- **Hardened Server API Proxies:** Whitelisted Cardano networks/endpoints, path-traversal & SSRF protection, binary CBOR size limits, `POST` restricted to `tx/submit` & `utils/txs/evaluate`, same-origin (`Sec-Fetch-Site` / `Origin`) enforcement, and per-IP rate limiting
- **Timing-Safe Telegram Auth:** `crypto.timingSafeEqual` HMAC verification with strict `auth_date` replay and future-skew checks
- **AES-256 Encryption:** Mnemonic phrases are encrypted with user PIN
- **PBKDF2 Key Derivation:** 100,000 iterations for secure key derivation
- **No Server Wallet Storage:** We never store or transmit your keys
- **PIN Protection:** Wallet requires PIN to unlock

## 📱 Telegram Integration

### Testing in Telegram

1. Create a bot via [@BotFather](https://t.me/BotFather)
2. Set up a Mini App with your deployed URL
3. Configure the web app URL in BotFather

### Environment Detection

The app automatically detects if it's running inside Telegram and enables:
- Native haptic feedback
- Telegram theme synchronization
- Native popups and alerts
- Viewport management

## 🏗️ Building for Production

```bash
npm run build
```

### Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/your-repo)

```bash
vercel
```

## 📋 Features (Phase 1)

- [x] Environment detection (Telegram vs Browser)
- [x] Generate new wallet (BIP-39 mnemonic)
- [x] Import existing wallet
- [x] PIN encryption for mnemonic storage
- [x] View ADA balance
- [x] View transaction history
- [x] Copy wallet address
- [x] Lock/Unlock wallet
- [x] Mobile-responsive UI

## 🔜 Roadmap (Phase 2+)

- [ ] Send ADA transactions
- [ ] Receive with QR code
- [ ] Native asset support (NFTs, tokens)
- [ ] Escrow smart contract integration
- [ ] Multi-wallet support
- [ ] Transaction signing
- [ ] Address book

## ⚠️ Important Notes

1. **WASM Support:** MeshJS requires WebAssembly. The `next.config.ts` is pre-configured to handle this.

2. **Testnet First:** The app defaults to Cardano Preprod testnet. Change `NEXT_PUBLIC_CARDANO_NETWORK` to `mainnet` for production.

3. **Backup Your Phrase:** Always backup your 24-word recovery phrase. Losing it means losing access to your funds forever.

## 📄 License

MIT License - See LICENSE file for details.

## 🤝 Contributing

Contributions are welcome! Please read our contributing guidelines before submitting PRs.
