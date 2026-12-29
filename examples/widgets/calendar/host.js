// The widget side of the host messages (docs/decisions.md D18). A widget can ask for a tool's
// result and receive the app's colors; the page checks each request against what you allowed.
(function () {
  const pending = new Map();
  let next = 0;

  window.addEventListener("message", (event) => {
    // Only the app's page is the parent of this frame.
    if (event.source !== window.parent) return;
    const m = event.data;
    if (!m || m.source !== "local-chat-host") return;
    if (m.type === "theme") {
      // Say which scheme the app is in, so the browser doesn't paint an opaque white page behind
      // a widget in dark mode.
      if (m.scheme) document.documentElement.style.colorScheme = m.scheme;
      for (const [name, value] of Object.entries(m.vars)) {
        document.documentElement.style.setProperty(name, value);
      }
    } else if (m.type === "result" && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.ok) resolve(m.result);
      else reject(new Error(m.error));
    }
  });

  function ask(message) {
    const id = "c" + ++next;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ source: "local-chat-widget", id, ...message }, "*");
    });
  }

  // Keys pressed in here don't reach the app, so pass Escape on; it closes Home.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      window.parent.postMessage({ source: "local-chat-widget", type: "escape" }, "*");
    }
  });

  window.host = {
    /** Runs a tool you allowed this widget to use; resolves to its text result. */
    callTool(connection, tool, args) {
      return ask({ type: "call", connection, tool, args: args || {} });
    },
    /**
     * What `callTool` answered for the same arguments last time, or null. Show it while you call
     * again. Only Home keeps answers.
     */
    cached(connection, tool, args) {
      // An older app doesn't answer; don't wait for it.
      return Promise.race([
        ask({ type: "cached", connection, tool, args: args || {} }).then((r) => r || null),
        new Promise((resolve) => setTimeout(() => resolve(null), 500)),
      ]);
    },
    /**
     * The connector tools this widget's widget.json declares, as [{ connection, tool, available }].
     * `available` is false while that connector isn't connected.
     */
    async tools() {
      return JSON.parse(await ask({ type: "tools" }));
    },
    /** What this widget saved last, or {} if nothing. */
    async load() {
      try {
        return JSON.parse((await ask({ type: "load" })) || "{}");
      } catch {
        return {};
      }
    },
    /** Keeps a small object for next time. */
    save(value) {
      return ask({ type: "save", value: JSON.stringify(value) });
    },
  };
})();
