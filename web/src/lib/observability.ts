// Standard OpenTelemetry (OTLP/HTTP) + structured JSON logging helper.
// Degrades cleanly to structured JSON stdout logging when OTLP env vars are unset.

const SERVICE_NAME = "cubiczan-orbitpay-stellar";
const STARTED_AT = Date.now();
const REDACT_RE = /(token|secret|password|passwd|api[_-]?key|auth|cookie|email|phone|ssn|card)/i;

let initialized = false;

export interface LogEventInput {
  event: string;
  level?: "info" | "warn" | "error";
  route?: string;
  status?: number;
  duration_ms?: number;
  meta?: Record<string, unknown>;
}

export interface LogErrorInput {
  event: string;
  route?: string;
  status?: number;
  duration_ms?: number;
  error: unknown;
  meta?: Record<string, unknown>;
}

export function getOtlpEndpoint(): string | null {
  const raw =
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ||
    process.env.DAYTONA_OTEL_ENDPOINT ||
    "";
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : null;
}

export function isOtlpConfigured(): boolean {
  return getOtlpEndpoint() !== null;
}

function parseOtlpHeaders(): Record<string, string> {
  const raw =
    process.env.OTEL_EXPORTER_OTLP_HEADERS ||
    process.env.DAYTONA_OTEL_HEADERS ||
    "";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!raw.trim()) return headers;
  for (const pair of raw.split(",")) {
    const idx = pair.indexOf("=");
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k && v) headers[k] = v;
    }
  }
  return headers;
}

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACT_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toOtlpAttributes(obj: Record<string, unknown>) {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, v]) => ({
      key,
      value:
        typeof v === "number" && Number.isInteger(v)
          ? { intValue: String(v) }
          : typeof v === "number"
            ? { doubleValue: v }
            : typeof v === "boolean"
              ? { boolValue: v }
              : { stringValue: String(v).slice(0, 512) },
    }));
}

function postOtlp(path: string, body: unknown): void {
  const endpoint = getOtlpEndpoint();
  if (!endpoint) return;
  const url = endpoint.endsWith(path) ? endpoint : endpoint + path;
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2000) : null;
    void fetch(url, {
      method: "POST",
      headers: parseOtlpHeaders(),
      body: JSON.stringify(body),
      signal: controller?.signal,
    })
      .catch(() => {})
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  } catch {
    // Never throw from telemetry export
  }
}

export function emitOtlpSpan(name: string, attrs: Record<string, unknown> = {}, durationMs = 0): void {
  if (!isOtlpConfigured()) return;
  const endMs = Date.now();
  const startMs = Math.max(0, endMs - Math.max(0, Math.round(durationMs)));
  const endNs = String(endMs) + "000000";
  const startNs = String(startMs) + "000000";
  postOtlp("/v1/traces", {
    resourceSpans: [
      {
        resource: {
          attributes: toOtlpAttributes({
            "service.name": SERVICE_NAME,
            "service.version": process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || "local",
            "telemetry.provider": "daytona-otel",
          }),
        },
        scopeSpans: [
          {
            scope: { name: "cubiczan.observability", version: "1.0.0" },
            spans: [
              {
                traceId: randomHex(16),
                spanId: randomHex(8),
                name,
                kind: 2,
                startTimeUnixNano: startNs,
                endTimeUnixNano: endNs,
                attributes: toOtlpAttributes(attrs),
              },
            ],
          },
        ],
      },
    ],
  });
}

function emitOtlpLog(level: string, body: string, attrs: Record<string, unknown>): void {
  if (!isOtlpConfigured()) return;
  const nowNs = String(Date.now()) + "000000";
  const severityNumber = level === "error" ? 17 : level === "warn" ? 13 : 9;
  postOtlp("/v1/logs", {
    resourceLogs: [
      {
        resource: {
          attributes: toOtlpAttributes({
            "service.name": SERVICE_NAME,
            "service.version": process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || "local",
            "telemetry.provider": "daytona-otel",
          }),
        },
        scopeLogs: [
          {
            scope: { name: "cubiczan.observability", version: "1.0.0" },
            logRecords: [
              {
                timeUnixNano: nowNs,
                severityNumber,
                severityText: level.toUpperCase(),
                body: { stringValue: body },
                attributes: toOtlpAttributes(attrs),
              },
            ],
          },
        ],
      },
    ],
  });
}

export function logEvent(input: LogEventInput): void {
  const level = input.level ?? "info";
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    service: SERVICE_NAME,
    event: input.event,
  };
  if (input.route !== undefined) record.route = input.route;
  if (input.status !== undefined) record.status = input.status;
  if (input.duration_ms !== undefined) record.duration_ms = input.duration_ms;
  const safeMeta = sanitizeMeta(input.meta);
  if (safeMeta && Object.keys(safeMeta).length > 0) record.meta = safeMeta;

  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);

  emitOtlpLog(level, input.event, {
    route: input.route,
    status: input.status,
    duration_ms: input.duration_ms,
    ...(safeMeta ?? {}),
  });
}

export function logError(input: LogErrorInput): void {
  const message =
    input.error instanceof Error
      ? input.error.message.slice(0, 300)
      : String(input.error ?? "unknown").slice(0, 300);
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level: "error",
    service: SERVICE_NAME,
    event: input.event,
    error: message,
  };
  if (input.route !== undefined) record.route = input.route;
  if (input.status !== undefined) record.status = input.status;
  if (input.duration_ms !== undefined) record.duration_ms = input.duration_ms;
  const safeMeta = sanitizeMeta(input.meta);
  if (safeMeta && Object.keys(safeMeta).length > 0) record.meta = safeMeta;

  console.error(JSON.stringify(record));
  emitOtlpLog("error", input.event + ": " + message, {
    route: input.route,
    status: input.status,
    duration_ms: input.duration_ms,
    error: message,
    ...(safeMeta ?? {}),
  });
}

export function initObservability(): void {
  if (initialized) return;
  initialized = true;
  logEvent({
    event: "observability.initialized",
    meta: {
      otlp_configured: isOtlpConfigured(),
      provider: "daytona-otel",
      runtime: process.env.NEXT_RUNTIME || "nodejs",
    },
  });
  emitOtlpSpan("service.startup", {
    "service.name": SERVICE_NAME,
    "telemetry.provider": "daytona-otel",
  });
}

export function getHealthTelemetry(status: "ok" | "degraded" | "error" = "ok") {
  return {
    status,
    service: SERVICE_NAME,
    version: process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || "local",
    uptime_s: Math.floor((Date.now() - STARTED_AT) / 1000),
    timestamp: new Date().toISOString(),
    telemetry: {
      otlp_configured: isOtlpConfigured(),
      provider: "daytona-otel",
    },
  };
}
