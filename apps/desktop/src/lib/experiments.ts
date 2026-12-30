// The switches in Settings › General › Experimental, in the order they are shown. Each feature
// is off until its switch is turned on, so one still being tried out can be taken away again.
import type { Experimental } from "./backend";

export interface ExperimentSwitch {
  key: keyof Experimental;
  /** The element id of the switch and its row. */
  id: string;
  title: string;
  description: string;
}

export const EXPERIMENTS: ExperimentSwitch[] = [
  {
    key: "suggestionCard",
    id: "suggestion-card",
    title: "Suggest a task in Everything",
    description:
      "When Everything is empty, a card suggests a task from your open issues. Needs a task connector (Linear or the Task App) in Integrations.",
  },
  {
    key: "schedules",
    id: "experiment-schedules",
    title: "Scheduled tasks",
    description:
      "Schedules in your agent folder run by themselves while the app is open, with no one to approve anything. Off, none run and Run now does nothing.",
  },
  {
    key: "subagents",
    id: "experiment-subagents",
    title: "Helpers for side tasks",
    description:
      "The assistant can hand a task to a helper chat that works on its own. Each helper is another model call, so it can add to your usage. Off, the assistant doesn't have the tool.",
  },
  {
    key: "compaction",
    id: "experiment-compaction",
    title: "Summarize long chats",
    description:
      "When a chat would fill the model's window, its old part is folded into a summary the model reads instead. Everything stays in the file. Off, a long chat is sent as it is, and a model may refuse it.",
  },
  {
    key: "backgroundCommands",
    id: "experiment-background-commands",
    title: "Commands that keep running",
    description:
      "The assistant can start a dev server or a long build, read its output and stop it, asking you each time to start one. Needs “Let the assistant run commands” in Integrations. Turned off, no new one starts, but one already running can still be read and stopped.",
  },
  {
    key: "alwaysAllowCommands",
    id: "experiment-always-allow",
    title: "“Always allow” for commands",
    description:
      "A command prompt can offer to allow commands that start the same way, in every chat. Off, there is no such button, and patterns you saved earlier ask again.",
  },
  {
    key: "dashboard",
    id: "experiment-dashboard",
    title: "Dashboard",
    description:
      "The Dashboard page and its link in the sidebar. Off, the link is hidden and the page says it is off; your widgets and layout are kept.",
  },
  {
    key: "home",
    id: "experiment-home",
    title: "Home on the Fn key",
    description:
      "Tap Fn (the Globe key) to see your widgets full screen, over any app, and tap it again to close. macOS only. It needs Input Monitoring, and “Press 🌐 key to” set to Do Nothing in System Settings › Keyboard. It does nothing while Fn is your talk key.",
  },
  {
    key: "codeChats",
    id: "experiment-code-chats",
    title: "Code chats",
    description:
      "Lists your Claude Code sessions in the sidebar. You can read one and continue it in the Claude app or a terminal. It reads the files Claude Code keeps and never changes them.",
  },
  {
    key: "codingAgent",
    id: "experiment-coding-agent",
    title: "Coding chats",
    description:
      "A New coding chat button. You pick a folder, and the model can read and change its files and run commands there, in the chat's permission mode. A command can reach any file your account can. Commands need “Let the assistant run commands” in Integrations.",
  },
  {
    key: "channels",
    id: "experiment-channels",
    title: "Channels",
    description:
      "The Channels section in the sidebar, with Everything and your channels. Off, the section is hidden; the chats stay in your folder and in Search.",
  },
];
