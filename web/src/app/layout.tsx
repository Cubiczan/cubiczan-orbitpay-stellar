import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cubiczan OrbitPay — Governed AP & Agentic Settlement Rail on Stellar",
  description:
    "Policy-gated Soroban treasury smart contract for autonomous AI AP settlement on Stellar Testnet with vendor allowlists, dual-approval thresholds, daily spend caps, and duplicate-invoice guards.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased selection:bg-indigo-500/30">{children}</body>
    </html>
  );
}
