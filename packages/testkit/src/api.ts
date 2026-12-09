import type { HttpExchange } from "@forge/shared";
import { ExpectationError } from "./errors.ts";

export interface ApiResponse<T = any> {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  /** Parsed JSON when the body is JSON, otherwise the raw text (or null when empty). */
  body: T;
  text: string;
  exchange: HttpExchange;
  durationMs: number;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface ApiClient {
  readonly baseUrl: string;
  request<T = any>(method: string, path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  get<T = any>(path: string, opts?: RequestOptions): Promise<ApiResponse<T>>;
  post<T = any>(path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  put<T = any>(path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  patch<T = any>(path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  delete<T = any>(path: string, opts?: RequestOptions): Promise<ApiResponse<T>>;
  /** Every exchange so far in this test attempt, oldest first. */
  readonly exchanges: HttpExchange[];
  readonly lastExchange: HttpExchange | undefined;
}

const MAX_BODY_IN_EXCHANGE = 8_000;

function trimBody(body: unknown): unknown {
  if (typeof body === "string" && body.length > MAX_BODY_IN_EXCHANGE) return body.slice(0, MAX_BODY_IN_EXCHANGE) + "…(truncated)";
  if (body !== null && typeof body === "object") {
    const s = JSON.stringify(body);
    if (s.length > MAX_BODY_IN_EXCHANGE) return s.slice(0, MAX_BODY_IN_EXCHANGE) + "…(truncated)";
  }
  return body;
}

export function createApiClient(baseUrl: string, log: (line: string) => void, debug: boolean): ApiClient {
  const exchanges: HttpExchange[] = [];

  async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<ApiResponse<T>> {
    const url = baseUrl + path;
    const headers: Record<string, string> = { accept: "application/json", ...(opts.headers ?? {}) };
    let payload: string | undefined;
    if (body !== undefined) {
      headers["content-type"] ??= "application/json";
      payload = typeof body === "string" ? body : JSON.stringify(body);
    }
    const exchange: HttpExchange = {
      request: { method, url: path, headers: opts.headers, body: body === undefined ? undefined : trimBody(body) },
      response: null,
    };
    exchanges.push(exchange);
    if (exchanges.length > 500) exchanges.shift();
    const started = performance.now();
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      const cause = (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name;
      const reason =
        cause === "TimeoutError"
          ? `no response within ${(opts.timeoutMs ?? 10_000) / 1000} seconds`
          : cause === "ECONNREFUSED"
            ? "connection refused (is the service still running? see the [service] output)"
            : `${cause}: ${(err as Error).message}`;
      exchange.error = reason;
      if (debug) log(`→ ${method} ${path} ${payload ?? ""}\n← ${reason}`);
      throw new ExpectationError(`Could not get a response to ${method} ${path}: ${reason}.`, exchange);
    }
    const text = await res.text();
    const durationMs = Math.round(performance.now() - started);
    let parsed: unknown = text.length === 0 ? null : text;
    if (text.length > 0 && (res.headers.get("content-type") ?? "").includes("json")) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    const resHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => (resHeaders[k] = v));
    exchange.response = { status: res.status, headers: resHeaders, body: trimBody(parsed), duration_ms: durationMs };
    if (debug) log(`→ ${method} ${path} ${payload ?? ""}\n← ${res.status} ${text.slice(0, 2000)}`);
    return { status: res.status, ok: res.ok, headers: resHeaders, body: parsed as T, text, exchange, durationMs };
  }

  return {
    baseUrl,
    request,
    get: (p, o) => request("GET", p, undefined, o),
    post: (p, b, o) => request("POST", p, b, o),
    put: (p, b, o) => request("PUT", p, b, o),
    patch: (p, b, o) => request("PATCH", p, b, o),
    delete: (p, o) => request("DELETE", p, undefined, o),
    exchanges,
    get lastExchange() {
      return exchanges[exchanges.length - 1];
    },
  };
}
