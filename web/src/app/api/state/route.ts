import { NextResponse } from "next/server";
import { fetchLiveOnChainState } from "@/lib/stellar";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await fetchLiveOnChainState();
    return NextResponse.json(state);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to query Stellar Testnet state" },
      { status: 500 }
    );
  }
}
