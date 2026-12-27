export interface PolicySnapshot {
  perInvoiceCapStroops: bigint;
  dailyCapStroops: bigint;
  dualApprovalThresholdStroops: bigint;
  dailySpentStroops: bigint;
  treasuryBalanceStroops: bigint;
  paused: boolean;
  allowedVendors: string[];
  existingInvoiceHashes: string[];
}

export interface PreflightResult {
  decision: "AUTO_SETTLE" | "HOLD_DUAL_APPROVAL" | "REJECT";
  code: string;
  reason: string;
}

export const STROOPS_PER_XLM = 10_000_000n;

export function xlmToStroops(xlm: number): bigint {
  if (!Number.isFinite(xlm) || xlm <= 0) return 0n;
  return BigInt(Math.round(xlm * 10_000_000));
}

export function stroopsToXlm(stroops: string | bigint | number): number {
  const n = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  return Number(n) / 10_000_000;
}

export function formatXlm(stroops: string | bigint | number): string {
  return stroopsToXlm(stroops).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const CONTRACT_ERROR_MAP: Record<number, { code: string; message: string }> = {
  1: { code: "ALREADY_INITIALIZED", message: "Contract is already initialized." },
  2: { code: "NOT_INITIALIZED", message: "Contract has not been initialized." },
  3: { code: "UNAUTHORIZED", message: "Caller is not authorized for this role." },
  4: { code: "CONTRACT_PAUSED", message: "Emergency circuit breaker is active; settlements are paused." },
  5: { code: "INVALID_AMOUNT", message: "Invoice amount must be greater than zero." },
  6: { code: "INVALID_POLICY", message: "Policy cap hierarchy is invalid." },
  7: { code: "VENDOR_NOT_ALLOWED", message: "Vendor address is not on the on-chain CFO allowlist." },
  8: { code: "DUPLICATE_INVOICE", message: "Duplicate invoice hash detected on-chain; double-payment blocked." },
  9: { code: "EXCEEDS_INVOICE_CAP", message: "Amount exceeds the on-chain per-invoice cap." },
  10: { code: "EXCEEDS_DAILY_CAP", message: "Amount would breach the rolling 24h daily treasury limit." },
  11: { code: "INVOICE_NOT_FOUND", message: "Invoice hash was not found on-chain." },
  12: { code: "INVOICE_NOT_PENDING", message: "Invoice is no longer in PendingApproval status." },
  13: { code: "INSUFFICIENT_TREASURY", message: "Contract treasury balance is below the requested amount." },
};

export function parseOrbitPayContractError(raw: string): { code: string; message: string } {
  const match = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match) {
    const id = Number(match[1]);
    if (CONTRACT_ERROR_MAP[id]) {
      return CONTRACT_ERROR_MAP[id];
    }
  }
  return { code: "CONTRACT_SIMULATION_ERROR", message: raw.slice(0, 260) };
}

export function evaluatePolicyPreflight(
  policy: PolicySnapshot,
  input: { vendor: string; amountStroops: bigint; invoiceHashHex: string }
): PreflightResult {
  if (policy.paused) {
    return { decision: "REJECT", code: "CONTRACT_PAUSED", reason: CONTRACT_ERROR_MAP[4].message };
  }
  if (input.amountStroops <= 0n) {
    return { decision: "REJECT", code: "INVALID_AMOUNT", reason: CONTRACT_ERROR_MAP[5].message };
  }
  if (!policy.allowedVendors.includes(input.vendor)) {
    return { decision: "REJECT", code: "VENDOR_NOT_ALLOWED", reason: CONTRACT_ERROR_MAP[7].message };
  }
  if (policy.existingInvoiceHashes.includes(input.invoiceHashHex.toLowerCase())) {
    return { decision: "REJECT", code: "DUPLICATE_INVOICE", reason: CONTRACT_ERROR_MAP[8].message };
  }
  if (input.amountStroops > policy.perInvoiceCapStroops) {
    return { decision: "REJECT", code: "EXCEEDS_INVOICE_CAP", reason: CONTRACT_ERROR_MAP[9].message };
  }
  if (policy.dailySpentStroops + input.amountStroops > policy.dailyCapStroops) {
    return { decision: "REJECT", code: "EXCEEDS_DAILY_CAP", reason: CONTRACT_ERROR_MAP[10].message };
  }
  if (input.amountStroops <= policy.dualApprovalThresholdStroops) {
    if (policy.treasuryBalanceStroops < input.amountStroops) {
      return { decision: "REJECT", code: "INSUFFICIENT_TREASURY", reason: CONTRACT_ERROR_MAP[13].message };
    }
    return {
      decision: "AUTO_SETTLE",
      code: "WITHIN_AUTONOMOUS_LIMIT",
      reason: "Passes all policy checks and is within the autonomous settlement threshold.",
    };
  }
  return {
    decision: "HOLD_DUAL_APPROVAL",
    code: "REQUIRES_CONTROLLER_APPROVAL",
    reason: "Exceeds autonomous threshold; contract will hold invoice for second-signer approval.",
  };
}
