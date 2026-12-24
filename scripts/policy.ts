// Custom endpoints use HTTPS or loopback. Each adapter binds its own credentials.
export const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'"
// Only the hosted page loads Google Identity Services. Native builds read the base policy above.
export const webPolicy = policy.replace("script-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client")
  .replace("style-src 'self'", "frame-src https://accounts.google.com/gsi/; style-src 'self' https://accounts.google.com/gsi/style")
