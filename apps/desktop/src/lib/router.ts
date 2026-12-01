// Hash routes for the app shell. Hash routing works in the Tauri webview without a server.

export type Route =
  | { name: "chat"; chatId?: string }
  | { name: "settings"; section?: string }
  /** `project` is `<library id>/<project folder>`, for example `lib-1/AI/Projects/apollo`. */
  | { name: "projects"; project?: string }
  | { name: "widgets" }
  | { name: "styleguide" }
  /** The floating chat's own window. */
  | { name: "quick" }
  /** The quick action window the talk key opens. */
  | { name: "action" }
  | { name: "not-found"; hash: string };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "").replace(/\/+$/, "") || "/";
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return { name: "chat" };
  if (parts[0] === "chat" && parts.length <= 2)
    return parts[1] ? { name: "chat", chatId: parts[1] } : { name: "chat" };
  if (parts[0] === "settings" && parts.length <= 2)
    return parts[1] ? { name: "settings", section: parts[1] } : { name: "settings" };
  if (parts[0] === "widgets" && parts.length === 1) return { name: "widgets" };
  if (parts[0] === "styleguide" && parts.length === 1) return { name: "styleguide" };
  if (parts[0] === "quick" && parts.length === 1) return { name: "quick" };
  if (parts[0] === "action" && parts.length === 1) return { name: "action" };
  if (parts[0] === "projects" && parts.length <= 2)
    return parts[1] ? { name: "projects", project: parts[1] } : { name: "projects" };
  return { name: "not-found", hash };
}

export function href(route: Route): string {
  switch (route.name) {
    case "chat":
      return route.chatId ? `#/chat/${encodeURIComponent(route.chatId)}` : "#/";
    case "settings":
      return route.section ? `#/settings/${encodeURIComponent(route.section)}` : "#/settings";
    case "widgets":
      return "#/widgets";
    case "styleguide":
      return "#/styleguide";
    case "quick":
      return "#/quick";
    case "action":
      return "#/action";
    case "projects":
      return route.project ? `#/projects/${encodeURIComponent(route.project)}` : "#/projects";
    case "not-found":
      return route.hash;
  }
}
