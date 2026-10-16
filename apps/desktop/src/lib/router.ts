// Hash routes for the app shell. Hash routing works in the Tauri webview without a server.

export type Route =
  | { name: "chat"; chatId?: string }
  | { name: "settings"; section?: string }
  | { name: "styleguide" }
  | { name: "not-found"; hash: string };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "").replace(/\/+$/, "") || "/";
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return { name: "chat" };
  if (parts[0] === "chat" && parts.length <= 2)
    return parts[1] ? { name: "chat", chatId: parts[1] } : { name: "chat" };
  if (parts[0] === "settings" && parts.length <= 2)
    return parts[1] ? { name: "settings", section: parts[1] } : { name: "settings" };
  if (parts[0] === "styleguide" && parts.length === 1) return { name: "styleguide" };
  return { name: "not-found", hash };
}

export function href(route: Route): string {
  switch (route.name) {
    case "chat":
      return route.chatId ? `#/chat/${encodeURIComponent(route.chatId)}` : "#/";
    case "settings":
      return route.section ? `#/settings/${encodeURIComponent(route.section)}` : "#/settings";
    case "styleguide":
      return "#/styleguide";
    case "not-found":
      return route.hash;
  }
}
