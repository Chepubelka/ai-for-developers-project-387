import { createClient } from "./client/client";

export const apiClient = createClient({
  baseUrl: typeof window === "undefined" ? "http://127.0.0.1:8080" : window.location.origin,
});
