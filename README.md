# Cubiczan OrbitPay — Governed AP & Agentic Treasury Settlement Rail on Stellar

**Built by Cubiczan LLC for Stellar Hacks: Full Orbit (December 2026).**

- **Live Demo (Stellar Testnet):** https://cubiczan-orbitpay-stellar.vercel.app
- **Soroban Contract ID (Testnet):** [`CAEMVAW6LKQKGCN3LQBYRWTMH7M5A5H3AACWN4VAKD6ZSRJGA42UIB3K`](https://stellar.expert/explorer/testnet/contract/CAEMVAW6LKQKGCN3LQBYRWTMH7M5A5H3AACWN4VAKD6ZSRJGA42UIB3K)
- **Settlement Asset:** Stellar Testnet Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`)

---

## What It Does & Who It Is For

Finance teams and AI-native enterprises want autonomous agents to process accounts payable (AP) and settle vendor invoices in seconds—without ever handing an AI agent an unrestricted treasury key.

**Cubiczan OrbitPay** puts deterministic financial controls **directly inside a Stellar Soroban smart contract** (`orbitpay-policy`). An autonomous AP agent can propose and settle routine invoices via the Stellar Asset Contract (SAC) only when every on-chain guardrail passes:

1. **CFO Vendor Allowlist:** Payments to any unapproved Stellar address revert on-chain (`Error #7: VendorNotAllowed`).
2. **Cryptographic Duplicate-Invoice Guard:** Every invoice is keyed by its 32-byte SHA-256 hash; replaying an already-settled or rejected invoice reverts on-chain (`Error #8: DuplicateInvoice`).
3. **Per-Invoice Hard Cap:** Any single invoice above `per_invoice_cap` (500 XLM on Testnet) reverts on-chain (`Error #9: ExceedsInvoiceCap`).
4. **Rolling 24-Hour Daily Treasury Limit:** Tracked on-chain by UTC day bucket (`ledger_timestamp / 86400`); breaching the 1,500 XLM daily limit reverts (`Error #10: ExceedsDailyCap`).
5. **Dual-Approval Escalation Threshold:** Invoices `<= 100 XLM` settle atomically in one Soroban call; invoices `> 100 XLM` and `<= 500 XLM` are held on-chain in `PendingApproval` until a separate Controller key signs `approve_invoice`.
6. **Emergency Circuit Breaker:** Admin can pause/unpause all settlements instantly (`set_paused`).

---

## Architecture

```text
+-----------------------+        propose_invoice()        +---------------------------------------+
|  Autonomous AP Agent  | ------------------------------> |  Soroban Smart Contract               |
|  (Role: agent)        |                                 |  orbitpay-policy (14.4 KB WASM)       |
+-----------------------+                                 |                                       |
                                                          |  1. Circuit breaker (!paused)         |
+-----------------------+        approve_invoice()        |  2. CFO Vendor Allowlist              |
|  Controller / CFO     | ------------------------------> |  3. SHA-256 Duplicate Invoice Guard   |
|  (Role: co_approver)  |        reject_invoice()         |  4. Per-Invoice Cap (<= 500 XLM)      |
+-----------------------+                                 |  5. Rolling 24h Daily Cap (1,500 XLM) |
                                                          |  6. Dual-Approval Threshold (100 XLM) |
                                                          +-------------------+-------------------+
                                                                              |
                                                         Native XLM SAC       | Atomic transfer()
                                                         (token::Client)      v
                                                          +---------------------------------------+
                                                          |  Allowlisted Vendor Stellar Accounts  |
                                                          |  + Soroban Events + Horizon Audit Log |
                                                          +---------------------------------------+
```

---

## Verified Stellar Testnet On-Chain References

Every contract call, token transfer, and policy check below is live and verifiable on Stellar Expert (Testnet):

| Artifact | On-Chain ID / Hash | Explorer Link |
| --- | --- | --- |
| **Soroban Policy Contract** | `CAEMVAW6LKQKGCN3LQBYRWTMH7M5A5H3AACWN4VAKD6ZSRJGA42UIB3K` | [View Contract](https://stellar.expert/explorer/testnet/contract/CAEMVAW6LKQKGCN3LQBYRWTMH7M5A5H3AACWN4VAKD6ZSRJGA42UIB3K) |
| **Contract Init (`init`)** | `f86a23bc1e91de50837e69866dc474624bec065ec1f5d4b4369721e5f636a3ca` | [View Tx](https://stellar.expert/explorer/testnet/tx/f86a23bc1e91de50837e69866dc474624bec065ec1f5d4b4369721e5f636a3ca) |
| **Treasury Funding (2,000 XLM)** | `aa16ff65d2cf36df5a1997dd06d34af39bc3244bce23c80242f164860ace5022` | [View Tx](https://stellar.expert/explorer/testnet/tx/aa16ff65d2cf36df5a1997dd06d34af39bc3244bce23c80242f164860ace5022) |
| **TX 1 — Auto-Settled `INV-2026-101` (45 XLM)** | `356b67596f9a84f7c1b6ae2078465f45812dc7b886ed5a9178aff180caf1c943` | [View Tx](https://stellar.expert/explorer/testnet/tx/356b67596f9a84f7c1b6ae2078465f45812dc7b886ed5a9178aff180caf1c943) |
| **TX 2A — Held `INV-2026-102` (225 XLM)** | `d310dbd13800157a521d10d7d3763bd79d84f2a419c5cb71be6f1a6ef5ac3fe2` | [View Tx](https://stellar.expert/explorer/testnet/tx/d310dbd13800157a521d10d7d3763bd79d84f2a419c5cb71be6f1a6ef5ac3fe2) |
| **TX 2B — Controller Approved & Settled `INV-2026-102`** | `d8a1eb67d776aa14e8bc7f80d2cdfd907756eb9b99376d5e248b543162542c2c` | [View Tx](https://stellar.expert/explorer/testnet/tx/d8a1eb67d776aa14e8bc7f80d2cdfd907756eb9b99376d5e248b543162542c2c) |
| **TX 3 — Held `INV-2026-103` (175 XLM, Pending Queue)** | `88f9a9e25d54062f5c86541875f5210de83dbd261fb713115b1746cbcd2ca374` | [View Tx](https://stellar.expert/explorer/testnet/tx/88f9a9e25d54062f5c86541875f5210de83dbd261fb713115b1746cbcd2ca374) |

---

## How to Run

### 1. Try the Live Demo (No Wallet Setup Needed)
Open **https://cubiczan-orbitpay-stellar.vercel.app**:
- Inspect live Soroban contract balances, policy guardrails, allowlisted vendor balances, and the Horizon transaction audit trail.
- Use the one-click preset buttons in the **Autonomous AI AP Agent Console** to execute real Stellar Testnet transactions:
  - **Auto-Settle (25 XLM)** — settles atomically via Native XLM SAC.
  - **Hold Dual-Approval (160 XLM)** — queues on-chain for Controller sign-off, then click **Approve & Settle** in the ledger table.
  - **Test Rogue Vendor Block / Cap Breach / Duplicate Guard** — triggers real Soroban smart contract reverts (`#7`, `#9`, `#8`).

### 2. Run Locally (One Command for the Web Dashboard)
```bash
cd web
cp .env.example .env.local
npm install
npm test
npm run dev
```
Open `http://localhost:3000`. Read-only on-chain inspection works immediately with zero secrets. To enable live transaction signing locally, populate `ORBITPAY_AGENT_SECRET` and `ORBITPAY_APPROVER_SECRET` in `web/.env.local`.

### 3. Build & Test the Soroban Smart Contract
```bash
# Requires Rust stable + wasm32v1-none target + stellar-cli
cargo test
stellar contract build
```
All 4 Rust unit tests (auto-settlement, dual-approval hold/release, unapproved vendor / cap breach / duplicate invoice rejections, and daily cap + circuit breaker) run locally via `soroban-sdk` testutils.

---

## Honest Scope & What's Next
- **Finished & Verified:** Full Soroban smart contract (`contracts/orbitpay-policy`), 4 Rust unit tests, 4 TypeScript policy unit tests, Stellar Testnet deployment funded with 2,000 XLM, live Next.js 16 dashboard reading real Soroban RPC & Horizon state, and live Testnet transaction signing for both Agent and Controller roles.
- **Not Yet Included:** Mainnet USDC/PYUSD deployment, ERP webhook ingestion (NetSuite/QuickBooks), and browser wallet (Varial/Freighter/Passkey) signer mode alongside server-managed agent keys.