const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "") ?? "";

export function apiRequestUrl(path: string): string {
  if (apiBaseUrl) return new URL(path, `${apiBaseUrl}/`).toString();
  if (import.meta.env.PROD) {
    throw new Error("Backend URL is not configured. Set VITE_API_BASE_URL in the deployment environment.");
  }
  return path;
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
