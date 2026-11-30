import { demoApiRequest } from "./demoApi";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "") ?? "";

export function apiRequestUrl(path: string): string {
  if (apiBaseUrl) return new URL(path, `${apiBaseUrl}/`).toString();
  return path;
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (import.meta.env.PROD && !apiBaseUrl) {
    return demoApiRequest<T>(path, init);
  }

  const response = await fetch(apiRequestUrl(path), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json();
  if (!response.ok) {
    const detail =
      typeof data.detail === "string" ? data.detail : data.detail?.message;
    throw new Error(detail ?? `Request failed (${response.status})`);
  }
  return data as T;
}

export function websocketEndpoint(): string | null {
  const configuredUrl = import.meta.env.VITE_WS_URL?.trim();
  if (configuredUrl) return configuredUrl;

  if (apiBaseUrl) {
    const endpoint = new URL("/ws", apiBaseUrl);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    return endpoint.toString();
  }

  if (import.meta.env.PROD) return null;
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws`;
}
