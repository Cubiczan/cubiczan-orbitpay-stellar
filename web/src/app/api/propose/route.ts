import { NextResponse } from "next/server";
import { submitProposeInvoice } from "@/lib/stellar";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const invoiceRef = String(body.invoiceRef || "").trim();
    const vendorAddress = String(body.vendorAddress || "").trim();
    const amountXlm = Number(body.amountXlm);

    if (!invoiceRef || !vendorAddress || !Number.isFinite(amountXlm) || amountXlm <= 0) {
      return NextResponse.json(
        { ok: false, code: "INVALID_INPUT", error: "Provide invoiceRef, vendorAddress, and amountXlm > 0." },
        { status: 400 }
      );
    }

    const res = await submitProposeInvoice({ invoiceRef, vendorAddress, amountXlm });
    return NextResponse.json({ ok: true, ...res });
  } catch (err: any) {
    const code = err?.code || "CONTRACT_REVERT";
    return NextResponse.json(
      {
        ok: false,
        code,
        error: err?.message || "Soroban contract rejected the invoice.",
        raw: err?.raw || null,
      },
      { status: 422 }
    );
  }
}
