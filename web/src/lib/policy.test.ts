import { describe, expect, it } from "vitest";
import {
  evaluatePolicyPreflight,
  parseOrbitPayContractError,
  STROOPS_PER_XLM,
  xlmToStroops,
  type PolicySnapshot,
} from "./policy";

const basePolicy: PolicySnapshot = {
  perInvoiceCapStroops: 500n * STROOPS_PER_XLM,
  dailyCapStroops: 1500n * STROOPS_PER_XLM,
  dualApprovalThresholdStroops: 100n * STROOPS_PER_XLM,
  dailySpentStroops: 270n * STROOPS_PER_XLM,
  treasuryBalanceStroops: 1730n * STROOPS_PER_XLM,
  paused: false,
  allowedVendors: ["GVENDOR1", "GVENDOR2"],
  existingInvoiceHashes: ["aaaa"],
};

describe("OrbitPay policy preflight & error decoder", () => {
  it("auto-settles valid invoice within dual-approval threshold", () => {
    const res = evaluatePolicyPreflight(basePolicy, {
      vendor: "GVENDOR1",
      amountStroops: xlmToStroops(50),
      invoiceHashHex: "bbbb",
    });
    expect(res.decision).toBe("AUTO_SETTLE");
  });

  it("holds valid invoice above dual-approval threshold", () => {
    const res = evaluatePolicyPreflight(basePolicy, {
      vendor: "GVENDOR2",
      amountStroops: xlmToStroops(200),
      invoiceHashHex: "cccc",
    });
    expect(res.decision).toBe("HOLD_DUAL_APPROVAL");
  });

  it("rejects unapproved vendor, duplicate invoice, and cap breaches", () => {
    expect(
      evaluatePolicyPreflight(basePolicy, {
        vendor: "GROGUE",
        amountStroops: xlmToStroops(10),
        invoiceHashHex: "dddd",
      }).code
    ).toBe("VENDOR_NOT_ALLOWED");

    expect(
      evaluatePolicyPreflight(basePolicy, {
        vendor: "GVENDOR1",
        amountStroops: xlmToStroops(10),
        invoiceHashHex: "aaaa",
      }).code
    ).toBe("DUPLICATE_INVOICE");

    expect(
      evaluatePolicyPreflight(basePolicy, {
        vendor: "GVENDOR1",
        amountStroops: xlmToStroops(600),
        invoiceHashHex: "eeee",
      }).code
    ).toBe("EXCEEDS_INVOICE_CAP");

    expect(
      evaluatePolicyPreflight(
        { ...basePolicy, dailySpentStroops: 1450n * STROOPS_PER_XLM },
        { vendor: "GVENDOR1", amountStroops: xlmToStroops(60), invoiceHashHex: "ffff" }
      ).code
    ).toBe("EXCEEDS_DAILY_CAP");
  });

  it("decodes Soroban ContractError codes cleanly", () => {
    expect(parseOrbitPayContractError("HostError: Error(Contract, #7)").code).toBe("VENDOR_NOT_ALLOWED");
    expect(parseOrbitPayContractError("HostError: Error(Contract, #8)").code).toBe("DUPLICATE_INVOICE");
    expect(parseOrbitPayContractError("HostError: Error(Contract, #9)").code).toBe("EXCEEDS_INVOICE_CAP");
  });
});
