<script lang="ts">
  import Icon from "./Icon.svelte";
  import MenuList from "./ui/MenuList.svelte";
  import Notice from "./ui/Notice.svelte";
  import { tick, untrack } from "svelte";
  import GlyphBackground from "./GlyphBackground.svelte";
  import HorseOrb from "./HorseOrb.svelte";
  import { loadSuggestion, type Suggestion } from "../lib/suggestion";
  import SpinningSolid from "./SpinningSolid.svelte";
  import RecentChats from "./RecentChats.svelte";
  import { greeting } from "../lib/greeting";
  import {
    chooseCodeFolder,
    chatsChanged,
    getSettings,
    listArtifacts,
    listChats,
    onChatFileChanged,
    readChat,
    quickShowing,
    CHATS_CHANGED,
    addPastedAttachment,
    bypassEnabled,
    disableBypass,
    enableBypass,
    resumeAuto,
    chooseAttachments,
    removeAttachment,
    inTauri,
    chatLibraries,
    claudeCodeSignIn,
    listSkills,
    endChatProcesses,
    onVoiceLevel,
    onVoiceMainKey,
    voiceMainInputFocus,
    onVoiceMainTranscript,
    onVoicePartial,
    onVoiceState,
    calendarAccessStatus,
    listClaudeCodeTools,
    openCalendarPrivacySettings,
    requestCalendarAccess,
    voiceCancel,
    voiceStartMain,
    voiceStop,
    type ApprovalRequest,
    type AttachmentInfo,
    type Library,
    type ProviderConfig,
    type Settings,
    type SkillInfo,
  } from "../lib/backend";
  import { toItem } from "../lib/chatList";
  import {
    appendUserMessage,
    createChatFile,
    deleteChatFile,
    keyOf,
    moveChatFile,
    openChatFile,
    refFromKey,
    renameChatFile,
    saveChatFile,
    type OpenChat,
  } from "../lib/chats";
  import { branchPoints, createBranchFile, ensureIds, type BranchPoint } from "../lib/branches";
  import { loadThread } from "../lib/thread";
  import { NEW_CHAT, clearDraft, getDraft, moveDraft, setDraft } from "../lib/drafts";
  import {
    attachmentsFolderId,
    formatSize,
    messageAttachments,
    messageText,
  } from "../lib/messageParts";
  import { isPathModel, modelDisplayName } from "../lib/modelName";
  import { helperProvider, pickHelperModel } from "../lib/helperModel";
  import { helperRunnerFor } from "../lib/helperRunner";
  import { subagentTools } from "../lib/subagent";
  import CodeFolderChip from "./CodeFolderChip.svelte";
  import {
    CODE_MAX_TOOL_STEPS,
    INTERFACER_AGENT,
    codeContext,
    codingSelection,
  } from "../lib/codeAgent";
  import { holdsConnectorTools, restrictTools, toolsEnabled } from "../lib/toolPolicy";
  import { onDemandTools } from "../lib/toolCatalog";
  import { agentContext, agentLibrary } from "../lib/agentFolder";
  import { saveSkillPrompt } from "../lib/skillPrompt";
  import { skillCommands, type SlashCommand } from "../lib/slashCommands";
  import { createProvider } from "../lib/providerFactory";
  import { describeCounts, hiddenFor, rememberHidden } from "../lib/redaction";
  import {
    listsOwnModels,
    initialPick,
    lastReplyPick,
    replyLabel,
    suggestedModels,
    type Pick,
  } from "../lib/replyTarget";
  import { href } from "../lib/router";
  import { showing } from "../lib/activity";
  import { isStreaming, redirectStream, startStream, stopStream, subscribe } from "../lib/streams";
  import { parseChat } from "@local-chat/chat-format";
  import Composer from "./Composer.svelte";
  import ProcessStrip from "./ProcessStrip.svelte";
  import QueuedStrip from "./QueuedStrip.svelte";
  import { modKey } from "../lib/shortcuts";
  import { chatKeyChanged } from "../lib/chatActions";
  import Markdown from "./Markdown.svelte";
  import NoteEditCard from "./NoteEditCard.svelte";
  import { parseNoteEdits, type EditResult, type NoteEdit } from "../lib/sideChat";
  import SystemPrompt from "./SystemPrompt.svelte";
  import { describeRequest } from "../lib/behindTheScenes";
  import ChatFolders from "./ChatFolders.svelte";
  import Thinking from "./Thinking.svelte";
  import TypingDots from "./TypingDots.svelte";
  import { followBottom } from "../lib/followBottom";
  import { createScope } from "../lib/scope";
  import {
    channelMemory,
    foldersBlock,
    isQuickChat,
    isTopicChannel,
    MAIN_TAG,
    quickContext,
  } from "../lib/quickThread";
  import ToolGroup from "./ToolGroup.svelte";
  import ConnectCard from "./ConnectCard.svelte";
  import IssueCard from "./IssueCard.svelte";
  import { collectIssues, createdIssue, issuesKey } from "../lib/issues";
  import { calendarAccessNote, continueMessage, mayContinue, offerOf } from "../lib/connect";
  import { suggestedReplies } from "../lib/replies";
  import { groupReply, thinkingAfterTools } from "../lib/toolSummary";
  import ApprovalPrompt from "./ApprovalPrompt.svelte";
  import { answer as answerApproval, watchApprovals } from "../lib/approvals";
  import { gateHost, toDefinition } from "../lib/gateHost";
  import { review } from "../lib/reviewer";
  import { FALLBACK_CONSECUTIVE, FALLBACK_TOTAL } from "../lib/modes";
  import type { ReviewHandler } from "../lib/reviews";
  import { answerHeld, hold, watchHeld, type HeldResult as Held } from "../lib/heldResults";
  import { noteReviewer, reviewerDown, screenResult } from "../lib/injection";
  import {
    artifactsIn,
    legacyArtifactsIn,
    closeInspectionTab,
    openInspectionTab,
    setRelated,
    sidePanel,
    updateInspection,
  } from "../lib/sidePanel.svelte";
  import { artifactNote, chatProject, projectContext, SECTION_BREAK } from "../lib/projectContext";
  import { projectFolderOf } from "@local-chat/chat-format";
  import { loadProjects, saveProject, type LoadedProject } from "../lib/projects";
  import type { ResultScreen, ToolHost } from "../lib/tools";
  import { toast } from "../lib/toast.svelte";
  import {
    CLAUDE_CODE_MODELS,
    CLAUDE_SIGN_IN_MESSAGE,
    type Provider,
    type ToolDefinition,
  } from "@local-chat/providers";
  import HeldResult from "./HeldResult.svelte";
  import {
    APPROVE_PLAN_MESSAGE,
    MODES,
    modeForShortcut,
    modeFromFile,
    autoChats,
    type PermissionMode,
  } from "../lib/modes";

  interface Props {
    /** Route key "<library id>/<path>"; absent for a new, unsaved chat. */
    chatId?: string;
    /** The floating quick-chat panel: no title bar, project or prompt controls, and the view
     *  tells its parent which chat it created instead of changing the page. */
    quick?: boolean;
    /** A chat beside another view (the floating window's side chat): laid out like the quick
     *  panel, but it is not the chat the app thinks the window shows. */
    side?: boolean;
    /** Put the keyboard in the message box when the view appears (the "New chat" button). */
    focusOnMount?: boolean;
    /** The chat folder new chats go in (a library id); the first chat folder when absent. */
    saveTo?: string;
    /** Makes a change to the note the side chat sits over; given, replies show their suggested
     *  changes as cards with an Apply button. */
    onNoteEdit?: (edit: NoteEdit) => EditResult;
    /** Extra text for the model on every reply, read fresh each time (what the view beside the
     *  side chat holds). It is sent, not saved in the chat file. */
    context?: () => string;
    onChatKey?: (key: string) => void;
    /** For a new chat made here: its title and extra tags (the panel's main thread and channels). */
    newChat?: { title?: string; tags?: string[] };
    /** The quick action window: once a request is sent, the message box and pickers go away,
     *  leaving the reply and any approval. */
    action?: boolean;
    /** The provider and model a new chat here starts on (the quick action's setting). */
    preferred?: Pick | null;
    /** Told whenever a reply is being written or a tool call is waiting on the user. */
    onBusy?: (busy: boolean) => void;
    /** While dictating: the live microphone levels, shown as a spectrum in the message box. */
    voiceLevels?: number[] | null;
    /** Ends the dictation (the message box's button while listening). */
    onVoiceStop?: () => void;
    /** While dictating: what has been heard so far, shown in the message box until it's final. */
    voiceText?: string | null;
  }
  let {
    chatId,
    focusOnMount = false,
    quick = false,
    side = false,
    saveTo,
    onNoteEdit,
    context,
    onChatKey,
    newChat,
    action = false,
    preferred,
    onBusy,
    voiceLevels = null,
    onVoiceStop,
    voiceText = null,
  }: Props = $props();

  /** A message box with only a border and its settings behind a gear: the side chat and the
   *  floating window's chat (the quick action window keeps its pill). */
  const boxed = $derived(side || (quick && !action));

  let composer = $state<Composer | undefined>(undefined);

  /** Whether the message box has anything typed in it. */
  export function hasDraft(): boolean {
    return composer?.hasText() ?? false;
  }

  /**
   * A local server with no model chosen: use the first one it reports, so a spoken request
   * doesn't fail only because nobody picked one. The choice shows in the model box.
   */
  async function fillLocalModel() {
    const config = pickedProvider;
    if (!config || !pick || pick.model.trim() || !listsOwnModels(config)) return;
    let first = fetchedModels[config.id]?.[0];
    if (!first) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 3000);
      try {
        const list = await createProvider(config).listModels({ signal: ctl.signal });
        first = list.map((m) => m.id).sort((a, b) => a.localeCompare(b))[0];
      } catch {
        // The server isn't answering; replyReady() explains what is missing.
      } finally {
        clearTimeout(timer);
      }
    }
    if (first && pick && !pick.model.trim()) pick = { ...pick, model: first };
  }

  /** Whether a reply can be asked for now. If not, says why in a notice, before anything is sent. */
  function replyReady(): boolean {
    const config = providers.find((p) => p.id === pick?.providerId);
    if (!config) {
      setNotice("Add a provider in Settings › Models to get replies.", "providers");
      return false;
    }
    if (!pick?.model.trim()) {
      setNotice(
        `Choose a model for ${config.label} below, or set a default in Settings › Models.`,
        "providers",
      );
      return false;
    }
    return true;
  }

  /**
   * Send text as if typed (a spoken request). Returns false if it couldn't be sent. `clicked`
   * marks a one-click send (a reply button, the message after connecting): it leaves the files
   * and draft in the message box alone.
   */
  export async function sendText(text: string, clicked = false): Promise<boolean> {
    if (readOnly) return false;
    if (streaming) {
      setNotice("Wait for the current reply to finish, then try again.");
      return false;
    }
    // The window can get text before the settings (and so the chat folder) have loaded.
    if (!settings) {
      try {
        settings = (await getSettings()).settings;
      } catch (e) {
        error = String(e);
        return false;
      }
    }
    // Check there is a model first: once the chat file exists the window moves on to it, and a
    // notice shown here would be lost with this view.
    await fillLocalModel();
    if (!replyReady()) return false;
    return send(text, clicked);
  }

  /** Stop the reply in progress, if any. */
  export function stopReply() {
    stop();
  }

  /** Whether a reply is being written. */
  export function isReplying(): boolean {
    return streaming;
  }

  // Once the box exists, "New chat" lets you type at once.
  $effect(() => {
    if (!untrack(() => focusOnMount)) return;
    void tick().then(() => composer?.focus());
  });

  /** Move the keyboard to the message box. */
  export function focusComposer() {
    composer?.focus();
  }

  /** Take what's typed in the message box (it's left empty), to send it with dictated text. */
  export function takeDraft(): string {
    return composer?.takeText() ?? "";
  }

  /** Holds a message until the reply being written ends. False when no reply is running. */
  export function sendAfterReply(text: string): boolean {
    return queueMessage(text, false);
  }

  /** Put dictated text in the message box, ready to edit and send. */
  export function draftText(text: string) {
    composer?.draftText(text);
  }

  let open = $state<OpenChat | null>(null);
  let settings = $state<Settings | null>(null);

  /** The mic button's dictation while it runs: live levels (null once transcribing) and the
   *  words heard so far. The finished text goes into the message box to edit or send. */
  let mic = $state<{ levels: number[] | null; text: string } | null>(null);
  const MIC_BARS = 40;
  const micAvailable = $derived(!quick && !action && inTauri() && !!settings?.voice.enabled);

  async function startMic() {
    if (mic) return;
    mic = { levels: Array(MIC_BARS).fill(0), text: "" };
    try {
      await voiceStartMain();
    } catch (e) {
      mic = null;
      setNotice(String(e));
    }
  }

  // Only the dictation for this window: its mic button's, or the talk key's while the window has
  // focus. Otherwise the talk key's goes to the quick window.
  $effect(() => {
    if (quick || action) return;
    const pending = [
      onVoiceMainKey(() => {
        if (!mic) mic = { levels: Array(MIC_BARS).fill(0), text: "" };
      }),
      onVoiceState((e) => {
        if (!mic) return;
        if (e.state === "transcribing") mic = { ...mic, levels: null };
        else if (e.state === "error") {
          mic = null;
          setNotice(e.detail ?? "Dictation didn't work.");
        } else if (e.state === "idle") {
          // Nothing heard just leaves the box as it was.
          mic = null;
        }
      }),
      onVoiceLevel((level) => {
        if (mic?.levels) mic = { ...mic, levels: [...mic.levels.slice(1), level] };
      }),
      onVoicePartial((text) => {
        if (mic) mic = { ...mic, text };
      }),
      // Only into the chat that started it: after switching chats mid-transcription, the
      // text arrives at the new chat's view, which drops it.
      onVoiceMainTranscript((text) => {
        if (mic) composer?.draftText(text);
      }),
    ];
    // A listener that registers after the view has gone is stopped as it arrives.
    const scope = createScope();
    for (const p of pending) scope.keep(p);
    return () => {
      // Leaving the chat while listening throws the recording away.
      if (untrack(() => mic)) void voiceCancel();
      scope.dispose();
    };
  });
  // Chats are saved in, and moved between, chat folders only; vaults are for the assistant.
  const libraries = $derived<Library[]>(chatLibraries(settings?.libraries ?? []));
  let loading = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  /** Settings section the notice links to. */
  let noticeLink = $state<"libraries" | "providers" | "calendar" | null>(null);
  let saving = false;
  /** A reply is streaming into this chat. */
  let streaming = $state(false);
  /** The scrolling message list. */
  let list: HTMLElement | undefined = $state(undefined);
  /** The list keeps the newest text in view, unless you've scrolled up to read. */
  let messageCount = 0;
  /** Scrolled up from the newest text: the Latest button shows. */
  let awayFromBottom = $state(false);
  function toLatest() {
    list?.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }
  $effect(() => {
    // Opening another chat starts again at its bottom.
    void chatId;
    if (!list) return;
    messageCount = untrack(() => messages.length);
    // Sending your own message brings you back to the bottom; the assistant's dots and streaming
    // text don't pull you away from what you're reading.
    return followBottom(
      list,
      () => {
        const added = messages.length > messageCount;
        messageCount = messages.length;
        return added && messages.at(-1)?.role === "user";
      },
      (following) => (awayFromBottom = !following),
    );
  });
  /** Provider and model for the next reply; starts from the chat's own, can be switched. */
  let pick = $state<Pick | null>(null);
  /** The chat the pick was made for, so opening another chat starts from that chat's own. */
  let pickedFor: string | null = null;
  const providers = $derived(settings?.providers ?? []);
  const pickedProvider = $derived(providers.find((p) => p.id === pick?.providerId));
  /** Models a local server (Ollama etc.) reports, by provider id. */
  let fetchedModels = $state<Record<string, string[]>>({});
  /** Claude Code's models for the picker; one set in settings or used before stays choosable. */
  const claudeCodeChoices = $derived.by(() => {
    const known = CLAUDE_CODE_MODELS.map((m) => ({ id: m.id, name: m.name ?? m.id }));
    const ids = new Set(known.map((m) => m.id));
    const extra = (pick?.model ? [pick.model] : []).filter((id) => !ids.has(id));
    return [...known, ...extra.map((id) => ({ id, name: id }))];
  });
  const modelOptions = $derived.by(() => {
    const base = suggestedModels(pickedProvider, open?.chat ?? null);
    const extra = (pickedProvider && fetchedModels[pickedProvider.id]) || [];
    return [...new Set([...base, ...extra])];
  });

  // Say once when the user switches to a model that gets no tools, so a reply that can't use their
  // apps isn't a surprise. Opening another chat doesn't count as switching.
  let toolsSeen: { chat: string | null; key: string } | null = null;
  $effect(() => {
    const config = pickedProvider;
    const model = pick?.model.trim() ?? "";
    if (!config || !model) return;
    const now = { chat: open ? keyOf(open.ref) : null, key: `${config.id}\n${model}` };
    const before = toolsSeen;
    toolsSeen = now;
    if (!before || before.chat !== now.chat || before.key === now.key) return;
    if (!toolsEnabled(config, model))
      setNotice(
        `Tools are off for ${modelDisplayName(model)} on ${config.label}, so it can't use your connected apps. You can turn them on in Settings › Models.`,
        "providers",
      );
  });

  /** The model files a llama.cpp server offers, with the current one kept choosable. */
  const pathModelChoices = $derived([
    ...new Set([...(pick?.model ? [pick.model] : []), ...modelOptions.filter(isPathModel)]),
  ]);

  // Local servers cost nothing to ask, so list their models; cloud providers stay manual (Settings).
  $effect(() => {
    const config = pickedProvider;
    if (!config || !listsOwnModels(config)) return;
    const id = config.id;
    const ctl = new AbortController();
    createProvider(config)
      .listModels({ signal: ctl.signal })
      .then((list) => {
        fetchedModels = {
          ...fetchedModels,
          [id]: list.map((m) => m.id).sort((a, b) => a.localeCompare(b)),
        };
      })
      .catch(() => {});
    return () => ctl.abort();
  });

  $effect(() => {
    const list = providers;
    const key = open ? keyOf(open.ref) : "";
    const valid = pick && list.some((p) => p.id === pick!.providerId);
    // A new chat that just got its file keeps what was picked before the first send.
    const carryOver = pickedFor === "" && !open?.chat.frontmatter.fields.provider;
    if (valid && (pickedFor === key || carryOver)) {
      pickedFor = key;
      return;
    }
    pick = initialPick(list, open?.chat ?? null, preferred);
    pickedFor = key;
  });

  function chooseProvider(id: string) {
    const config = providers.find((p) => p.id === id);
    if (config) pick = { providerId: id, model: config.defaultModel ?? "" };
  }

  /** Bumped when a reply starts, so the view follows it. */
  let streamStarts = $state(0);

  const messages = $derived(open?.chat.body.messages ?? []);
  // A calendar call that failed while macOS isn't letting Interfacer read calendars: say so, with a
  // button to the page in System Settings where it is turned on.
  /** Asks macOS for access if it hasn't been asked yet; otherwise opens the page that turns it on. */
  async function fixCalendarAccess() {
    try {
      if ((await calendarAccessStatus()) === "not-determined") await requestCalendarAccess();
      else await openCalendarPrivacySettings();
    } catch {
      /* the notice stays; the user can open System Settings by hand */
    }
  }
  let wasStreaming = false;
  $effect(() => {
    // Only a reply that has just finished is looked at, so opening an old chat shows nothing.
    const finished = wasStreaming && !streaming;
    wasStreaming = streaming;
    if (quick || side || !finished) return;
    const last = messages.at(-1);
    const calls = (last?.role === "assistant" ? (last.parts ?? []) : []).filter(
      (p) => p.type === "tool" && p.name?.startsWith("mcp__Apple_Calendar__"),
    );
    if (calls.some((p) => p.type === "tool" && p.meta?.status === "error")) {
      void calendarAccessStatus()
        .then((status) => {
          const note = calendarAccessNote(status);
          if (note) setNotice(note, "calendar");
        })
        .catch(() => {});
    } else if (calls.length > 0 && noticeLink === "calendar") {
      // A calendar call worked since: the access notice no longer applies.
      setNotice(null);
    }
  });
  // The Behind the scenes tab belongs to one chat: it closes when you open another.
  $effect(() => {
    if (quick || side || !open) return;
    const inspected = sidePanel.inspection?.chatKey;
    if (inspected && inspected !== keyOf(open.ref)) closeInspectionTab();
  });
  // The side panel lists the artifacts this chat made (the small windows have no panel).
  $effect(() => {
    if (quick || side) return;
    const key = open ? keyOf(open.ref) : null;
    const parts = messages.flatMap((m) => (m.role === "assistant" ? (m.parts ?? []) : []));
    const made = artifactsIn(parts);
    setRelated(key, made);
    // Older results don't say which library the page is in: look it up by its path.
    const legacy = legacyArtifactsIn(parts);
    if (key === null || legacy.length === 0) return;
    let stale = false;
    void listArtifacts()
      .then((all) => {
        if (stale) return;
        const more = legacy.flatMap((l) => {
          const hit = all.find((a) => a.path === l.path);
          return hit ? [{ libraryId: hit.libraryId, path: hit.path, title: l.title }] : [];
        });
        if (more.length > 0) setRelated(key, [...more, ...made]);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  });
  /** The agent folder, where a chat's "Save as skill" puts the skill. */
  const agentFolder = $derived(settings ? agentLibrary(settings) : undefined);
  /**
   * Issues the chat's tool results mention, for issue chips. Rebuilt only when a result changes
   * (`issuesKey`), so the chips don't redraw on every token of a reply being written.
   */
  const issuesVersion = $derived(issuesKey(messages));
  const issues = $derived.by(() => {
    void issuesVersion;
    return untrack(() => collectIssues(messages));
  });
  const title = $derived(open?.chat.frontmatter.fields.title ?? "New chat");
  const readOnly = $derived(open?.chat.readOnly ?? false);

  // A channel with nothing in it yet greets you and offers to suggest what it can do there.
  // "Everything", the main thread, looks the same, with its own welcome words.
  const topic = $derived(!!open && isTopicChannel(open.chat.frontmatter.fields.tags));
  const everything = $derived(!!open && !!open.chat.frontmatter.fields.tags?.includes(MAIN_TAG));
  const channel = $derived(!quick && (topic || everything));
  /** "No" hides the greeting for this channel for good; "Not now" until you open it again. */
  const INTRO_OFF = "channel-intro-off:";
  /** Remembered by the chat's own id, so renaming or moving the channel keeps the answer. */
  const introKey = $derived(open?.chat.frontmatter.fields.id ?? chatId ?? null);
  let introNotNow = $state(false);
  let introAnswered = $state(0);
  const introOff = $derived.by(() => {
    void introAnswered;
    if (!introKey) return false;
    try {
      return localStorage.getItem(INTRO_OFF + introKey) === "1";
    } catch {
      // Storage can be blocked; the greeting just shows again.
      return false;
    }
  });
  const channelIntro = $derived(
    channel && !loading && !readOnly && messages.length === 0 && !introOff && !introNotNow,
  );
  // The experimental suggestion card (Settings › General › Experimental): one suggested task in
  // Everything while it is empty. Hide remembers which suggestion, so a different one still shows.
  const CARD_HIDDEN = "suggestion-hidden:";
  let suggestion = $state<Suggestion | null>(null);
  let cardHidden = $state(0);
  const cardOn = $derived(!!settings?.experimental?.suggestionCard);
  $effect(() => {
    suggestion = null;
    if (!everything || !cardOn || loading || messages.length > 0) return;
    let stale = false;
    loadSuggestion()
      .then((found) => {
        if (!stale) suggestion = found;
      })
      .catch(() => {
        // No card when the task app can't be read.
      });
    return () => (stale = true);
  });
  const card = $derived.by(() => {
    void cardHidden;
    if (!suggestion || !introKey) return null;
    try {
      return localStorage.getItem(CARD_HIDDEN + introKey) === suggestion.title ? null : suggestion;
    } catch {
      return suggestion;
    }
  });
  function hideCard() {
    if (!suggestion || !introKey) return;
    try {
      localStorage.setItem(CARD_HIDDEN + introKey, suggestion.title);
    } catch {
      // Not remembered; it shows again next time.
    }
    cardHidden++;
  }
  function startCard() {
    if (card) void sendText(card.prompt, true);
  }
  function hideIntro(forGood: boolean) {
    introNotNow = true;
    if (!forGood || !introKey) return;
    try {
      localStorage.setItem(INTRO_OFF + introKey, "1");
      introAnswered++;
    } catch {
      // Not remembered; it shows again next time.
    }
  }
  /** When the channel was made, as "Today 9:26 PM" or "Nov 28, 9:26 PM". */
  const introTime = $derived.by(() => {
    const created = open?.chat.frontmatter.fields.created;
    const when = created ? new Date(created) : new Date();
    if (Number.isNaN(when.getTime())) return "";
    const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const today = when.toDateString() === new Date().toDateString();
    return today
      ? `Today ${time}`
      : `${when.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
  });
  const otherLibraries = $derived(libraries.filter((l) => l.id !== open?.ref.libraryId));

  // A window left open (the floating or quick chat) picks up what Settings changed, such as the
  // Experimental switches, when you come back to it.
  $effect(() => {
    const again = () =>
      void getSettings()
        .then((r) => (settings = r.settings))
        .catch(() => {});
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  });

  $effect(() => {
    getSettings()
      .then((r) => (settings = r.settings))
      .catch((e: unknown) => (error = String(e)));
    if (!chatId) return;
    const ref = refFromKey(chatId);
    if (!ref) {
      error = "That chat link isn't valid.";
      return;
    }
    if (isStreaming(chatId)) return; // the stream below supplies the chat
    loading = true;
    openChatFile(ref)
      .then((o) => (open = o))
      .catch((e: unknown) => (error = `Couldn't open this chat: ${String(e)}`))
      .finally(() => (loading = false));
  });

  // Follow a reply streaming into this chat, even one started before this view was shown.
  $effect(() => {
    void streamStarts;
    if (!chatId) return;
    const key = chatId;
    return subscribe(key, (o, done) => {
      open = copyForView(o);
      streaming = !done;
      if (done) waitingNote = null;
      if (done) {
        if (fellBackPending) {
          fellBackPending = false;
          setNotice(FELL_BACK);
          void saveMode("manual");
        } else if (o.notice) notice = o.notice;
        if (keyOf(o.ref) !== key) {
          chatsChanged();
          go(keyOf(o.ref));
        }
      }
    });
  });

  /** New top-level objects so the view re-renders text a stream appended in place. */
  function copyForView(o: OpenChat): OpenChat {
    return {
      ...o,
      chat: {
        ...o.chat,
        body: { ...o.chat.body, messages: o.chat.body.messages.map((m) => ({ ...m })) },
      },
    };
  }

  /** What to show under an assistant message that didn't finish. */
  function statusLabel(message: (typeof messages)[number], last: boolean): string | null {
    if (message.role !== "assistant") return null;
    const status = message.meta?.status;
    if (status === "streaming") return streaming && last ? null : "Interrupted";
    if (status === "cancelled") return "Stopped";
    if (status === "error") {
      const failure = message.meta?.error ?? "The reply failed.";
      // The detail Claude Code gave is noise next to the Sign in button.
      return failure.startsWith(CLAUDE_SIGN_IN_MESSAGE) ? CLAUDE_SIGN_IN_MESSAGE : failure;
    }
    return null;
  }

  /** Whether this reply failed because Claude Code is signed out. */
  function needsSignIn(message: (typeof messages)[number], last: boolean): boolean {
    return (
      last &&
      message.role === "assistant" &&
      message.meta?.status === "error" &&
      (message.meta.error ?? "").startsWith(CLAUDE_SIGN_IN_MESSAGE)
    );
  }

  let signingIn = $state(false);
  let signInNote = $state<string | null>(null);

  /** Sign in to Claude Code in the browser, then send the last message again. */
  async function signInAndRetry() {
    if (signingIn || !open) return;
    const chatKey = keyOf(open.ref);
    signingIn = true;
    signInNote = "Finish signing in in your browser…";
    try {
      if (!(await claudeCodeSignIn())) {
        signInNote = "Sign in didn't finish. Try again.";
        return;
      }
      signInNote = null;
      // Signing in can take minutes: only retry if the same chat is still open.
      if (!open || keyOf(open.ref) !== chatKey) return;
      const next = $state.snapshot(open) as OpenChat;
      const failed = next.chat.body.messages.at(-1);
      if (failed?.role !== "assistant" || failed.meta?.status !== "error") return;
      // The failed reply goes, so the retry answers the same message. It is only dropped from
      // this copy: if the reply can't start, the chat file is untouched and the button stays.
      next.chat.body.messages.pop();
      reply(next);
    } catch (e) {
      signInNote = e instanceof Error ? e.message : String(e);
    } finally {
      signingIn = false;
    }
  }

  // A new reply starts afresh: an old sign-in note doesn't belong to it.
  $effect(() => {
    if (streaming) signInNote = null;
  });

  // Tell the quick windows when the chat is working or waiting for an answer.
  $effect(() => {
    onBusy?.(streaming || approvals.length > 0 || held.length > 0);
  });

  // In the quick action window, hand the keyboard to the message box once the reply is done, so
  // a reply can be typed (or dictated with the talk key) straight away.
  let wasBusy = false;
  $effect(() => {
    const busyNow = streaming || approvals.length > 0 || held.length > 0;
    if (action && wasBusy && !busyNow) queueMicrotask(() => composer?.focus());
    wasBusy = busyNow;
  });

  // Live reload: when Obsidian or the plugin edits this chat's file, show the new contents.
  $effect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void onChatFileChanged((change) => {
      const current = open;
      if (
        !current ||
        change.libraryId !== current.ref.libraryId ||
        change.path !== current.ref.path
      )
        return;
      if (change.kind === "removed") {
        setNotice(
          "This chat was moved or deleted outside Interfacer. Sending a message saves it again.",
        );
        return;
      }
      // A save in progress merges outside changes itself; so do the saves of a streaming reply.
      if (saving || isStreaming(keyOf(current.ref))) return;
      void readChat(current.ref.libraryId, current.ref.path).then((file) => {
        if (!open || file.text === open.baseText) return; // our own write
        const { chat, warnings } = parseChat(file.text);
        open = {
          ...open,
          chat,
          warnings,
          modifiedMs: file.modifiedMs,
          version: file.version,
          baseText: file.text,
        };
        setNotice("Updated with changes made outside Interfacer.");
      });
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  });

  // A small window tells the app which chat it shows, so the model there can close the window.
  $effect(() => {
    // Best effort: without it, the model just isn't offered the close tool.
    if (quick && !side) void quickShowing(open ? keyOf(open.ref) : null).catch(() => {});
  });

  function go(key: string) {
    if (quick) onChatKey?.(key);
    else location.hash = href({ name: "chat", chatId: key });
  }

  /** Set while the provider is busy and the request waits to be tried again. */
  let waitingNote = $state<string | null>(null);

  function setNotice(
    text: string | null,
    link: "libraries" | "providers" | "calendar" | null = null,
  ) {
    notice = text;
    noticeLink = link;
  }

  /** The tools the provider is set to send: all of them, or just the ones chosen for it. */
  function withSelection(
    host: ToolHost,
    allowed: string[] | undefined,
    onDemand: boolean | undefined,
    chatKey: string,
  ): ToolHost {
    const chosen = allowed ? restrictTools(host, allowed) : host;
    // Not set for this provider: connector tools are held back when they are big (Settings ›
    // General › Tools), and the app's own tools always go.
    if (!onDemand)
      return settings?.tools?.toolLoading === "off"
        ? chosen
        : onDemandTools(chosen, loadedFor(chatKey), {
            core: true,
            engage: (defs) => holdsConnectorTools(settings?.tools?.toolLoading, defs),
          });
    return onDemandTools(chosen, loadedFor(chatKey));
  }
  /** Adds the `delegate` tool, which hands a task to a helper in its own chat. */
  function withHelpers(host: ToolHost, o: OpenChat, config: ProviderConfig, model: string) {
    // A provider set to send only chosen tools gets just those: its list can't name `delegate`.
    if (!settings?.experimental?.subagents || config.allowedTools) return host;
    return subagentTools(host, helperRunnerFor({ parent: o.ref, mode, config, model, settings }), {
      helperModel: pickHelperModel(settings) !== null,
    });
  }
  /** The tools loaded so far in each chat, by chat key. */
  const loadedTools = new Map<string, Set<string>>();
  /** What was loaded for an earlier reply stays loaded for the next one in this chat. */
  function loadedFor(chatKey: string): Set<string> {
    let loaded = loadedTools.get(chatKey);
    if (!loaded) loadedTools.set(chatKey, (loaded = new Set()));
    return loaded;
  }

  /** Everything placed before the chat's own system prompt: instructions, project, memory. */
  async function fullContextFor(o: OpenChat): Promise<{ text: string; notices: string[] }> {
    const project = await projectContextFor(o);
    // A coding chat gets its folder's instructions in place of the agent folder's, which name
    // tools it doesn't have.
    const folderId = o.chat.frontmatter.fields.codeFolder;
    const agent =
      folderId !== undefined
        ? await codeContext(folderId)
        : // The agent folder's instructions come first, then the project's.
          settings
          ? await agentContext(settings, undefined, undefined, { persona: true })
          : { text: "", notices: [] };
    const base = {
      text: [agent.text, project.text].filter(Boolean).join("\n\n"),
      notices: [...agent.notices, ...project.notices],
    };
    const extra = context?.().trim();
    return extra ? { ...base, text: [base.text, extra].filter(Boolean).join("\n\n") } : base;
  }

  /** The tools a reply in this chat is offered, behind the permission gate. */
  function toolHostFor(o: OpenChat, config: ProviderConfig, model: string): ToolHost {
    return withHelpers(
      withSelection(
        gateHost(keyOf(o.ref), mode, reviewerFor(keyOf(o.ref))),
        codingSelection(config.allowedTools, o.chat.frontmatter.fields.codeFolder),
        config.lazyTools,
        keyOf(o.ref),
      ),
      o,
      config,
      model,
    );
  }

  // ── Behind the scenes ────────────────────────────────────────────────────────────────
  async function showScenes() {
    if (!open) return;
    const o = open;
    const chatKey = keyOf(o.ref);
    const config = pickedProvider;
    const model = pick?.model.trim() ?? "";
    const id = openInspectionTab({
      chatKey,
      breakdown: null,
      problem: null,
      fileText: o.baseText,
      path: o.ref.path,
      target: config ? `${config.label} (${model})` : "the model",
    });
    try {
      let tools: ToolDefinition[] = [];
      if (config && model && toolsEnabled(config, model)) {
        // Claude Code gets its tools from the app's own tool server, so ask that for the real list.
        tools =
          config.preset === "claude-code"
            ? (await listClaudeCodeTools(chatKey)).map(toDefinition)
            : await toolHostFor(o, config, model).definitions();
      }
      updateInspection(id, {
        breakdown: describeRequest({
          chat: o.chat,
          context: (await fullContextFor(o)).text,
          defaultPrompt: settings?.defaultSystemPrompt ?? null,
          tools,
          model,
        }),
      });
    } catch (e) {
      updateInspection(id, { problem: `Couldn't read what would be sent: ${String(e)}` });
    }
  }

  /** Ask the configured provider for a reply (OpenAI-compatible presets for now). */
  function reply(o: OpenChat) {
    const config = providers.find((p) => p.id === pick?.providerId);
    if (!config) {
      setNotice("Add a provider in Settings › Models to get replies.", "providers");
      return;
    }
    const model = pick?.model.trim() ?? "";
    if (!model) {
      setNotice(
        `Choose a model for ${config.label} below, or set a default in Settings › Models.`,
        "providers",
      );
      return;
    }
    const agent = o.chat.frontmatter.fields.codeAgent;
    if (agent && agent !== INTERFACER_AGENT) {
      setNotice(`This chat uses the “${agent}” agent, which this version doesn't have.`);
      return;
    }
    let provider;
    try {
      provider = createProvider(
        config,
        undefined,
        { categories: settings?.redaction ?? {} },
        // Claude Code runs its own tool loop: its calls go through this chat's gate, in its mode.
        { toolContext: () => ({ chatKey: keyOf(o.ref), mode }) },
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e), "providers");
      return;
    }
    // In a small window, the app learns which chat it shows before the model asks for its tools
    // (sent first, so it is handled before the reply asks for them).
    if (quick && !side) void quickShowing(keyOf(o.ref)).catch(() => {});
    startStream(
      keyOf(o.ref),
      o,
      { provider, providerId: config.id, model },
      {
        defaultSystemPrompt: settings?.defaultSystemPrompt ?? null,
        redaction: { categories: settings?.redaction ?? {} },
        onNotice: (notices) => setNotice(notices.join(" ")),
        onWaiting: (note) => (waitingNote = note),
        onRedacted: (counts, replyId) => rememberHidden(replyId, counts),
        onFallback: () => fellBack(keyOf(o.ref)),
        projectContext: () => fullContextFor(o),
        ...(o.chat.frontmatter.fields.codeFolder !== undefined
          ? { maxToolSteps: CODE_MAX_TOOL_STEPS }
          : {}),
        ...(toolsEnabled(config, model)
          ? {
              tools: toolHostFor(o, config, model),
            }
          : {}),
        ...(mode === "auto" ? { screen: screenFor(keyOf(o.ref)) } : {}),
        // The summary of an old part of a long chat is written by the helper model, when set.
        helper: settings ? helperProvider(settings) : null,
        compaction: settings?.experimental?.compaction === true,
      },
    ).catch((e: unknown) => (error = `The reply couldn't be saved: ${String(e)}`));
    streamStarts++;
  }

  /**
   * Auto's reviewer for one chat (task 7.2): the model picked in Settings › Permissions, shown
   * the chat's latest messages. With none picked (or it can't be built), every review is "ask".
   */
  function reviewerFor(key: string): ReviewHandler {
    return async (request, signal) => {
      const model = reviewerModel();
      if (!model)
        return {
          decision: "ask",
          reason:
            "No reviewer model is picked, so Auto asks you. Pick one in Settings › Permissions › Auto mode reviewer.",
        };
      const messages = open && keyOf(open.ref) === key ? open.chat.body.messages : [];
      const recent = messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({ role: m.role as "user" | "assistant", text: messageText(m) }));
      return review(
        model.provider,
        {
          model: model.model,
          recent,
          tool: request.tool,
          action: request.action,
          why: request.why,
        },
        { signal },
      );
    };
  }

  /**
   * The chat's project's instructions and reference files (task 8.2a). Read fresh for every
   * reply, so edits in the project (here or in Obsidian) apply to the next message.
   */
  async function projectContextFor(o: OpenChat): Promise<{ text: string; notices: string[] }> {
    const own = await ownContextFor(o);
    // A chat limited to some folders is told which ones it can use.
    const folders = foldersBlock(o.chat.frontmatter.fields.folders, settings?.libraries ?? []);
    const base = folders ? { ...own, text: [own.text, folders].filter(Boolean).join("\n\n") } : own;
    // A channel keeps its own project context and also shares the quick chat's memory note.
    if (!isTopicChannel(o.chat.frontmatter.fields.tags)) return base;
    const memory = await channelMemory(o.ref.libraryId, undefined, !!agentFolder);
    return memory ? { ...base, text: [base.text, memory].filter(Boolean).join("\n\n") } : base;
  }

  async function ownContextFor(o: OpenChat): Promise<{ text: string; notices: string[] }> {
    const fields = o.chat.frontmatter.fields;
    // The quick chat's threads carry its assistant instructions and memory note.
    if (isQuickChat(fields.tags)) {
      return {
        text: await quickContext(
          o.ref.libraryId,
          fields.tags,
          settings?.voice.actionPrompt,
          undefined,
          !!agentFolder,
        ),
        notices: [],
      };
    }
    // Most chats have no project: don't scan the libraries for them.
    if (!fields.projectId && !fields.project && !projectFolderOf(o.ref.path))
      return { text: "", notices: [] };
    try {
      const { projects } = await loadProjects();
      const project = chatProject(fields, o.ref.libraryId, o.ref.path, projects);
      if (!project) {
        return fields.projectId
          ? {
              text: "",
              notices: ["This chat's project wasn't found, so its instructions weren't sent."],
            }
          : { text: "", notices: [] };
      }
      const context = await projectContext(project);
      // A coding chat can't make artifacts, so it isn't told how to.
      const note = fields.codeFolder === undefined ? artifactNote(project) : "";
      return { ...context, text: [context.text, note].filter(Boolean).join(SECTION_BREAK) };
    } catch (e) {
      return { text: "", notices: [`The project couldn't be read: ${String(e)}`] };
    }
  }

  /** The reviewer model from Settings, ready to call; null when none is picked. */
  // A different reviewer gets a fresh start: the chats marked "didn't answer" are tried again.
  $effect(() => {
    noteReviewer(`${settings?.reviewer?.providerId ?? ""}\0${settings?.reviewer?.model ?? ""}`);
  });

  function reviewerModel(): { provider: Provider; model: string } | null {
    const pickR = settings?.reviewer;
    const config = providers.find((p) => p.id === pickR?.providerId);
    const model = pickR?.model.trim() ?? "";
    if (!config || !model) return null;
    try {
      return {
        provider: createProvider(
          config,
          undefined,
          { categories: settings?.redaction ?? {} },
          { purpose: "helper" },
        ),
        model,
      };
    } catch {
      return null;
    }
  }

  /**
   * Auto's prompt-injection screen for one chat (task 7.3): patterns, then the reviewer model
   * when one is picked. A flagged result waits for the user (`HeldResult`).
   */
  function screenFor(key: string): ResultScreen {
    return async (call, signal) => {
      // After the reviewer failed to answer once, this chat's results are checked by the fixed
      // patterns only, so it isn't waited for again on every result.
      const checked = await screenResult(
        call.name,
        call.result,
        reviewerDown.has(key) ? undefined : (reviewerModel() ?? undefined),
        { ...(signal ? { signal } : {}) },
      );
      if (checked.unavailable) {
        reviewerDown.add(key);
        checked.reason = `${checked.reason}. The reviewer model didn't answer, so the rest of this chat's results are checked by fixed rules only.`;
      }
      if (!checked.suspicious) return null;
      const allowed = await hold(
        {
          chatKey: key,
          tool: call.name,
          reason: checked.reason,
          signals: checked.signals,
          result: call.result,
        },
        signal,
      );
      return {
        flagged: checked.reason,
        allowed,
        ...(checked.unavailable ? { unchecked: true } : {}),
      };
    };
  }

  /** A system prompt chosen before a new chat has a file; written when the file is created. */
  let pendingPrompt = $state<string | null>(null);
  /** The system prompt dialog is open (from the ⋯ menu, or under the box in a new chat). */
  let promptOpen = $state(false);
  /** The channel's Folders dialog (which folders its tools may use). */
  let foldersOpen = $state(false);
  const chatFolders = $derived(open?.chat.frontmatter.fields.folders);
  /**
   * "Save as skill" only shows when it can work: an agent folder the chat may use, and a model
   * that is given tools (the assistant saves the skill with a tool).
   */
  const toolsOn = $derived(
    !!pickedProvider && toolsEnabled(pickedProvider, pick?.model.trim() ?? ""),
  );
  const canSaveSkill = $derived(
    !!agentFolder &&
      messages.length > 0 &&
      toolsOn &&
      (!chatFolders || chatFolders.includes(agentFolder.id)),
  );
  /** Whether the chat may use the agent folder (a chat limited to some folders may not). */
  const agentUsable = $derived(
    !!agentFolder && toolsOn && (!chatFolders || chatFolders.includes(agentFolder.id)),
  );

  // The agent folder's skills, for the slash menu. Read again when a reply ends, since the
  // assistant may have saved one.
  let skills = $state<SkillInfo[]>([]);
  $effect(() => {
    void streaming;
    const id = agentUsable ? agentFolder?.id : undefined;
    if (!id) {
      skills = [];
      return;
    }
    let stale = false;
    listSkills(id).then(
      (list) => {
        if (!stale) skills = list;
      },
      () => {
        if (!stale) skills = [];
      },
    );
    return () => {
      stale = true;
    };
  });

  /** What "/" offers in the message box: the app's own commands, then the agent folder's skills. */
  const slashCommands = $derived.by((): SlashCommand[] => {
    const own: SlashCommand[] = [];
    if (agentUsable)
      own.push({
        name: "remember",
        description: "Keep something in memory for every chat",
        insert: "Remember that ",
      });
    if (toolsOn)
      own.push({
        name: "search",
        description: "Look through your past chats and notes",
        insert: "Search my past chats and notes for ",
      });
    if (canSaveSkill && agentFolder && !streaming && !readOnly)
      own.push({
        name: "save-skill",
        description: "Turn this chat into a skill",
        run: () => void send(saveSkillPrompt(agentFolder.label), true),
      });
    if (open && !quick && !readOnly)
      own.push({
        name: "prompt",
        description: "Edit this chat's system prompt",
        run: () => (promptOpen = true),
      });
    return [...own, ...skillCommands(skills, own)];
  });
  const chatPrompt = $derived(
    open ? open.chat.frontmatter.fields.systemPrompt : (pendingPrompt ?? undefined),
  );
  const hasOwnPrompt = $derived(!!chatPrompt?.trim());

  // ── Project (task 8.2c) ────────────────────────────────────────────────────────────────
  let projectList = $state<LoadedProject[]>([]);
  let projectsLoaded = $state(false);
  $effect(() => {
    loadProjects()
      .then((r) => (projectList = r.projects))
      .catch(() => (projectList = []))
      .finally(() => (projectsLoaded = true));
  });
  /** The project picked before the chat has a file; it goes into the file when it's created. */
  let pendingProject = $state<LoadedProject | null>(null);
  const currentProject = $derived(
    open
      ? chatProject(open.chat.frontmatter.fields, open.ref.libraryId, open.ref.path, projectList)
      : (pendingProject ?? undefined),
  );

  /** A plugin or vault project has no id yet: give it one, so a chat can point to it. */
  async function withProjectId(project: LoadedProject): Promise<LoadedProject | null> {
    if (project.id) return project;
    const r = await saveProject(project, {});
    if (r.status === "conflict") {
      error = "That project was changed outside Interfacer. Try again.";
      projectList = (await loadProjects()).projects;
      return null;
    }
    const saved = r.project;
    projectList = projectList.map((x) =>
      x.path === saved.path && x.libraryId === saved.libraryId ? saved : x,
    );
    return saved;
  }

  /** The new chat's project for `createChatFile`, once any id it needs is written. */
  async function pendingProjectRef(): Promise<{ project?: { id: string; name: string } }> {
    if (!pendingProject) return {};
    const p = await withProjectId(pendingProject);
    if (!p) throw new Error("The project changed outside Interfacer. Pick it again.");
    return { project: { id: p.id!, name: p.name } };
  }

  /** Put the chat in a project (its id and name go in the chat file), or take it out. */
  async function chooseProject(project: LoadedProject | null) {
    // A new chat has no file yet: remember the pick for when it's created.
    if (!open) {
      pendingProject = project;
      return;
    }
    error = null;
    saving = true;
    try {
      let p = project;
      if (p) {
        p = await withProjectId(p);
        if (!p) return;
      }
      const next = $state.snapshot(open) as OpenChat;
      const fields = next.chat.frontmatter.fields;
      if (p) {
        fields.projectId = p.id!;
        fields.project = p.name;
      } else {
        delete fields.projectId;
        delete fields.project;
      }
      const saved = await saveChatFile(next);
      open = saved;
      setNotice(saved.notice ?? null);
    } catch (e) {
      error = `Couldn't change the project: ${String(e)}`;
    } finally {
      saving = false;
    }
  }

  async function saveSystemPrompt(prompt: string | null) {
    if (!open) {
      pendingPrompt = prompt;
      return;
    }
    error = null;
    saving = true;
    try {
      const next = $state.snapshot(open) as OpenChat;
      if (prompt === null) delete next.chat.frontmatter.fields.systemPrompt;
      else next.chat.frontmatter.fields.systemPrompt = prompt;
      const saved = await saveChatFile(next);
      open = saved;
      setNotice(saved.notice ?? null);
    } catch (e) {
      error = `Couldn't save the system prompt: ${String(e)}`;
    } finally {
      saving = false;
    }
  }

  /** Saves which folders this chat's tools may use; null lets it use every folder. */
  async function saveFolders(folders: string[] | null) {
    if (!open) return;
    error = null;
    saving = true;
    try {
      const next = $state.snapshot(open) as OpenChat;
      if (folders === null) delete next.chat.frontmatter.fields.folders;
      else next.chat.frontmatter.fields.folders = folders;
      const saved = await saveChatFile(next);
      open = saved;
      setNotice(saved.notice ?? null);
    } catch (e) {
      error = `Couldn't save the folders: ${String(e)}`;
    } finally {
      saving = false;
    }
  }

  /**
   * A message sent while a reply runs, held until it can go. `redirect`: the reply was asked to
   * wrap up at its next safe point so this goes next; otherwise it waits for the reply to end.
   */
  let queued = $state<{ key: string; text: string; redirect: boolean } | null>(null);

  /** Hold a message sent while a reply runs. Enter redirects the reply; Cmd+Enter (Ctrl+Enter off a Mac) waits. */
  function queueMessage(text: string, redirect: boolean): boolean {
    if (!open || !streaming) return false;
    const key = keyOf(open.ref);
    const earlier = queued?.key === key ? queued : null;
    queued = {
      key,
      text: earlier ? `${earlier.text}\n\n${text}` : text,
      redirect: redirect || earlier?.redirect === true,
    };
    if (queued.redirect) redirectStream(key);
    return true;
  }

  /** Take the held message back into the message box. */
  function undoQueued() {
    const held = queued;
    queued = null;
    if (!held) return;
    if (held.redirect) redirectStream(held.key, false);
    composer?.draftText(held.text);
  }

  /** The message can't go from this view any more: it becomes the chat's draft, and its reply is
   *  no longer asked to wrap up for it. */
  function keepAsDraft(held: { key: string; text: string; redirect: boolean }) {
    if (held.redirect) redirectStream(held.key, false);
    const draft = getDraft(held.key);
    setDraft(held.key, { ...draft, text: [draft.text, held.text].filter(Boolean).join("\n\n") });
  }

  // Leaving the chat (New chat, Settings, another chat) with a message held keeps it as a draft.
  $effect(() => () => {
    const held = untrack(() => queued);
    if (held) keepAsDraft(held);
  });

  // When the reply ends, the held message goes, unless the reply failed: then it goes back in the
  // box. In another chat by then (the view moved on), it is kept as that chat's draft.
  $effect(() => {
    if (streaming || !queued) return;
    const held = queued;
    untrack(() => {
      queued = null;
      if (!open || keyOf(open.ref) !== held.key) {
        keepAsDraft(held);
        return;
      }
      if (messages.at(-1)?.meta?.status === "error") composer?.draftText(held.text);
      else void send(held.text);
    });
  });

  function stop() {
    if (!open) return;
    // Stop means stop: what was waiting to be sent goes back in the box.
    if (queued?.key === keyOf(open.ref)) undoQueued();
    stopStream(keyOf(open.ref));
    // Stopping the reply also ends any command it started in the background.
    void endChatProcesses(keyOf(open.ref)).catch(() => {});
  }

  // Closing the chat (or switching this view to another) ends its background commands.
  $effect(() => {
    const key = openKey;
    if (!key) return;
    return () => void endChatProcesses(key).catch(() => {});
  });

  // ── Tool approvals (task 5.2) ─────────────────────────────────────────────────────────
  let approvals = $state<ApprovalRequest[]>([]);
  $effect(() => {
    const key = openKey;
    if (!key) {
      approvals = [];
      return;
    }
    return watchApprovals(key, (list) => (approvals = list));
  });

  // ── Results held by Auto's prompt-injection screen (task 7.3) ──────────────────────────
  let held = $state<Held[]>([]);
  $effect(() => {
    const key = openKey;
    if (!key) {
      held = [];
      return;
    }
    return watchHeld(key, (list) => (held = list));
  });

  /** The mode the gate decides by. A file can't grant itself Bypass or Auto (D5). */
  // ── Permission mode (task 5.4) ──────────────────────────────────────────────────────
  // The chat file's mode is only a request (D5): Bypass applies after the user confirms it in
  // Rust's native dialog this session, and Rust checks that again for every call.
  let mode = $state<PermissionMode>("manual");
  /** The mode before Plan, restored when the plan is approved. */
  let beforePlan: PermissionMode = "manual";
  let modeFor: string | null = null;

  $effect(() => {
    const key = openKey;
    if (!key || modeFor === key) return;
    modeFor = key;
    // A chat you put in Auto keeps it, after a restart too; the file alone can't turn it on (D5).
    if (autoChats.has(key)) {
      mode = "auto";
      return;
    }
    const raw = untrack(() => open?.chat.frontmatter.fields.permissionMode);
    const wanted = modeFromFile(raw);
    if (raw === "auto") {
      mode = "manual";
      setNotice("This chat was set to Auto. Choose Auto again to turn it on.");
      return;
    }
    if (wanted !== "bypass") {
      mode = wanted;
      return;
    }
    mode = "manual";
    void bypassEnabled(key).then((on) => {
      if (on) mode = "bypass";
      else
        setNotice(
          "This chat was set to Bypass. Choose Bypass again to turn it on for this session.",
        );
    });
  });

  /** Too many reviewer denials: Rust already decides this chat as Manual; follow it (task 7.4). */
  const FELL_BACK = `Auto's reviewer denied ${FALLBACK_CONSECUTIVE} calls in a row (or ${FALLBACK_TOTAL} this session), so this chat is back in Manual. Choose Auto again to turn it back on.`;
  /** The mode is saved to the file when the reply ends, so the reply's own saves don't merge. */
  let fellBackPending = false;

  function fellBack(key: string) {
    if (openKey !== key || mode !== "auto") return;
    mode = "manual";
    autoChats.delete(key);
    fellBackPending = true;
    setNotice(FELL_BACK);
  }

  async function chooseMode(next: PermissionMode) {
    if (next === mode) return;
    const key = openKey;
    if (next === "auto" && key) await resumeAuto(key);
    if (next === "bypass") {
      if (!key) {
        setNotice("Send a first message before turning on Bypass.");
        return;
      }
      if (!(await enableBypass(key))) return;
    } else if (mode === "bypass" && key) {
      await disableBypass(key);
    }
    if (next === "plan") beforePlan = mode === "bypass" ? "manual" : mode;
    mode = next;
    if (key) {
      if (next === "auto") autoChats.add(key);
      else autoChats.delete(key);
    }
    await saveMode(next);
  }

  /** The chat file keeps its mode (task 5.6); it's a request, re-checked by Rust each call. */
  async function saveMode(next: PermissionMode) {
    if (!open || readOnly || open.chat.frontmatter.fields.permissionMode === next) return;
    try {
      const snapshot = $state.snapshot(open) as OpenChat;
      snapshot.chat.frontmatter.fields.permissionMode = next;
      const saved = await saveChatFile(snapshot);
      open = saved;
      if (saved.notice) setNotice(saved.notice);
    } catch (e) {
      error = `Couldn't save the mode: ${String(e)}`;
    }
  }

  // A new chat starts in the default mode from Settings (Manual unless changed there).
  // Quick chats can have their own default (Settings › Permissions). Auto is allowed as a
  // default, so it's kept in memory when the chat file is created (the file itself says Manual).
  let defaultApplied = false;
  $effect(() => {
    if (defaultApplied || chatId || !settings) return;
    defaultApplied = true;
    const wanted =
      (quick ? settings.voice?.quickPermissionMode : null) ?? settings.defaultPermissionMode;
    mode = wanted === "auto" ? "auto" : modeFromFile(wanted);
  });

  async function approvePlan() {
    await chooseMode(beforePlan);
    await send(APPROVE_PLAN_MESSAGE);
  }

  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      const next = modeForShortcut(e);
      if (!next || streaming) return;
      e.preventDefault();
      void chooseMode(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ── Branches (task 4.5) ─────────────────────────────────────────────────────────────────
  let points = $state<BranchPoint[]>([]);
  let libraryPaths: string[] = [];
  let threadTick = $state(0);
  let editingIndex = $state<number | null>(null);
  let editText = $state("");
  let branching = $state(false);
  const openKey = $derived(open ? keyOf(open.ref) : null);

  // A reply you watched here, in whichever window, isn't listed as finished.
  $effect(() => {
    const key = openKey;
    if (key) return untrack(() => showing(key));
  });

  /**
   * The user connected a service from a Connect card in message `index`: once the reply in
   * progress is done, the chat carries on by itself, unless they've written since or left.
   */
  let carryOn = $state<{ key: string; name: string; count: number } | null>(null);
  function connectedFrom(index: number, name: string) {
    if (!openKey || readOnly || !mayContinue(messages, index)) return;
    carryOn = { key: openKey, name, count: messages.length };
  }
  $effect(() => {
    const next = carryOn;
    if (!next || streaming) return;
    carryOn = null;
    if (openKey === next.key && messages.length === next.count) {
      // The message carries on the same task, so the one who asked for the connection answers it,
      // whatever the picker says now.
      const same = lastReplyPick(providers, open?.chat ?? null);
      if (same && (same.providerId !== pick?.providerId || !pick?.model.trim())) pick = same;
      void sendText(continueMessage(next.name), true);
    }
  });
  const canBranch = $derived(!!open && !readOnly && !streaming && !loading && !branching);
  const pointAt = $derived(new Map(points.map((p) => [p.index, p])));

  // Where this chat's thread splits, for the switcher. Reloaded when chats change.
  $effect(() => {
    void threadTick;
    void messages.length;
    const key = openKey;
    if (!key || streaming) {
      if (!key) points = [];
      return;
    }
    const snapshot = untrack(() => $state.snapshot(open)) as OpenChat | null;
    if (!snapshot) return;
    let stale = false;
    loadThread(snapshot)
      .then((t) => {
        if (stale) return;
        points = branchPoints(t.current, t.others);
        libraryPaths = t.libraryPaths;
      })
      .catch(() => {
        if (!stale) points = [];
      });
    return () => (stale = true);
  });

  $effect(() => {
    const bump = () => threadTick++;
    window.addEventListener(CHATS_CHANGED, bump);
    return () => window.removeEventListener(CHATS_CHANGED, bump);
  });

  function startEdit(i: number) {
    editingIndex = i;
    editText = messages[i] ? messageText(messages[i]!) : "";
  }

  /** Make the branch, start its reply, then open it. */
  async function branchFrom(i: number, kind: "edit" | "regenerate") {
    if (!open) return;
    error = null;
    branching = true;
    try {
      // A version 0 chat gets its ids first; the message is then found by position.
      const parent = await ensureIds($state.snapshot(open) as OpenChat);
      const messageId = parent.chat.body.messages[i]?.meta?.id;
      if (!messageId) throw new Error("That message isn't in this chat any more");
      const op = kind === "edit" ? { kind, messageId, text: editText } : { kind, messageId };
      const { branch } = await createBranchFile(parent, op, libraryPaths);
      editingIndex = null;
      chatsChanged();
      reply(branch);
      go(keyOf(branch.ref));
    } catch (e) {
      error = `Couldn't branch: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      branching = false;
    }
  }

  // ── Attachments (task 4.3) ─────────────────────────────────────────────────────────────
  // svelte-ignore state_referenced_locally
  const draftKey = chatId ?? NEW_CHAT;
  let pending = $state<AttachmentInfo[]>(getDraft(draftKey).attachments);
  let attaching = $state(false);
  const MAX_PASTE_BYTES = 20 * 1024 * 1024;

  function setPending(list: AttachmentInfo[]) {
    pending = list;
    setDraft(draftKey, { text: getDraft(draftKey).text, attachments: list });
  }

  function onDraftText(text: string) {
    setDraft(draftKey, { text, attachments: $state.snapshot(pending) as AttachmentInfo[] });
  }

  /**
   * The picked provider and model, written into a new chat's file at once. Without them the view
   * that opens on the new chat reads an empty provider and falls back to the default one, so the
   * pickers show another provider than the one that is replying.
   */
  function pickedFields(): { provider?: string; model?: string } {
    return pick ? { provider: pick.providerId, model: pick.model } : {};
  }

  /** The open chat, or a new file for it (attachments need a folder next to a chat). */
  async function ensureChat(): Promise<OpenChat | null> {
    if (open) return $state.snapshot(open) as OpenChat;
    const library = libraries.find((l) => l.id === saveTo) ?? libraries[0];
    if (!library) {
      setNotice("Add a chat folder in Settings › Libraries to save chats.", "libraries");
      return null;
    }
    const created = await createChatFile(library.id, {
      permissionMode: mode,
      ...pickedFields(),
      ...(pendingPrompt ? { systemPrompt: pendingPrompt } : {}),
      ...(await pendingProjectRef()),
    });
    pendingPrompt = null;
    pendingProject = null;
    if (mode === "auto") autoChats.add(keyOf(created.ref));
    chatsChanged();
    return created;
  }

  function addPending(o: OpenChat, added: AttachmentInfo[]) {
    const key = keyOf(o.ref);
    if (key === draftKey) {
      setPending([...pending, ...added]);
      return;
    }
    // A new chat just got its file: carry the draft over and open the chat.
    const draft = getDraft(draftKey);
    moveDraft(draftKey, key);
    setDraft(key, { text: draft.text, attachments: [...draft.attachments, ...added] });
    go(key);
  }

  async function withChatFolder(
    work: (o: OpenChat, folderId: string) => Promise<AttachmentInfo[]>,
  ): Promise<void> {
    error = null;
    attaching = true;
    try {
      const o = await ensureChat();
      if (!o) return;
      const folderId = attachmentsFolderId(o.chat);
      if (!folderId) throw new Error("This chat has no id, so it can't hold attachments");
      const added = await work(o, folderId);
      if (added.length > 0 || keyOf(o.ref) !== draftKey) addPending(o, added);
    } catch (e) {
      error = `Couldn't attach: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      attaching = false;
    }
  }

  function attach() {
    void withChatFolder((o, folderId) => chooseAttachments(o.ref.libraryId, o.ref.path, folderId));
  }

  function toBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  function pasteFiles(files: File[]) {
    const tooBig = files.find((f) => f.size > MAX_PASTE_BYTES);
    if (tooBig) {
      error = `Couldn't attach: “${tooBig.name || "the pasted file"}” is larger than 20 MB`;
      return;
    }
    void withChatFolder(async (o, folderId) => {
      const added: AttachmentInfo[] = [];
      for (const f of files) {
        const name = f.name || (f.type.startsWith("image/") ? "pasted-image.png" : "pasted-file");
        added.push(
          await addPastedAttachment(
            o.ref.libraryId,
            o.ref.path,
            folderId,
            name,
            toBase64(await f.arrayBuffer()),
          ),
        );
      }
      return added;
    });
  }

  async function removePending(a: AttachmentInfo) {
    if (!open) return;
    const folderId = attachmentsFolderId(open.chat);
    try {
      if (folderId) await removeAttachment(open.ref.libraryId, open.ref.path, folderId, a.link);
    } catch (e) {
      // Already gone from disk: still take it off the message.
      error = `Couldn't move “${a.name}” to the trash: ${String(e)}`;
    }
    setPending(pending.filter((p) => p.link !== a.link));
  }

  /** `clicked`: not from the message box, so its files and draft stay for later. */
  async function send(text: string, clicked = false): Promise<boolean> {
    error = null;
    try {
      if (open) {
        saving = true;
        try {
          const saved = await appendUserMessage(
            $state.snapshot(open) as OpenChat,
            text,
            clicked ? [] : ($state.snapshot(pending) as AttachmentInfo[]),
          );
          if (!clicked) {
            pending = [];
            clearDraft(draftKey);
          }
          const moved = saved.ref.path !== open.ref.path;
          open = saved;
          setNotice(saved.notice ?? null);
          if (moved) {
            chatsChanged();
            go(keyOf(saved.ref));
          } else if (saved.notice) {
            chatsChanged();
          }
        } finally {
          saving = false;
        }
        reply($state.snapshot(open) as OpenChat);
        return true;
      }
      const library = libraries.find((l) => l.id === saveTo) ?? libraries[0];
      if (!library) {
        setNotice("Add a chat folder in Settings › Libraries to save chats.", "libraries");
        return false;
      }
      // Before the draft is cleared: a project that changed on disk stops the send with it intact.
      const projectRef = await pendingProjectRef();
      if (!clicked) clearDraft(draftKey);
      const created = await createChatFile(library.id, {
        permissionMode: mode,
        ...pickedFields(),
        firstMessage: text,
        ...(newChat?.title ? { title: newChat.title } : {}),
        ...(newChat?.tags ? { tags: newChat.tags } : {}),
        ...(pendingPrompt ? { systemPrompt: pendingPrompt } : {}),
        ...projectRef,
      });
      pendingPrompt = null;
      pendingProject = null;
      if (mode === "auto") autoChats.add(keyOf(created.ref));
      chatsChanged();
      reply(created);
      go(keyOf(created.ref));
      return true;
    } catch (e) {
      error = `Couldn't save: ${String(e)}`;
      return false;
    }
  }

  async function rename(next: string) {
    if (!open || next.trim() === title || !next.trim()) return;
    try {
      const renamed = await renameChatFile($state.snapshot(open) as OpenChat, next);
      await chatKeyChanged(keyOf(open.ref), keyOf(renamed.ref));
      chatsChanged();
      go(keyOf(renamed.ref));
    } catch (e) {
      error = `Couldn't rename: ${String(e)}`;
    }
  }

  /** The chat's code folder is unknown on this computer, or gone: pick it again. */
  async function chooseFolderAgain() {
    if (!open) return;
    try {
      const picked = await chooseCodeFolder();
      if (!picked || !open) return;
      const next = $state.snapshot(open) as OpenChat;
      next.chat.frontmatter.fields.codeFolder = picked.id;
      open = await saveChatFile(next);
    } catch (e) {
      error = `Couldn't change the folder: ${String(e)}`;
    }
  }

  async function moveTo(libraryId: string) {
    if (!open || !libraryId) return;
    try {
      const moved = await moveChatFile($state.snapshot(open) as OpenChat, libraryId);
      await chatKeyChanged(keyOf(open.ref), keyOf(moved.ref));
      chatsChanged();
      go(keyOf(moved.ref));
    } catch (e) {
      error = `Couldn't move: ${String(e)}`;
    }
  }

  let menuOpen = $state(false);
  /** The menu's "Move to" submenu is open. */

  async function remove() {
    if (!open) return;
    const ok = confirm(
      `Delete “${title}”? It moves to the library's .trash folder, where you can recover it.`,
    );
    if (!ok) return;
    try {
      // Attachments stay if another chat in the same thread still uses them.
      const me = toItem({
        libraryId: open.ref.libraryId,
        libraryLabel: "",
        path: open.ref.path,
        frontmatter: "",
        modifiedMs: null,
      });
      const thread =
        open.chat.frontmatter.fields.branch?.root ?? open.chat.frontmatter.fields.id ?? me.key;
      const list = await listChats();
      const shared = list.chats.some((c) => {
        const item = toItem(c);
        return item.thread === thread && item.key !== me.key;
      });
      await deleteChatFile($state.snapshot(open) as OpenChat, shared);
      chatsChanged();
      location.hash = href({ name: "chat" });
    } catch (e) {
      error = `Couldn't delete: ${String(e)}`;
    }
  }
</script>

<section
  class="chat"
  class:headed={!!open}
  class:centered={!loading && messages.length === 0 && !channel}
  class:quick
  class:boxed
  aria-label="Chat"
>
  {#if open && !quick}
    <header class:with-orb={channel} data-tauri-drag-region="deep">
      {#if channel}
        <!-- The channel's assistant, centered like the quick chat's: it gallops while replying. -->
        <span class="orb-slot"><HorseOrb working={streaming} /></span>
      {/if}
      <!-- The title and its controls, kept clear of the orb in a channel. -->
      <div class="header-start">
        <input
          class="title"
          aria-label="Chat title"
          value={title}
          disabled={readOnly || streaming}
          onchange={(e) => rename(e.currentTarget.value)}
          onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        {#if open.chat.frontmatter.fields.codeFolder !== undefined}
          <CodeFolderChip
            id={open.chat.frontmatter.fields.codeFolder}
            disabled={readOnly || streaming}
            onchoose={chooseFolderAgain}
          />
        {/if}
        {#if !readOnly && !streaming}
          <div class="menu-wrap">
            <button
              type="button"
              class="icon"
              aria-label="Chat actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onclick={() => (menuOpen = !menuOpen)}
            >
              <Icon name="ellipsis" />
            </button>
            {#if menuOpen}
              <MenuList
                label="Chat actions"
                placement="below-start"
                ignore=".menu-wrap"
                onclose={() => (menuOpen = false)}
                items={[
                  {
                    label: "System prompt…",
                    tag: hasOwnPrompt ? "Custom" : undefined,
                    onselect: () => (promptOpen = true),
                  },
                  { label: "Behind the scenes…", onselect: () => void showScenes() },
                  ...(agentFolder && canSaveSkill
                    ? [
                        {
                          label: "Save as skill",
                          onselect: () => void send(saveSkillPrompt(agentFolder.label), true),
                        },
                      ]
                    : []),
                  ...(otherLibraries.length > 0
                    ? [
                        {
                          type: "submenu" as const,
                          label: "Move to",
                          menuLabel: "Move to library",
                          items: otherLibraries.map((lib) => ({
                            label: lib.label,
                            onselect: () => moveTo(lib.id),
                          })),
                        },
                      ]
                    : []),
                  ...(topic
                    ? [
                        {
                          label: "Folders…",
                          tag: chatFolders ? "Limited" : undefined,
                          onselect: () => (foldersOpen = true),
                        },
                      ]
                    : []),
                  { label: "Delete chat", danger: true, onselect: remove },
                ]}
              />
            {/if}
          </div>
        {/if}
      </div>
    </header>
  {/if}

  {#if readOnly}
    <p class="notice warning" role="status">
      This chat was saved by a newer version of the format. It's shown read-only so nothing in it is
      lost.
    </p>
  {/if}
  {#if error}
    <Notice tone="danger">{error}</Notice>
  {/if}
  {#if notice}
    <p class="notice warning" role="status">
      {notice}
      {#if noticeLink === "libraries"}
        <a href={href({ name: "settings", section: "libraries" })}>Open Libraries</a>
      {:else if noticeLink === "providers"}
        <a href={href({ name: "settings", section: "providers" })}>Open Models</a>
      {:else if noticeLink === "calendar"}
        <button type="button" class="link" onclick={() => void fixCalendarAccess()}
          >Open Calendar privacy settings</button
        >
      {/if}
    </p>
  {/if}

  {#if !loading && messages.length === 0 && !quick && !channel}
    <GlyphBackground />
  {/if}
  <div
    class="messages autohide-scroll"
    role="log"
    aria-live="polite"
    bind:this={list}
    onscroll={() => {
      // These windows never scroll sideways; undo a shift left over from an earlier layout.
      if (quick && list && list.scrollLeft !== 0) list.scrollLeft = 0;
    }}
  >
    {#if loading}
      <p class="empty-hint">Loading…</p>
    {:else if messages.length === 0}
      {#if quick}
        <p class="empty-hint">Type or hold your talk key to start.</p>
      {:else}
        {#if channelIntro || card}
          <!-- At the bottom, by the message box, like a first message in the channel. -->
          <div class="channel-intro">
            {#if channelIntro}
              {#if introTime}<p class="intro-time text-meta">{introTime}</p>{/if}
              <p class="intro-bubble">
                {#if everything}
                  Hi, welcome! This is Everything, our main thread. Use me as your everyday
                  assistant: ask questions, hand me tasks, and tell me what to remember. Want me to
                  suggest tasks I can do for you?
                {:else}
                  Hello, here in channels we can focus on specific topics or work streams. Want me
                  to suggest tasks I can do here?
                {/if}
              </p>
              <div class="suggested" role="group" aria-label="Answers">
                <button
                  type="button"
                  onclick={() =>
                    void sendText(
                      everything
                        ? "Suggest a few tasks you can do for me."
                        : "Suggest a few tasks you can do for me in this channel.",
                      true,
                    )}>Yes</button
                >
                <button type="button" onclick={() => hideIntro(true)}>No</button>
                <button type="button" onclick={() => hideIntro(false)}>Not now</button>
              </div>
            {/if}
            {#if card}
              <section class="suggestion" aria-label="Suggestion">
                <Icon name="lightbulb" class="bulb" />
                <h2 class="text-label">{card.title}</h2>
                <p>{card.detail}</p>
                <div class="card-actions">
                  <button type="button" class="hide" onclick={hideCard}>Hide</button>
                  <button type="button" class="start" onclick={startCard}>Start</button>
                </div>
              </section>
            {/if}
          </div>
        {:else if channel}
          <!-- Nothing here yet, and the greeting was turned down. -->
        {:else if chatId}
          <div class="empty">
            <div class="cube-wrap"><SpinningSolid /></div>
            <h1 class="text-large-title">{title}</h1>
            <p>Messages appear here.</p>
          </div>
        {:else}
          <!-- A new chat greets you, a Platonic solid (a new one each time) beside the words like a mark. -->
          <div class="empty greeting">
            <SpinningSolid size={44} />
            <h1>{greeting()}</h1>
          </div>
        {/if}
      {/if}
    {:else}
      {#each messages as message, i (message.meta?.id ?? i)}
        {@const label = statusLabel(message, i === messages.length - 1)}
        {@const point = pointAt.get(i)}
        {#if point}
          <nav class="branch-switch" aria-label="Versions of this message">
            {#if point.current > 0}
              <a
                href={href({ name: "chat", chatId: point.options[point.current - 1]! })}
                aria-label="Previous version">‹</a
              >
            {:else}
              <span class="end" aria-hidden="true">‹</span>
            {/if}
            <span>{point.current + 1} / {point.options.length}</span>
            {#if point.current < point.options.length - 1}
              <a
                href={href({ name: "chat", chatId: point.options[point.current + 1]! })}
                aria-label="Next version">›</a
              >
            {:else}
              <span class="end" aria-hidden="true">›</span>
            {/if}
          </nav>
        {/if}
        <!-- The message and, under it, its tools (shown while you point at it). -->
        <div class="turn {message.role}">
          <article
            class="message {message.role}"
            aria-busy={label === null && message.meta?.status === "streaming"}
          >
            {#if message.role === "assistant" && message.parts?.some((p) => p.type === "tool")}
              <!-- Each run of tool calls folds into one line between the text. -->
              {#each groupReply(message.parts ?? []) as item (item.key)}
                {#if item.kind === "text"}
                  {@const parsed = parseNoteEdits(item.text)}
                  <Markdown
                    text={parsed.text}
                    rendering={settings?.rendering}
                    streaming={streaming && i === messages.length - 1}
                    {issues}
                  />
                  {#if onNoteEdit}
                    {#each parsed.edits as edit, e (e)}<NoteEditCard
                        {edit}
                        onapply={onNoteEdit}
                      />{/each}
                  {/if}
                {:else}
                  <ToolGroup calls={item.calls} />
                  {#each item.calls as call, c (c)}
                    {@const offer = offerOf(call)}
                    {#if offer}
                      <ConnectCard {offer} {quick} onConnected={(name) => connectedFrom(i, name)} />
                    {/if}
                    {@const made = createdIssue(call)}
                    {#if made}<IssueCard issue={made} />{/if}
                  {/each}
                {/if}
              {/each}
              {#if streaming && i === messages.length - 1 && thinkingAfterTools(message.parts ?? [])}
                <!-- The tools are done and the model hasn't written more yet: it's thinking. -->
                {#if quick}
                  <TypingDots />
                {:else}
                  <Thinking label={waitingNote ?? "Thinking"} />
                {/if}
              {/if}
            {:else if message.role === "assistant" && streaming && i === messages.length - 1 && !messageText(message).trim()}
              <!-- The model hasn't said anything yet; the small windows show typing dots. -->
              {#if quick}
                <TypingDots />
              {:else}
                <Thinking label={waitingNote ?? "Thinking"} />
              {/if}
            {:else if message.role === "assistant"}
              {@const parsed = parseNoteEdits(messageText(message))}
              <Markdown
                text={parsed.text}
                rendering={settings?.rendering}
                streaming={streaming && i === messages.length - 1}
                {issues}
              />
              {#if onNoteEdit}
                {#each parsed.edits as edit, e (e)}<NoteEditCard
                    {edit}
                    onapply={onNoteEdit}
                  />{/each}
              {/if}
            {:else if editingIndex === i}
              <form
                class="edit"
                onsubmit={(e) => {
                  e.preventDefault();
                  void branchFrom(i, "edit");
                }}
              >
                <textarea aria-label="Edit message" bind:value={editText} rows="3"></textarea>
                <p class="hint text-meta">
                  Sending the edit starts a new branch; this version stays as it is.
                </p>
                <div class="edit-actions">
                  <button type="submit" class="primary" disabled={branching || !editText.trim()}
                    >Send edit</button
                  >
                  <button type="button" onclick={() => (editingIndex = null)}>Cancel</button>
                </div>
              </form>
            {:else}
              <p class="plain">{messageText(message)}</p>
              {@const files = messageAttachments(message)}
              {#if files.length > 0}
                <ul class="attachments" aria-label="Attached files">
                  {#each files as f (f.href)}
                    <li>
                      <span>{f.meta.name ?? f.label}</span>
                      {#if typeof f.meta.size === "number"}
                        <span class="size">{formatSize(f.meta.size)}</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            {/if}
            {#if message.role === "assistant"}
              {@const who = replyLabel(message.meta, message.modelLabel, providers)}
              {@const hidden = hiddenFor(message.meta?.id)}
              {#if who}
                <p class="model text-meta">{who}</p>
              {/if}
              {#if hidden}
                <p
                  class="redacted"
                  title="Replaced with placeholders like [REDACTED:api_key#1] in what the model received. Your chat file keeps the original."
                >
                  Hidden from the model: {describeCounts(hidden)}
                </p>
              {/if}
            {/if}
            {#if label}
              <p class="status" class:failed={message.meta?.status === "error"}>{label}</p>
              {#if needsSignIn(message, i === messages.length - 1)}
                <div class="sign-in">
                  <button type="button" disabled={signingIn} onclick={signInAndRetry}>
                    {signingIn ? "Signing in…" : "Sign in and try again"}
                  </button>
                  {#if signInNote}<span class="note">{signInNote}</span>{/if}
                </div>
              {/if}
            {/if}
          </article>
          {#if canBranch && !action && editingIndex !== i && message.meta?.status !== "streaming"}
            <div class="actions">
              {#if message.role === "user"}
                <button type="button" aria-label="Edit" title="Edit" onclick={() => startEdit(i)}>
                  <Icon name="pencil" />
                </button>
              {:else}
                <button
                  type="button"
                  aria-label="Regenerate"
                  title="Regenerate"
                  onclick={() => branchFrom(i, "regenerate")}
                >
                  <Icon name="rotate-cw" />
                </button>
              {/if}
            </div>
          {/if}
        </div>
        {#if i === messages.length - 1 && !streaming && !readOnly}
          {@const replies = suggestedReplies(message)}
          {#if replies.length > 0}
            <div class="suggested" role="group" aria-label="Suggested replies">
              {#each replies as reply (reply)}
                <button type="button" onclick={() => void sendText(reply, true)}>{reply}</button>
              {/each}
            </div>
          {/if}
        {/if}
      {/each}
    {/if}
  </div>
  <div class="input" class:asking={approvals.length > 0 || held.length > 0}>
    {#if awayFromBottom && !quick}
      <!-- Floats just above the message box while you've scrolled up. -->
      <!-- While a reply is being written below, dots pulse where the arrow was. -->
      <button
        type="button"
        class="latest"
        aria-label={streaming ? "Latest (reply in progress)" : "Latest"}
        onclick={toLatest}
      >
        {#if streaming}
          <span class="latest-dots" aria-hidden="true"><span></span><span></span><span></span></span
          >
        {:else}
          <Icon name="arrow-down" />
        {/if}
        Latest
      </button>
    {/if}
    {#if mode === "bypass"}
      <p class="bypass-banner" role="status">
        <strong>Bypass is on.</strong> The assistant changes notes, runs commands and uses MCP tools
        without asking. The hard limits still apply.
        <button type="button" onclick={() => chooseMode("manual")}>Turn off</button>
      </p>
    {/if}
    {#if mode === "plan" && !streaming && messages.at(-1)?.role === "assistant" && messages.at(-1)?.meta?.status === "complete"}
      <div class="plan-bar">
        <span>Plan mode: the assistant has only read so far.</span>
        <button type="button" class="primary" onclick={approvePlan}>Approve plan</button>
      </div>
    {/if}
    {#each held as item (item.id)}
      <HeldResult {item} onAnswer={(allow) => answerHeld(item.id, allow)} />
    {/each}
    {#each approvals as request (request.invocationId)}
      <ApprovalPrompt
        {request}
        onAnswer={(allow, reason, remember) =>
          void answerApproval(request.invocationId, allow, reason, remember).catch((e) =>
            toast(`Couldn't answer: ${e instanceof Error ? e.message : String(e)}`, {
              tone: "danger",
            }),
          )}
      />
    {/each}
    <!-- The quick window keeps these above its floating pill; the main window puts them under
         the message box as quiet text, like the Claude app. -->
    {#if quick && !boxed}{@render modelBar()}{/if}
    {#if openKey}<ProcessStrip chatKey={openKey} />{/if}
    {#if queued && queued.key === openKey}
      <QueuedStrip text={queued.text} redirecting={queued.redirect} onUndo={undoQueued} />
    {/if}
    <Composer
      bind:this={composer}
      onSend={(text) => (streaming ? queueMessage(text, true) : send(text))}
      onSendLater={(text) => queueMessage(text, false)}
      disabled={readOnly || loading}
      busy={streaming}
      onStop={stop}
      initialText={getDraft(draftKey).text}
      onTextChange={onDraftText}
      attachments={pending}
      onAttach={readOnly ? undefined : attach}
      onPasteFiles={readOnly ? undefined : pasteFiles}
      onRemoveAttachment={removePending}
      {attaching}
      commands={slashCommands}
      plain={boxed}
      tools={boxed ? modelBar : undefined}
      redaction={{ categories: settings?.redaction ?? {} }}
      voiceLevels={voiceLevels ?? mic?.levels ?? null}
      onVoiceStop={onVoiceStop ?? (mic ? () => void voiceStop() : undefined)}
      voiceText={voiceText ?? (mic ? mic.text : null)}
      onVoiceStart={micAvailable ? startMic : undefined}
      onVoiceCancel={mic ? () => void voiceCancel() : undefined}
      onFocusChange={quick || action ? undefined : (f) => void voiceMainInputFocus(f)}
      placeholder={quick
        ? "Message"
        : everything
          ? "Message Everything"
          : channel
            ? `Message #${title}`
            : messages.length === 0
              ? "How can I help today?"
              : streaming
                ? `Redirect it, or ${modKey()}+Enter to send when it's done`
                : "Reply…"}
    />
    {#if !quick}{@render modelBar()}{/if}
    {#if !quick && !action && !chatId && !loading && messages.length === 0}
      <RecentChats />
    {/if}
  </div>
  {#if promptOpen}
    <SystemPrompt
      value={chatPrompt}
      fallback={settings?.defaultSystemPrompt ?? null}
      disabled={readOnly || streaming || loading}
      onSave={saveSystemPrompt}
      onClose={() => (promptOpen = false)}
    />
  {/if}
  {#if foldersOpen}
    <ChatFolders
      value={chatFolders}
      libraries={settings?.libraries ?? []}
      disabled={readOnly || streaming || loading}
      onSave={saveFolders}
      onClose={() => (foldersOpen = false)}
    />
  {/if}
</section>

{#snippet modelBar()}
  {@const showPick = providers.length > 0 && pick && !(action && (messages.length > 0 || chatId))}
  <!-- A new chat has no ⋯ menu yet, so its system prompt is set from here. -->
  {@const showPrompt = !quick && !action && !open && !readOnly}
  {@const missingProject =
    !!open?.chat.frontmatter.fields.projectId && !currentProject && projectsLoaded}
  {@const showProject = !quick && (projectList.length > 0 || !!currentProject || missingProject)}
  {#if showPrompt || showPick || showProject}
    <div class="model-bar">
      {#if showPrompt}
        <button
          type="button"
          class="prompt"
          class:set={hasOwnPrompt}
          disabled={streaming || loading}
          aria-label="System prompt: {hasOwnPrompt
            ? "this chat's own"
            : settings?.defaultSystemPrompt
              ? 'default'
              : 'none'}"
          onclick={() => (promptOpen = true)}
          >System prompt{#if hasOwnPrompt}<span class="tag">Custom</span>{/if}</button
        >
        <span class="bar-gap"></span>
      {/if}
      {#if showProject}
        <span class="pick">
          <select
            aria-label="Project"
            class="project"
            value={currentProject
              ? `${currentProject.libraryId}/${currentProject.folder}`
              : missingProject
                ? "missing"
                : ""}
            disabled={readOnly || streaming || loading}
            onchange={(e) => {
              const key = e.currentTarget.value;
              if (key === "missing") return;
              void chooseProject(
                projectList.find((p) => `${p.libraryId}/${p.folder}` === key) ?? null,
              );
            }}
          >
            <option value="">No project</option>
            {#if missingProject}<option value="missing" disabled>A project that wasn't found</option
              >{/if}
            {#each projectList as p (`${p.libraryId}/${p.folder}`)}
              <option value={`${p.libraryId}/${p.folder}`}>{p.name}</option>
            {/each}
          </select>
        </span>
        {#if currentProject}
          <a
            class="project-link"
            href={href({
              name: "projects",
              project: `${currentProject.libraryId}/${currentProject.folder}`,
            })}>Open project</a
          >
        {/if}
      {/if}
      {#if showPick && pick}
        <span class="pick">
          <select
            aria-label="Provider"
            class="provider"
            value={pick.providerId}
            disabled={streaming}
            onchange={(e) => chooseProvider(e.currentTarget.value)}
          >
            {#each providers as p (p.id)}
              <option value={p.id}>{p.label}</option>
            {/each}
          </select>
        </span>
        {#if pickedProvider?.preset === "claude-code"}
          <span class="pick">
            <select
              aria-label="Model"
              class="model"
              value={pick.model}
              disabled={streaming}
              onchange={(e) => pick && (pick = { ...pick, model: e.currentTarget.value })}
            >
              {#each claudeCodeChoices as m (m.id)}
                <option value={m.id}>{m.name}</option>
              {/each}
            </select>
          </span>
        {:else if isPathModel(pick.model)}
          <!-- A llama.cpp server names its model by file path: show the file's name instead. -->
          <span class="pick">
            <select
              aria-label="Model"
              class="model"
              value={pick.model}
              disabled={streaming}
              onchange={(e) => pick && (pick = { ...pick, model: e.currentTarget.value })}
            >
              {#each pathModelChoices as id (id)}
                <option value={id}>{modelDisplayName(id)}</option>
              {/each}
            </select>
          </span>
        {:else}
          <input
            aria-label="Model"
            class="model"
            list="chat-models"
            value={pick.model}
            disabled={streaming}
            placeholder="Model id"
            autocomplete="off"
            spellcheck="false"
            oninput={(e) => pick && (pick = { ...pick, model: e.currentTarget.value })}
          />
          <datalist id="chat-models">
            {#each modelOptions as m (m)}
              <option value={m}></option>
            {/each}
          </datalist>
        {/if}
        <span class="pick">
          <select
            aria-label="Permission mode"
            class="mode"
            class:bypass={mode === "bypass"}
            value={mode}
            disabled={streaming}
            title={(() => {
              const m = MODES.find((x) => x.id === mode);
              return m ? `${m.hint} (Alt+${m.key})` : undefined;
            })()}
            onchange={(e) => {
              const next = e.currentTarget.value as PermissionMode;
              e.currentTarget.value = mode;
              void chooseMode(next);
            }}
          >
            {#each MODES as m (m.id)}
              <option value={m.id}>{m.label}</option>
            {/each}
          </select>
        </span>
      {/if}
    </div>
  {/if}
{/snippet}

<style>
  .chat {
    position: relative;
    /* Its own stacking layer, so the glyph background can sit behind everything in it. */
    isolation: isolate;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    padding-top: var(--size-titlebar);
    font-size: var(--font-size-chat);
    line-height: var(--line-height-chat);
  }
  /* The header shares the title bar's row with the system prompt gear (top right). */
  .chat.headed {
    padding-top: var(--space-0);
  }
  /* A new chat: greeting and composer sit together in the middle, like the Claude app. */
  .chat.centered {
    justify-content: center;
  }
  .chat.centered .messages {
    flex: none;
    overflow: visible;
    padding-bottom: var(--space-4);
    /* Just the greeting: nothing to fade. */
    mask-image: none;
  }
  .chat.centered .empty {
    margin: var(--space-0) auto;
  }
  .chat.centered .input {
    padding-bottom: var(--space-0);
  }
  /* The small windows keep the size you drag them to, so the message list fills whatever the
     header and composer leave. */
  .chat.quick {
    flex: 1;
    height: auto;
    min-height: var(--space-0);
    padding-top: var(--space-0);
    justify-content: flex-start;
  }
  .chat.quick .messages {
    flex: 1;
    min-height: var(--space-0);
    /* The header floats over the top of the list and the composer over the bottom, so the
       first and last messages rest clear of them. */
    padding: calc(var(--quick-header-room, var(--size-quick-bar)) + var(--space-3)) var(--space-4)
      calc(var(--size-quick-composer) + var(--space-2));
    overflow-y: auto;
    /* A wide card inside a message must not make the list scroll sideways, which pushes the
       messages against the window's edge. */
    overflow-x: hidden;
    /* The main window's room for the scroll bar on both sides would only narrow these windows. */
    scrollbar-gutter: auto;
    mask-image: var(--size-fade-edges);
  }
  /* Each message is its own frosted card floating on the window's blur. */
  .chat.quick .message {
    width: fit-content;
    max-width: var(--size-bubble-max);
    margin: var(--space-0) auto var(--space-2) var(--space-0);
    border-radius: var(--radius-card);
  }
  /* The reply card is tinted, so the page's neutral line colour fades into it. Inside the card, the
     rules, boxes and tables (tool lists, code, Markdown) use the next step up, which keeps the
     look the main window has. */
  .chat.quick .message.assistant {
    --color-border: var(--color-border-strong);
  }
  /* Like a phone chat: yours on the right, hugging its text; the assistant's on the left. */
  .chat.quick .message.user {
    margin-left: auto;
    margin-right: var(--space-0);
  }
  /* The cards keep their own spacing, and a card's tools sit beside it rather than in a row of
     their own under it: left of your cards, right of the assistant's. */
  .chat.quick .turn {
    display: flex;
    align-items: flex-end;
    gap: var(--space-1);
    margin-bottom: var(--space-2);
  }
  .chat.quick .turn.user {
    flex-direction: row-reverse;
  }
  .chat.quick .turn .message {
    min-width: var(--space-0);
    margin: var(--space-0);
  }
  .chat.quick .actions {
    flex: none;
    margin: var(--space-0) var(--space-0) var(--space-2);
  }
  /* Long approval prompts scroll instead of pushing the window past the screen. */
  .chat.quick .input {
    position: relative;
    z-index: var(--z-raised);
    /* Floats over the bottom of the message list. */
    margin-top: calc(var(--size-quick-composer) * -1);
    max-height: var(--size-quick-input-max);
    overflow-y: auto;
  }
  /* A permission prompt may use nearly the whole window, so it shows in full with its buttons
     (the messages above give way); it scrolls only when the window is too short for it. */
  .chat.quick .input.asking {
    max-height: var(--size-quick-input-asking-max);
  }
  .chat.quick .empty-hint {
    margin: var(--space-1) auto;
  }
  /* The message box of the side chat and the floating window's chat sits under the list, not
     over it, since it has no fill of its own. Its settings are behind a gear inside it. */
  .chat.boxed .messages {
    padding-bottom: var(--space-3);
    mask-image: var(--size-fade-boxed);
  }
  .chat.boxed .input {
    max-width: none;
    margin-top: var(--space-0);
    padding: var(--space-0) var(--space-2) var(--space-2);
    /* The gear's settings open above the box, outside it. */
    overflow: visible;
  }
  .chat.boxed .model-bar {
    justify-content: flex-start;
    margin: var(--space-0);
  }
  header {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    min-height: max(var(--size-titlebar), 2.5rem);
    padding: var(--space-0) var(--space-4);
    /* Further in while the sidebar is collapsed (App.svelte), past the traffic lights. */
    padding-left: var(--chat-header-start, var(--space-4));
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .header-start {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: var(--space-2);
    min-width: var(--space-0);
  }
  /* In a channel the orb sits at the header's center, so the title and its controls stop short
     of it: half the width, less half the orb and a gap, and less half of any extra left padding
     (which moves the center right of where this side's half would put it, less than it). */
  header.with-orb .header-start {
    max-width: calc(
      50% - var(--size-orb) / 2 - var(--space-2) -
        (var(--chat-header-start, var(--space-4)) - var(--space-4)) / 2
    );
  }
  header.with-orb .title {
    flex: 0 1 auto;
    min-width: var(--space-0);
  }
  .orb-slot {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }
  /* As wide as the title, so the ⋯ menu sits right after it. */
  .title {
    field-sizing: content;
    min-width: var(--size-model-min);
    max-width: 100%;
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-weight: var(--font-weight-semibold);
    color: var(--color-text);
    background: transparent;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
  }
  .title:hover,
  .title:focus {
    border-color: var(--color-border);
  }
  select,
  button {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .menu-wrap {
    position: relative;
  }
  /* The ⋯ button: no border, a soft fill on hover. */
  button.icon {
    display: flex;
    align-items: center;
    padding: var(--space-1);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
  }
  button.icon:hover,
  button.icon[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .notice {
    margin: var(--space-2) var(--space-4) var(--space-0);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .notice a,
  .notice .link {
    color: inherit;
  }
  .notice .link {
    padding: var(--space-0);
    font: inherit;
    text-decoration: underline;
    background: none;
    border: none;
    cursor: pointer;
  }
  .messages {
    position: relative;
    flex: 1;
    overflow-y: auto;
    /* Room for the scroll bar on both sides, so the messages stay centered over the message box
       whether or not the list scrolls. That room counts toward the side padding, so in a narrow
       window the messages are as wide as the box too. */
    scrollbar-gutter: stable both-edges;
    padding: var(--space-6) calc(var(--space-4) - var(--size-scrollbar)) var(--size-fade-bottom);
    /* Text fades out as it reaches the message box, as if sliding under it. The padding above
       keeps the last message clear of the fade once you're at the bottom. The scroll bar's strip
       at the right edge gets a solid layer, so the scroll bar never fades. */
    mask-image: var(--size-fade-bottom-mask), var(--size-mask-solid);
    mask-size:
      calc(100% - var(--size-scrollbar)) 100%,
      var(--size-scrollbar) 100%;
    mask-position:
      left top,
      right top;
    mask-repeat: no-repeat;
  }
  /* A channel's greeting sits at the bottom of the list, by the message box. */
  .channel-intro {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    max-width: var(--size-message-max);
    min-height: 100%;
    margin: var(--space-0) auto;
  }
  .intro-time {
    margin: var(--space-0) var(--space-0) var(--space-3);
    color: var(--color-text-muted);
    text-align: center;
  }
  .intro-bubble {
    max-width: var(--size-bubble-max);
    margin: var(--space-0) var(--space-0) var(--space-3);
    padding: var(--space-2) var(--space-4);
    background: var(--color-surface);
    border-radius: var(--radius-lg);
  }
  /* The experimental suggestion card, under the greeting. */
  .suggestion {
    max-width: var(--size-message-max);
    padding: var(--space-4);
    margin: var(--space-3) var(--space-0) var(--space-0);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
  }
  .suggestion :global(.bulb) {
    color: var(--color-text-muted);
  }
  .suggestion h2 {
    margin: var(--space-3) var(--space-0) var(--space-1);
  }
  .suggestion p {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .card-actions {
    display: flex;
    justify-content: space-between;
    margin-top: var(--space-4);
  }
  .card-actions button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .card-actions .hide {
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border: none;
  }
  .card-actions .start {
    color: var(--color-bg);
    background: var(--color-text);
    border: none;
  }
  .channel-intro .suggested {
    width: 100%;
    margin: var(--space-0);
  }
  .empty,
  .empty-hint {
    max-width: var(--size-content-max);
    margin: var(--space-12) auto;
    text-align: center;
    color: var(--color-text-muted);
  }
  .cube-wrap {
    display: flex;
    justify-content: center;
    margin-bottom: var(--space-6);
  }
  .empty h1 {
    color: var(--color-text);
  }
  .empty.greeting {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
  }
  .empty.greeting h1 {
    margin: var(--space-0);
    font-family: var(--font-serif);
    font-size: var(--font-size-display);
    font-weight: var(--font-weight-regular);
    line-height: var(--line-height-tight);
  }
  .turn {
    margin-bottom: var(--space-4);
  }
  /* Your message hugs its text and sits at the right edge of the column, in line with the message
     box, like Claude and Linear. A long one wraps at most of the column's width, so the line
     length stays readable and it never looks like a banner. Editing takes the whole width. */
  .chat:not(.quick) .turn.user {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    max-width: var(--size-message-max);
    margin-inline: auto;
  }
  .chat:not(.quick) .turn.user .message {
    width: fit-content;
    max-width: var(--size-bubble-max);
    margin: var(--space-0);
    overflow-wrap: anywhere;
  }
  .chat:not(.quick) .turn.user .message:has(.edit) {
    width: 100%;
    max-width: 100%;
  }
  /* Auto margins would centre the tools now that the turn is a column. */
  .chat:not(.quick) .turn.user .actions {
    margin-inline: var(--space-0);
  }
  .message {
    max-width: var(--size-message-max);
    margin: var(--space-0) auto;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-lg);
  }
  .message.user {
    background: var(--color-message-user);
  }
  .message.assistant {
    background: var(--color-message-assistant);
  }
  /* The main window's replies have no background, so their text starts at the box's edge rather
     than inset like your bubble's. The small windows' replies are cards and keep their padding. */
  .chat:not(.quick) .message.assistant {
    padding-inline: var(--space-0);
  }
  .message .plain {
    margin: var(--space-0);
    white-space: pre-wrap;
  }
  .attachments {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-0) var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .attachments li {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .attachments .size {
    color: var(--color-text-muted);
  }
  .branch-switch {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    max-width: var(--size-content-max);
    margin: var(--space-0) auto var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .branch-switch a {
    padding: var(--space-0) var(--space-2);
    color: var(--color-text);
    text-decoration: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .branch-switch .end {
    padding: var(--space-0) var(--space-2);
    color: var(--color-text-faint);
  }
  /* The same column as the replies, so they start where a reply's text does. */
  .suggested {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    max-width: var(--size-message-max);
    margin: var(--space-0) auto var(--space-3);
  }
  .suggested button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-accent);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-accent-subtle);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .suggested button:hover {
    background: var(--color-accent-subtle);
  }
  /* A message's tools sit under it, at your bubble's right edge or a reply's left, and show
     while you point at the message or move to them with the keyboard. */
  .actions {
    display: flex;
    gap: var(--space-1);
    max-width: var(--size-message-max);
    margin: var(--space-1) auto var(--space-0);
    opacity: 0;
    transition: opacity var(--duration-fast) ease;
  }
  .turn.user .actions {
    justify-content: flex-end;
  }
  .turn:hover .actions,
  .actions:focus-within {
    opacity: 1;
  }
  .actions button {
    display: grid;
    place-items: center;
    width: var(--size-toggle);
    height: var(--size-toggle);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .actions button:hover {
    color: var(--color-text);
    background: var(--color-surface);
  }
  .actions :global(svg) {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  .edit-actions button {
    padding: var(--space-0) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .edit-actions button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .edit textarea {
    resize: vertical;
    padding: var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .edit .hint {
    margin: var(--space-0);
    color: var(--color-text-muted);
  }
  .edit-actions {
    display: flex;
    gap: var(--space-2);
  }
  .message .redacted {
    margin: var(--space-1) var(--space-0) var(--space-0);
    font-size: var(--font-size-xs);
    color: var(--color-success);
  }
  .message .model {
    margin: var(--space-2) var(--space-0) var(--space-0);
    color: var(--color-text-faint);
  }
  .bypass-banner {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-0) var(--space-0) var(--space-2);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
  .bypass-banner button,
  .plan-bar button {
    margin-left: auto;
    padding: var(--space-0) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: inherit;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .plan-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-0) var(--space-0) var(--space-2);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-md);
  }
  .plan-bar button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  /* Provider, model and mode under the message box: plain text that shows it can be changed
     on hover, with a small chevron on the menus. */
  .model-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-1);
    margin-top: var(--space-2);
  }
  /* The system prompt button sits on the left; the provider, model and mode on the right. */
  .bar-gap {
    flex: 1;
  }
  .model-bar button.prompt {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
  }
  .model-bar button.prompt:hover:not(:disabled) {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .model-bar button.prompt.set {
    color: var(--color-text);
  }
  .tag {
    padding: var(--space-0) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-accent);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-sm);
  }
  .chat.quick .model-bar {
    justify-content: flex-start;
    margin: var(--space-0) var(--space-0) var(--space-2);
  }
  .pick {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .pick::after {
    content: "";
    position: absolute;
    right: var(--space-2);
    width: var(--size-chevron);
    height: var(--size-chevron);
    background: currentColor;
    color: var(--color-text-faint);
    /* A downward chevron, as a mask so it takes the text colour. */
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M2 3.5 5 6.5 8 3.5' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")
      center / contain no-repeat;
    pointer-events: none;
  }
  .model-bar select,
  .model-bar input {
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    outline: none;
  }
  .model-bar select {
    appearance: none;
    /* As wide as the choice showing, not the longest option. */
    field-sizing: content;
    padding-right: calc(var(--space-2) + var(--size-chevron) + var(--space-1));
    cursor: pointer;
  }
  .model-bar select.project,
  .model-bar select.provider,
  .model-bar select.model {
    color: var(--color-text-muted);
  }
  .model-bar input {
    field-sizing: content;
    min-width: var(--size-model-min);
    max-width: var(--size-field-max);
  }
  .model-bar input::placeholder {
    color: var(--color-text-faint);
  }
  .model-bar select:hover:not(:disabled),
  .model-bar input:hover:not(:disabled),
  .model-bar select:focus-visible,
  .model-bar input:focus {
    background: var(--color-bg-subtle);
  }
  .model-bar select:disabled,
  .model-bar input:disabled {
    cursor: default;
    opacity: var(--opacity-soft);
  }
  .model-bar a.project-link {
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-accent);
    text-decoration: none;
  }
  .model-bar select.mode.bypass {
    color: var(--color-danger);
    font-weight: var(--font-weight-medium);
  }
  .message .status {
    margin: var(--space-2) var(--space-0) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .message .status.failed {
    color: var(--color-danger);
  }
  .message .sign-in {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-top: var(--space-2);
    font-size: var(--font-size-sm);
  }
  .message .sign-in button {
    padding: var(--space-1) var(--space-3);
    border: var(--size-border) solid var(--color-accent);
    border-radius: var(--radius-md);
    background: var(--color-accent);
    color: var(--color-on-accent);
    font: inherit;
    cursor: pointer;
  }
  .message .sign-in button:hover:not(:disabled) {
    background: var(--color-accent-hover);
  }
  .message .sign-in button:disabled {
    opacity: var(--opacity-soft);
    cursor: default;
  }
  .message .sign-in .note {
    color: var(--color-text-muted);
  }
  .input {
    width: 100%;
    max-width: var(--size-content-max);
    margin: var(--space-0) auto;
    padding: var(--space-0) var(--space-4) var(--space-4);
  }
  /* The main window's message box anchors the Latest button. */
  .chat:not(.quick) .input {
    position: relative;
  }
  .latest {
    position: absolute;
    bottom: calc(100% + var(--space-2));
    inset-inline: var(--space-0);
    z-index: var(--z-raised);
    width: fit-content;
    margin-inline: auto;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-md);
    cursor: pointer;
  }
  .latest:hover {
    background: var(--color-surface);
  }
  .latest-dots {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    height: var(--size-icon);
  }
  .latest-dots span {
    width: var(--size-latest-dot);
    height: var(--size-latest-dot);
    background: var(--color-accent);
    border-radius: var(--radius-full);
    animation: latest-pulse var(--duration-pulse) ease-in-out infinite;
  }
  .latest-dots span:nth-child(2) {
    animation-delay: calc(var(--duration-pulse) / 6);
  }
  .latest-dots span:nth-child(3) {
    animation-delay: calc(var(--duration-pulse) / 3);
  }
  @keyframes latest-pulse {
    0%,
    80%,
    100% {
      opacity: 0.3;
      transform: translateY(var(--space-0));
    }
    40% {
      opacity: 1;
      transform: translateY(calc(var(--size-latest-dot) / -2));
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .latest-dots span {
      animation: none;
    }
  }
  .latest :global(svg) {
    width: var(--size-icon);
    height: var(--size-icon);
  }
</style>
