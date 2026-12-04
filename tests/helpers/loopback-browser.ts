import type { LaunchOptions } from "@playwright/test";

// Keep standalone Chromium fixtures inside the same loopback transport
// boundary as the local Playwright configuration.
export const loopbackBrowserArgs: NonNullable<LaunchOptions["args"]> = [
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=localhost;127.0.0.1;[::1]",
  "--disable-quic",
  // Chrome applies host mappings to IP literals as well as DNS names.
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]",
];
