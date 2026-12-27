# AGENTS.md — Cubiczan OrbitPay

Quick guide for automated evaluators, judges, and coding agents.

## Repository Layout
- `contracts/orbitpay-policy/` — Rust Soroban smart contract (`soroban-sdk = "22.0.8"`) enforcing AP treasury policies on-chain.
- `web/` — Next.js 16 + TypeScript + `@stellar/stellar-sdk` dashboard & API routes (`/api/state`, `/api/propose`, `/api/approve`).
- `deployment.json` — Public Stellar Testnet contract ID, Native SAC address, role public keys, and seeded invoice hashes (no secrets).

## Verification Commands
1. **Contract unit tests & WASM build:**
   ```bash
   cargo test
   stellar contract build
   ```
2. **Web unit tests & production build:**
   ```bash
   cd web && npm install && npm test && npm run build
   ```
3. **Start local demo:**
   ```bash
   cd web && cp .env.example .env.local && npm run dev
   ```
4. **Live deployed demo:** https://cubiczan-orbitpay-stellar.vercel.app