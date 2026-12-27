import { NextResponse } from "next/server";
import { submitApproverAction } from "@/lib/stellar";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const invoiceHashHex = String(body.invoiceHashHex || "").trim();
    const action = body.action === "reject" ? "reject" : "approve";

    if (!/^[a-fA-F0-9]{64}$/.test(invoiceHashHex)) {
      return NextResponse.json(
        { ok: false, code: "INVALID_HASH", error: "Invalid 32-byte invoice hash." },
        { status: 400 }
      );
    }

    const res = await submitApproverAction({ invoiceHashHex, action });
    return NextResponse.json({ ok: true, ...res });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        code: err?.code || "CONTRACT_REVERT",
        error: err?.message || "Soroban contract rejected the approval action.",
      },
      { status: 422 }
    );
  }
}
