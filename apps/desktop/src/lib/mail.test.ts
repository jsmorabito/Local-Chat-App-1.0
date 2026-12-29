import { describe, expect, it } from "vitest";
import { decodeEntities, INBOX_URL, mailDate, parseThreads } from "./mail";

describe("mail", () => {
  it("reads a thread from its latest message", () => {
    const [thread] = parseThreads({
      threads: [
        {
          id: "t1",
          messageCount: 2,
          viewUrl: "https://mail.google.com/mail/u/0/#inbox/t1",
          messages: [
            { sender: "old@example.com", subject: "Plan", date: "2026-12-01T10:00:00Z" },
            {
              sender: "ana@example.com",
              addressDisplayNames: [{ emailAddress: "ana@example.com", displayName: "Ana" }],
              subject: "Re: Plan",
              snippet: "I&#39;m in &amp; ready",
              date: "2026-12-02T10:00:00Z",
              labelIds: ["INBOX", "UNREAD"],
            },
          ],
        },
      ],
    });
    expect(thread).toMatchObject({
      from: "Ana",
      subject: "Re: Plan",
      snippet: "I'm in & ready",
      unread: true,
      count: 2,
      url: "https://mail.google.com/mail/u/0/#inbox/t1",
    });
  });

  it("only links to Gmail", () => {
    const [thread] = parseThreads({
      threads: [{ id: "t", viewUrl: "https://evil.example/", messages: [{}] }],
    });
    expect(thread!.url).toBe(INBOX_URL);
  });

  it("takes an empty answer as no mail, and words as a failure", () => {
    expect(parseThreads({})).toEqual([]);
    expect(() => parseThreads("Permission denied")).toThrow("Permission denied");
  });

  it("leaves what it can't decode", () => {
    expect(decodeEntities("&nope; &#99999999; &#x41;")).toBe("&nope; &#99999999; A");
  });

  it("shows the time today and the day before that", () => {
    const now = new Date(2026, 11, 28, 15, 0);
    expect(mailDate(new Date(2026, 11, 28, 9, 5).getTime(), now)).toMatch(/9.05/);
    expect(mailDate(new Date(2025, 0, 2).getTime(), now)).toContain("2025");
    expect(mailDate(0, now)).toBe("");
  });
});
