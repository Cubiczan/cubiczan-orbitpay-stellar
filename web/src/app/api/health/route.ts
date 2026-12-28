import { NextResponse } from "next/server";
import { emitOtlpSpan, getHealthTelemetry, logEvent } from "@/lib/observability";

export const dynamic = "force-dynamic";

export function GET() {
  const t0 = Date.now();
  const payload = { ...getHealthTelemetry("ok") };
  const duration_ms = Date.now() - t0;
  logEvent({ event: "health.check", route: "/api/health", status: 200, duration_ms });
  emitOtlpSpan("GET /api/health", { "http.route": "/api/health", "http.status_code": 200 }, duration_ms);
  return NextResponse.json(payload, { status: 200 });
}
