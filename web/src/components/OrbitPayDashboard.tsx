"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { formatXlm, stroopsToXlm } from "@/lib/policy";

interface LiveState {
  network: string;
  rpcUrl: string;
  contractId: string;
  contractExplorerUrl: string;
  nativeSac: string;
  liveSigningEnabled: boolean;
  policy: {
    admin: string;
    agent: string;
    coApprover: string;
    token: string;
    perInvoiceCapStroops: string;
    dailyCapStroops: string;
    dualApprovalThresholdStroops: string;
    paused: boolean;
  };
  stats: {
    treasuryBalanceStroops: string;
    dayBucket: number;
    dailySpentStroops: string;
    dailyRemainingStroops: string;
    totalSettledStroops: string;
    settledCount: number;
    pendingCount: number;
  };
  vendors: Array<{
    address: string;
    label: string;
    allowed: boolean;
    tag: string;
    balanceXlm: string;
    explorerUrl: string;
  }>;
  invoices: Array<{
    invoiceHash: string;
    invoiceRef: string;
    vendor: string;
    amountStroops: string;
    proposer: string;
    approver: string | null;
    status: "PendingApproval" | "Executed" | "Rejected";
    createdAt: number;
    settledAt: number | null;
  }>;
  recentTxs: Array<{
    hash: string;
    role: string;
    createdAt: string;
    successful: boolean;
    feeCharged: string;
    explorerUrl: string;
  }>;
  fetchedAt: string;
}

