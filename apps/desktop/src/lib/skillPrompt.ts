// "Save as skill": the message the chat menu sends so the assistant turns what the chat did into
// a skill. The assistant writes it with save_skill, and you see the whole skill in the approval
// before anything is saved.

/** The message sent for "Save as skill", naming the library the skill goes in. */
export function saveSkillPrompt(library: string): string {
  return (
    `Turn what we just did into a skill I can reuse. Call save_skill with library "${library}", ` +
    `a short name, one line on when to use it, and numbered steps that someone could follow ` +
    `without this chat. Leave out anything that only belongs to this conversation, and any ` +
    `secrets. If the chat doesn't hold a task worth repeating, say so instead.`
  );
}
