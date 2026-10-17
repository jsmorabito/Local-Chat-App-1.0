// Fake, token-shaped strings for redaction tests, built at runtime so the source holds none.
export function fakeToken(prefix: string, length: number, seed = 7): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let s = prefix;
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    s += alphabet[x % alphabet.length];
  }
  return s;
}

/** A GitHub-token-shaped string (category: API keys). */
export const FAKE_GITHUB_TOKEN = fakeToken("gh" + "p_", 36);