function shortAddr(addr: string) {
  if (!addr || addr.length < 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

export default function OrbitPayDashboard() {
  const [state, setState] = useState<LiveState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [invoiceRef, setInvoiceRef] = useState(`INV-2026-${Math.floor(200 + Math.random() * 700)}`);
  const [vendorAddress, setVendorAddress] = useState("");
  const [amountXlm, setAmountXlm] = useState("25");
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "held" | "error";
    title: string;
    detail: string;
    txUrl?: string;
    txHash?: string;
  } | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Stellar Testnet state");
      setState(data);
      setVendorAddress((prev) => prev || data.vendors?.[0]?.address || "");
    } catch (e: any) {
      setError(e?.message || "Failed to connect to Soroban RPC");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const vendorMap = new Map((state?.vendors || []).map((v) => [v.address, v]));

  async function handlePropose(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/propose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceRef,
          vendorAddress,
          amountXlm: Number(amountXlm),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          kind: "error",
          title: `On-Chain Policy Blocked (${data.code || "REVERT"})`,
          detail: data.error || "Soroban contract rejected transaction.",
        });
      } else {
        const status = data.invoice?.status;
        setFeedback({
          kind: status === "Executed" ? "success" : "held",
          title:
            status === "Executed"
              ? `Atomically Settled ${amountXlm} XLM on Stellar Testnet`
              : `Held for Controller Dual-Approval (${amountXlm} XLM)`,
          detail:
            status === "Executed"
              ? `Invoice ${invoiceRef} passed all Soroban policy guards and transferred XLM to vendor.`
              : `Invoice ${invoiceRef} exceeded the autonomous threshold and is queued for co-approver sign-off.`,
          txUrl: data.explorerUrl,
          txHash: data.txHash,
        });
        setInvoiceRef(`INV-2026-${Math.floor(200 + Math.random() * 799)}`);
        await loadState();
      }
    } catch (err: any) {
      setFeedback({
        kind: "error",
        title: "Network Error",
        detail: err?.message || "Failed to reach API route.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveAction(invoiceHash: string, invoiceRefLabel: string, action: "approve" | "reject") {
    setActionBusy(`${action}:${invoiceHash}`);
    setFeedback(null);
    try {
      const res = await fetch("/api/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceHashHex: invoiceHash, action }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          kind: "error",
          title: `Controller Action Failed (${data.code || "REVERT"})`,
          detail: data.error || "Contract rejected approval action.",
        });
      } else {
        setFeedback({
          kind: action === "approve" ? "success" : "held",
          title:
            action === "approve"
              ? `Controller Approved & Settled ${invoiceRefLabel}`
              : `Controller Rejected ${invoiceRefLabel}`,
          detail:
            action === "approve"
              ? "Second-signer Soroban authorization verified; XLM transferred atomically from contract treasury."
              : "Invoice marked Rejected on-chain; hash remains burned to prevent replay.",
          txUrl: data.explorerUrl,
          txHash: data.txHash,
        });
        await loadState();
      }
    } catch (err: any) {
      setFeedback({
        kind: "error",
        title: "Network Error",
        detail: err?.message || "Failed to submit controller action.",
      });
    } finally {
      setActionBusy(null);
    }
  }

  function applyPreset(preset: "auto" | "hold" | "rogue" | "cap" | "dup") {
    if (!state) return;
    const rand = Math.floor(200 + Math.random() * 799);
    const vCloud = state.vendors[0]?.address || "";
    const vAudit = state.vendors[1]?.address || vCloud;
    const vRogue = state.vendors[2]?.address || "";

    if (preset === "auto") {
      setInvoiceRef(`INV-2026-${rand}`);
      setVendorAddress(vCloud);
      setAmountXlm("25");
    } else if (preset === "hold") {
      setInvoiceRef(`INV-2026-${rand}`);
      setVendorAddress(vAudit);
      setAmountXlm("160");
    } else if (preset === "rogue") {
      setInvoiceRef(`INV-ROGUE-${rand}`);
      setVendorAddress(vRogue);
      setAmountXlm("15");
    } else if (preset === "cap") {
      setInvoiceRef(`INV-CAP-${rand}`);
      setVendorAddress(vCloud);
      setAmountXlm("600");
    } else if (preset === "dup") {
      setInvoiceRef("INV-2026-101");
      setVendorAddress(vCloud);
      setAmountXlm("45");
    }
  }

  const dailyUtilPct = state
    ? Math.min(
        100,
        Math.round(
          (stroopsToXlm(state.stats.dailySpentStroops) /
            Math.max(1, stroopsToXlm(state.policy.dailyCapStroops))) *
            100
        )
      )
    : 0;

  return (
    <div className="min-h-screen bg-[#060913] text-slate-100">
      {/* Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-[#060913]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 ring-1 ring-indigo-400/40">
              <ShieldCheck className="h-5 w-5 text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-white">
                  Cubiczan OrbitPay
                </h1>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  Stellar Testnet Live
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Governed AP &amp; Agentic Treasury Settlement Rail on Soroban
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {state && (
              <a
                href={state.contractExplorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 font-mono text-xs text-indigo-300 hover:border-indigo-500/60 hover:text-indigo-200"
              >
                Contract: {shortAddr(state.contractId)}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              onClick={loadState}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Sync Ledger
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-4 text-sm text-rose-200">
            <strong>Soroban RPC Error:</strong> {error}
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Contract Treasury Vault</span>
              <Wallet className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {state ? `${formatXlm(state.stats.treasuryBalanceStroops)} XLM` : "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Held on-chain by Soroban policy contract
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>24h Daily Spend Limit</span>
              <Shield className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {state
                ? `${formatXlm(state.stats.dailySpentStroops)} / ${formatXlm(state.policy.dailyCapStroops)} XLM`
                : "—"}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all"
                style={{ width: `${dailyUtilPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Settled On-Chain</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {state ? `${state.stats.settledCount} invoices` : "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {state ? `${formatXlm(state.stats.totalSettledStroops)} XLM transferred via Native SAC` : "—"}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Dual-Approval Queue</span>
              <Clock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {state ? `${state.stats.pendingCount} pending` : "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {state
                ? `Threshold: > ${formatXlm(state.policy.dualApprovalThresholdStroops)} XLM`
                : "—"}
            </div>
          </div>
        </section>

        {/* Interactive Console + Policy Rules */}
        <section className="grid gap-6 lg:grid-cols-5">
          {/* Agent Payment Console */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Autonomous AI AP Agent Console
                </h2>
                <p className="text-xs text-slate-400">
                  Submit a live Soroban <code className="text-indigo-300">propose_invoice</code>{" "}
                  transaction on Stellar Testnet. Every check is enforced on-chain.
                </p>
              </div>
              <span className="rounded-md bg-indigo-500/15 px-2 py-1 font-mono text-[11px] text-indigo-300">
                Agent: {state ? shortAddr(state.policy.agent) : "..."}
              </span>
            </div>

            {/* One-click judge scenarios */}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyPreset("auto")}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                Auto-Settle (25 XLM)
              </button>
              <button
                type="button"
                onClick={() => applyPreset("hold")}
                className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
              >
                Hold Dual-Approval (160 XLM)
              </button>
              <button
                type="button"
                onClick={() => applyPreset("rogue")}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                Test Rogue Vendor Block
              </button>
              <button
                type="button"
                onClick={() => applyPreset("cap")}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                Test Cap Breach (600 XLM)
              </button>
              <button
                type="button"
                onClick={() => applyPreset("dup")}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                Test Duplicate Guard
              </button>
            </div>

            <form onSubmit={handlePropose} className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Invoice Reference
                </label>
                <input
                  value={invoiceRef}
                  onChange={(e) => setInvoiceRef(e.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  placeholder="INV-2026-205"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Amount (Testnet XLM)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amountXlm}
                  onChange={(e) => setAmountXlm(e.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300">
                  Recipient Vendor (Stellar Testnet Address)
                </label>
                <select
                  value={vendorAddress}
                  onChange={(e) => setVendorAddress(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                >
                  {(state?.vendors || []).map((v) => (
                    <option key={v.address} value={v.address}>
                      {v.label} — {v.allowed ? "Allowlisted" : "UNAPPROVED"} ({shortAddr(v.address)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={submitting || !state?.liveSigningEnabled}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {submitting
                    ? "Signing & Submitting to Stellar Testnet..."
                    : "Execute Governed Payment on Stellar Testnet"}
                </button>
              </div>
            </form>

            {feedback && (
              <div
                className={`mt-4 rounded-xl border p-4 text-sm ${
                  feedback.kind === "success"
                    ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-100"
                    : feedback.kind === "held"
                    ? "border-amber-500/40 bg-amber-950/40 text-amber-100"
                    : "border-rose-500/40 bg-rose-950/40 text-rose-100"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {feedback.kind === "success" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : feedback.kind === "held" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  <div className="space-y-1">
                    <div className="font-semibold">{feedback.title}</div>
                    <div className="text-xs opacity-90">{feedback.detail}</div>
                    {feedback.txUrl && (
                      <a
                        href={feedback.txUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 pt-1 font-mono text-xs underline underline-offset-2"
                      >
                        View on Stellar Expert ({shortAddr(feedback.txHash || "")})
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* On-Chain Policy Guardrails & Allowlist */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2">
            <h2 className="text-base font-semibold text-white">On-Chain Policy Rules</h2>
            <p className="text-xs text-slate-400">
              Enforced deterministically inside Soroban WASM — cannot be bypassed by the AI agent.
            </p>

            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between rounded-lg bg-slate-950/80 px-3 py-2">
                <dt className="text-slate-400">Auto-Settle Threshold</dt>
                <dd className="font-mono font-semibold text-emerald-300">
                  &le; {state ? formatXlm(state.policy.dualApprovalThresholdStroops) : "—"} XLM
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-slate-950/80 px-3 py-2">
                <dt className="text-slate-400">Per-Invoice Hard Cap</dt>
                <dd className="font-mono font-semibold text-white">
                  {state ? formatXlm(state.policy.perInvoiceCapStroops) : "—"} XLM
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-slate-950/80 px-3 py-2">
                <dt className="text-slate-400">Rolling 24h Daily Cap</dt>
                <dd className="font-mono font-semibold text-white">
                  {state ? formatXlm(state.policy.dailyCapStroops) : "—"} XLM
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-slate-950/80 px-3 py-2">
                <dt className="text-slate-400">Circuit Breaker</dt>
                <dd
                  className={`font-mono text-xs font-semibold ${
                    state?.policy.paused ? "text-rose-400" : "text-emerald-400"
                  }`}
                >
                  {state?.policy.paused ? "PAUSED" : "ACTIVE"}
                </dd>
              </div>
            </dl>

            <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Vendor Directory (Live Balances)
            </h3>
            <div className="mt-2.5 space-y-2">
              {(state?.vendors || []).map((v) => (
                <div
                  key={v.address}
                  className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-white">{v.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          v.allowed
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {v.allowed ? "Allowed" : "Blocked"}
                      </span>
                    </div>
                    <a
                      href={v.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-slate-400 hover:text-indigo-300"
                    >
                      {shortAddr(v.address)}
                    </a>
                  </div>
                  <div className="text-right font-mono text-xs text-slate-300">
                    {Number(v.balanceXlm).toLocaleString("en-US", { minimumFractionDigits: 2 })} XLM
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Live On-Chain Invoice Ledger & Dual-Approval Queue */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">
                On-Chain Invoice Ledger &amp; Controller Dual-Approval Queue
              </h2>
              <p className="text-xs text-slate-400">
                Read directly from Soroban persistent storage. Pending invoices above{" "}
                {state ? formatXlm(state.policy.dualApprovalThresholdStroops) : "100.00"} XLM
                require Controller (<code className="text-indigo-300">{state ? shortAddr(state.policy.coApprover) : "..."}</code>) sign-off.
              </p>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                  <th className="pb-3 pr-4">Invoice</th>
                  <th className="pb-3 pr-4">Vendor</th>
                  <th className="pb-3 pr-4">Amount</th>
                  <th className="pb-3 pr-4">Status</th>
                  <th className="pb-3 pr-4">SHA-256 Guard</th>
                  <th className="pb-3 text-right">Controller Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(state?.invoices || []).map((inv) => {
                  const vendor = vendorMap.get(inv.vendor);
                  const isPending = inv.status === "PendingApproval";
                  return (
                    <tr key={inv.invoiceHash} className="hover:bg-slate-800/30">
                      <td className="py-3 pr-4 font-semibold text-white">{inv.invoiceRef}</td>
                      <td className="py-3 pr-4">
                        <div className="text-slate-200">{vendor?.label || shortAddr(inv.vendor)}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {shortAddr(inv.vendor)}
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-mono font-semibold text-white">
                        {formatXlm(inv.amountStroops)} XLM
                      </td>
                      <td className="py-3 pr-4">
                        {inv.status === "Executed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Executed
                          </span>
                        ) : inv.status === "PendingApproval" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300">
                            <Clock className="h-3.5 w-3.5" /> Pending Approval
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300">
                            <XCircle className="h-3.5 w-3.5" /> Rejected
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-400">
                        {inv.invoiceHash.slice(0, 12)}...
                      </td>
                      <td className="py-3 text-right">
                        {isPending ? (
                          <div className="inline-flex gap-2">
                            <button
                              disabled={Boolean(actionBusy)}
                              onClick={() =>
                                handleApproveAction(inv.invoiceHash, inv.invoiceRef, "approve")
                              }
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                            >
                              {actionBusy === `approve:${inv.invoiceHash}`
                                ? "Settling..."
                                : "Approve & Settle"}
                            </button>
                            <button
                              disabled={Boolean(actionBusy)}
                              onClick={() =>
                                handleApproveAction(inv.invoiceHash, inv.invoiceRef, "reject")
                              }
                              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">
                            {inv.approver ? `Co-signed (${shortAddr(inv.approver)})` : "Auto-settled"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && (state?.invoices || []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-slate-400">
                      No invoices recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Verified Horizon Transaction Feed */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">
                Verified Stellar Testnet Audit Trail
              </h2>
              <p className="text-xs text-slate-400">
                Live transactions fetched from Horizon Testnet with direct Stellar Expert verification links.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500">
              {state ? `Synced ${new Date(state.fetchedAt).toLocaleTimeString()}` : ""}
            </span>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(state?.recentTxs || []).map((tx) => (
              <a
                key={tx.hash}
                href={tx.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/70 px-3.5 py-2.5 transition hover:border-indigo-500/50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                      {tx.role}
                    </span>
                    <span className="font-mono text-xs text-slate-200">{shortAddr(tx.hash)}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {new Date(tx.createdAt).toLocaleString()}
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400" />
              </a>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
