/**
 * Request gate for the development HTTP bridge. The bridge exposes the user's file index, so only
 * the local Vite dev server's pages may call it:
 *  - Host must be this port on a loopback name (stops DNS rebinding: an attacker's domain resolving to 127.0.0.1 sends its own Host);
 *  - Origin must be present and be the dev server (browsers always send Origin on cross-origin and POST requests);
 *  - only POST /rpc with a JSON body (a JSON content type cannot be sent by a plain HTML form).
 */
export function checkBridgeRequest(
  req: { method?: string; url?: string; host?: string; origin?: string; contentType?: string },
  port: number,
  uiPort = 1420,
): string | null {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  const origins = [`http://localhost:${uiPort}`, `http://127.0.0.1:${uiPort}`]
  if (req.method !== 'POST' || req.url !== '/rpc') return 'method or path not allowed'
  if (!req.host || !hosts.includes(req.host.toLowerCase())) return 'host not allowed'
  if (!req.origin) return 'origin required'
  if (!origins.includes(req.origin.toLowerCase())) return 'origin not allowed'
  if (!req.contentType || req.contentType.split(';')[0].trim().toLowerCase() !== 'application/json') return 'content type must be application/json'
  return null
}
