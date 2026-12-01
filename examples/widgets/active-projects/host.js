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

  window.host = {
    /** Runs a tool you allowed this widget to use; resolves to its text result. */
    callTool(connection, tool, args) {
      const id = "c" + ++next;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        window.parent.postMessage(
          { source: "local-chat-widget", type: "call", id, connection, tool, args: args || {} },
          "*",
        );
      });
    },
  };
})();
