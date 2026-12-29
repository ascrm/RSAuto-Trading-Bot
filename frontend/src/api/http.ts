import { useSystemStore } from "@/stores/useSystemStore";

export class HttpApiError extends Error {
  code: string;
  status: number;
  detail: Record<string, unknown>;

  constructor(status: number, code: string, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function resolveApiUrl(path: string): string {
  const base = useSystemStore.getState().restBaseUrl.trim().replace(/\/+$/, "");
  return `${base}${path}`;
}

function resolveUrl(path: string): string {
  return resolveApiUrl(path);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function formatTextErrorSnippet(raw: string): string {
  return raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function parseHttpErrorPayload(
  status: number,
  statusText: string,
  text: string
): { code: string; message: string; detail: Record<string, unknown> } {
  let parsed: unknown = undefined;
  let parseOk = false;
  if (text) {
    try {
      parsed = JSON.parse(text);
      parseOk = true;
    } catch {
      parseOk = false;
    }
  }

  if (parseOk && isPlainObject(parsed)) {
    if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
      const first = parsed.detail[0];
      const firstObj = isPlainObject(first) ? first : {};
      const locParts = Array.isArray(firstObj.loc)
        ? firstObj.loc
            .map((part) => String(part))
            .filter((part) => part !== "body" && part !== "query")
        : [];
      const field = locParts.join(".");
      const msg = String(firstObj.msg ?? "字段校验失败");
      return {
        code: `HTTP_${status}`,
        message: field ? `参数错误 (${field}): ${msg}` : `参数错误: ${msg}`,
        detail: { validationErrors: parsed.detail },
      };
    }

    const msg =
      parsed.message ??
      (typeof parsed.detail === "string" ? parsed.detail : undefined) ??
      statusText ??
      "请求失败";
    return {
      code: String(parsed.code ?? `HTTP_${status}`),
      message: String(msg),
      detail: isPlainObject(parsed.detail) ? parsed.detail : {},
    };
  }

  const snippet = text ? formatTextErrorSnippet(text) : "";
  return {
    code: `HTTP_${status}`,
    message: snippet || statusText || `HTTP ${status} 请求失败`,
    detail: {},
  };
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = 20_000
): Promise<T> {
  const externalSignal = options.signal;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(resolveUrl(path), {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers ?? {}),
      },
    });
    const text = await resp.text();

    if (!resp.ok) {
      const errInfo = parseHttpErrorPayload(resp.status, resp.statusText, text);
      throw new HttpApiError(resp.status, errInfo.code, errInfo.message, errInfo.detail);
    }

    if (!text) return {} as T;
    let parsed: unknown = undefined;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new HttpApiError(resp.status, "INVALID_JSON", "后端返回了非 JSON 格式内容");
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof HttpApiError) throw err;
    if (externalSignal?.aborted) {
      throw err instanceof DOMException && err.name === "AbortError"
        ? err
        : new DOMException("Aborted", "AbortError");
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new HttpApiError(408, "TIMEOUT", "请求超时，请检查后端网关是否启动");
    }
    throw new HttpApiError(
      0,
      "NETWORK_ERROR",
      err instanceof Error ? err.message : "网络连接失败"
    );
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}
