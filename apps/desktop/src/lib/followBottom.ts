/**
 * Keeps a scrolling list showing its newest content, like a chat: it follows new and growing
 * content while the list is at the bottom, backs off once the reader scrolls up, and returns to
 * the bottom when `shouldJump` says something new was added that they will want to see (their
 * own message). `onFollowing` hears whether it is following, for a button that jumps back down.
 * Returns a function that stops following.
 */
export function followBottom(
  el: HTMLElement,
  shouldJump: () => boolean = () => false,
  onFollowing?: (following: boolean) => void,
): () => void {
  let following = true;
  const set = (now: boolean) => {
    if (now === following) return;
    following = now;
    onFollowing?.(now);
  };
  const toBottom = () => {
    el.scrollTop = el.scrollHeight;
  };
  const onScroll = () => set(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
  // New messages and streaming text both change the list's contents.
  const observer = new MutationObserver(() => {
    if (shouldJump()) set(true);
    if (following) toBottom();
  });
  observer.observe(el, { childList: true, subtree: true, characterData: true });
  el.addEventListener("scroll", onScroll, { passive: true });
  toBottom();
  onFollowing?.(true);
  return () => {
    observer.disconnect();
    el.removeEventListener("scroll", onScroll);
  };
}
