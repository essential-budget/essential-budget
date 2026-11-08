/** Local test traffic cannot escape through DNS aliases or URL userinfo. */
export function isLocalHost(host: string): boolean {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
}
export function isLocalUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return (
      ["http:", "https:", "ws:", "wss:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      isLocalHost(url.hostname)
    );
  } catch {
    return false;
  }
}
