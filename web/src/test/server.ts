import { HttpResponse } from "msw";
import { setupServer } from "msw/node";

// Tests register the endpoints they exercise with `server.use(...)`; any other
// request fails the test (see `onUnhandledFrame` in setup.ts).
export const server = setupServer();

export function damagedJson(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const index = bytes.indexOf("@".charCodeAt(0));
  if (index < 0) {
    throw new Error("Include @ in the string to damage");
  }
  bytes[index] = 0xff;
  return new HttpResponse(bytes, {
    headers: { "Content-Type": "application/json" },
  });
}
