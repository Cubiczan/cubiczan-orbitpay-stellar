import { initObservability, logError } from "@/lib/observability";

export function register() {
  initObservability();
}

export function onRequestError(
  error: { digest?: string } & Error,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string }
) {
  logError({
    event: "next.request.error",
    route: context.routePath || request.path || "unknown",
    status: 500,
    error,
    meta: {
      method: request.method,
      routerKind: context.routerKind,
      routeType: context.routeType,
      digest: error?.digest,
    },
  });
}
