// Hash routes for the app shell. Hash routing works in the Tauri webview without a server.

export type Route =
  | { name: "chat"; chatId?: string }
  /** `item` is one thing on a page, such as an integration (`#/settings/integrations/obsidian`). */
  | { name: "settings"; section?: string; item?: string }
  /** `project` is `<library id>/<project folder>`, for example `lib-1/AI/Projects/apollo`. */
  | { name: "projects"; project?: string }
  /**
   * What the assistant made: HTML pages, and the notes in the agent folder's reports folder.
   * `artifact` and `report` are `<library id>/<path>`.
   */
  | { name: "artifacts"; artifact?: string; report?: string }
  /** The skills in your libraries. `skill` is `<library id>/<skill folder>`. */
  | { name: "skills"; skill?: string }
  /** Scheduled tasks, run by the app while it is open. */
  | { name: "schedules" }
  /** Your Claude Code sessions. `session` is a session id. */
  | { name: "code"; session?: string }
  /** The hub of widgets (it was the Widgets page; #/widgets still opens it). */
  | { name: "dashboard" }
  | { name: "styleguide" }
  /** The built-in documentation. `page` is a page's slug, `heading` an anchor in it. */
  | { name: "docs"; page?: string; heading?: string }
  /** The floating chat's own window. */
  | { name: "quick" }
  /** The quick action window the talk key opens. */
  | { name: "action" }
  /** The launcher window a shortcut opens. */
  | { name: "launcher" }
  /** The small pill shown while you dictate into a text field in another app. */
  | { name: "pill" }
  /** Your widgets full screen, in the window a tap of Fn opens. */
  | { name: "home" }
  | { name: "not-found"; hash: string };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "").replace(/\/+$/, "") || "/";
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return { name: "chat" };
  if (parts[0] === "chat" && parts.length <= 2)
    return parts[1] ? { name: "chat", chatId: parts[1] } : { name: "chat" };
  if (parts[0] === "settings" && parts.length <= 3) {
    if (!parts[1]) return { name: "settings" };
    return parts[2]
      ? { name: "settings", section: parts[1], item: parts[2] }
      : { name: "settings", section: parts[1] };
  }
  if ((parts[0] === "dashboard" || parts[0] === "widgets") && parts.length === 1)
    return { name: "dashboard" };
  if (parts[0] === "schedules" && parts.length === 1) return { name: "schedules" };
  if (parts[0] === "code" && parts.length <= 2)
    return parts[1] ? { name: "code", session: parts[1] } : { name: "code" };
  if (parts[0] === "styleguide" && parts.length === 1) return { name: "styleguide" };
  if (parts[0] === "docs" && parts.length <= 3) {
    if (!parts[1]) return { name: "docs" };
    return parts[2]
      ? { name: "docs", page: parts[1], heading: parts[2] }
      : { name: "docs", page: parts[1] };
  }
  if (parts[0] === "quick" && parts.length === 1) return { name: "quick" };
  if (parts[0] === "action" && parts.length === 1) return { name: "action" };
  if (parts[0] === "launcher" && parts.length === 1) return { name: "launcher" };
  if (parts[0] === "pill" && parts.length === 1) return { name: "pill" };
  if (parts[0] === "home" && parts.length === 1) return { name: "home" };
  if (parts[0] === "skills" && parts.length <= 2)
    return parts[1] ? { name: "skills", skill: parts[1] } : { name: "skills" };
  if (parts[0] === "artifacts" && parts[1] === "reports" && parts.length === 3)
    return { name: "artifacts", report: parts[2] };
  if (parts[0] === "artifacts" && parts.length <= 2)
    return parts[1] ? { name: "artifacts", artifact: parts[1] } : { name: "artifacts" };
  if (parts[0] === "projects" && parts.length <= 2)
    return parts[1] ? { name: "projects", project: parts[1] } : { name: "projects" };
  return { name: "not-found", hash };
}

export function href(route: Route): string {
  switch (route.name) {
    case "chat":
      return route.chatId ? `#/chat/${encodeURIComponent(route.chatId)}` : "#/";
    case "settings":
      if (!route.section) return "#/settings";
      return route.item
        ? `#/settings/${encodeURIComponent(route.section)}/${encodeURIComponent(route.item)}`
        : `#/settings/${encodeURIComponent(route.section)}`;
    case "dashboard":
      return "#/dashboard";
    case "styleguide":
      return "#/styleguide";
    case "docs":
      if (!route.page) return "#/docs";
      return route.heading
        ? `#/docs/${encodeURIComponent(route.page)}/${encodeURIComponent(route.heading)}`
        : `#/docs/${encodeURIComponent(route.page)}`;
    case "quick":
      return "#/quick";
    case "action":
      return "#/action";
    case "launcher":
      return "#/launcher";
    case "pill":
      return "#/pill";
    case "home":
      return "#/home";
    case "schedules":
      return "#/schedules";
    case "code":
      return route.session ? `#/code/${encodeURIComponent(route.session)}` : "#/code";
    case "skills":
      return route.skill ? `#/skills/${encodeURIComponent(route.skill)}` : "#/skills";
    case "artifacts":
      if (route.report) return `#/artifacts/reports/${encodeURIComponent(route.report)}`;
      return route.artifact ? `#/artifacts/${encodeURIComponent(route.artifact)}` : "#/artifacts";
    case "projects":
      return route.project ? `#/projects/${encodeURIComponent(route.project)}` : "#/projects";
    case "not-found":
      return route.hash;
  }
}
