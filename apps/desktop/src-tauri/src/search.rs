//! Chat search (build plan task 4.4): an in-memory full-text index of every chat in every
//! library. It is built on the first search and kept current from the file watcher, so a chat
//! edited in Obsidian is found by its new text. Only title and message text are indexed;
//! metadata comments and the `## User` / `## Assistant` headings are left out.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::libraries::{chat_frontmatter, list_chats};
use crate::pathguard::PathGuard;
use crate::settings::Settings;

/// Files larger than this aren't indexed (no real chat is near it).
pub const MAX_INDEXED_BYTES: usize = 4 * 1024 * 1024;
const DEFAULT_LIMIT: usize = 50;
const MAX_LIMIT: usize = 500;

#[derive(Debug, Clone, PartialEq)]
struct Doc {
    title: String,
    title_lower: String,
    text: String,
    lower: String,
    project_id: Option<String>,
    /// Frontmatter `project` (the display name; version 0 chats have only this).
    project_name: Option<String>,
    /// From frontmatter `updated` (or `created`), else the file's modification time.
    updated_ms: Option<u64>,
    /// A helper's chat (tagged `subagent`), made by the assistant's `delegate` tool.
    helper: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchQuery {
    pub text: String,
    /// Empty means every library.
    pub library_ids: Vec<String>,
    pub project_id: Option<String>,
    /// One project's chats, matched as chat-format.md §7 says (task 8.3).
    pub project: Option<ProjectFilter>,
    /// Inclusive range, in milliseconds since 1970.
    pub from_ms: Option<u64>,
    pub to_ms: Option<u64>,
    pub limit: Option<usize>,
    /// Leave out the chats helpers made (the assistant's own search does).
    pub skip_helpers: bool,
}

/// A project, for matching its chats: by `project-id`; a chat without one (version 0) by being
/// in the project's `chats/` folder, then by its `project` name, both in the project's library.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectFilter {
    pub id: Option<String>,
    pub library_id: String,
    /// The project's folder, for example `AI/Projects/apollo-research`.
    pub folder: String,
    pub name: String,
}

impl ProjectFilter {
    fn matches(&self, library_id: &str, path: &str, doc: &Doc) -> bool {
        if let Some(id) = &doc.project_id {
            return self.id.as_ref() == Some(id);
        }
        if library_id != self.library_id {
            return false;
        }
        if !self.folder.is_empty() && path.starts_with(&format!("{}/chats/", self.folder)) {
            return true;
        }
        doc.project_name.as_deref().is_some_and(|n| {
            !n.trim().is_empty() && n.trim().eq_ignore_ascii_case(self.name.trim())
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub library_id: String,
    pub path: String,
    pub title: String,
    /// Text around the first match (empty when the match is only in the title).
    pub snippet: String,
    pub updated_ms: Option<u64>,
    pub score: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub hits: Vec<SearchHit>,
    /// Matches before the limit was applied.
    pub total: usize,
}

#[derive(Default)]
pub struct SearchIndex {
    docs: BTreeMap<(String, String), Doc>,
    built: bool,
}

/// Top-level `key: value` pairs of simple frontmatter, with quotes removed.
fn frontmatter_value(fm: &str, key: &str) -> Option<String> {
    fm.lines().find_map(|line| {
        let rest = line.strip_prefix(key)?.strip_prefix(':')?.trim();
        let v = rest
            .strip_prefix('"')
            .and_then(|r| r.strip_suffix('"'))
            .or_else(|| rest.strip_prefix('\'').and_then(|r| r.strip_suffix('\'')))
            .unwrap_or(rest);
        let v = v.replace("\\\"", "\"");
        (!v.is_empty()).then_some(v)
    })
}

/// Milliseconds since 1970 for `YYYY-MM-DDTHH:MM:SS[.fff](Z|±HH:MM)` or a plain date.
pub fn parse_iso_ms(s: &str) -> Option<u64> {
    let s = s.trim();
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    if s.get(4..5) != Some("-")
        || s.get(7..8) != Some("-")
        || !(1..=12).contains(&mo)
        || !(1..=31).contains(&d)
    {
        return None;
    }
    let (mut h, mut mi, mut sec, mut ms, mut offset_min) = (0i64, 0i64, 0i64, 0i64, 0i64);
    if s.len() > 10 {
        if !matches!(s.get(10..11), Some("T") | Some(" ")) {
            return None;
        }
        h = num(11, 13)?;
        mi = num(14, 16)?;
        sec = num(17, 19).unwrap_or(0);
        let mut rest = s.get(19..).unwrap_or("");
        if let Some(frac) = rest.strip_prefix('.') {
            let digits: String = frac.chars().take_while(char::is_ascii_digit).collect();
            ms = format!("{digits:0<3}").get(0..3)?.parse().ok()?;
            rest = &frac[digits.len()..];
        }
        if let Some(sign) = rest.chars().next().filter(|c| *c == '+' || *c == '-') {
            let oh: i64 = rest.get(1..3)?.parse().ok()?;
            let om: i64 = rest.get(4..6).and_then(|m| m.parse().ok()).unwrap_or(0);
            offset_min = (oh * 60 + om) * if sign == '+' { 1 } else { -1 };
        }
    }
    // Days from civil (Howard Hinnant's algorithm).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let total = (((days * 24 + h) * 60 + mi - offset_min) * 60 + sec) * 1000 + ms;
    u64::try_from(total).ok()
}

/// The searchable text of a chat body: no frontmatter, comments or role headings.
fn body_text(text: &str) -> String {
    let text = text.replace("\r\n", "\n");
    let body = text
        .strip_prefix("---\n")
        .and_then(|r| r.find("\n---").map(|i| &r[i + 4..]))
        .unwrap_or(&text);
    let mut out = String::new();
    let mut rest = body;
    while let Some(start) = rest.find("<!--") {
        out.push_str(&rest[..start]);
        rest = match rest[start..].find("-->") {
            Some(end) => &rest[start + end + 3..],
            None => "",
        };
    }
    out.push_str(rest);
    out.lines()
        .filter(|l| !matches!(l.trim(), "## User" | "## Assistant"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn make_doc(text: &str, modified_ms: Option<u64>) -> Option<Doc> {
    let fm = chat_frontmatter(text.as_bytes())?;
    let title = frontmatter_value(&fm, "title").unwrap_or_default();
    let updated_ms = frontmatter_value(&fm, "updated")
        .or_else(|| frontmatter_value(&fm, "created"))
        .and_then(|v| parse_iso_ms(&v))
        .or(modified_ms);
    let body = body_text(text);
    Some(Doc {
        title_lower: title.to_lowercase(),
        title,
        lower: body.to_lowercase(),
        text: body,
        project_id: frontmatter_value(&fm, "project-id"),
        project_name: frontmatter_value(&fm, "project"),
        updated_ms,
        helper: has_tag(&fm, "subagent"),
    })
}

/// Whether the frontmatter's `tags` include `tag`, in any of the ways YAML writes a list.
pub(crate) fn has_tag(fm: &str, tag: &str) -> bool {
    let clean = |s: &str| s.trim().trim_matches(['"', '\'']).to_string();
    let mut lines = fm.lines();
    while let Some(line) = lines.next() {
        let Some(rest) = line.strip_prefix("tags:") else {
            continue;
        };
        let inline = rest.trim().trim_start_matches('[').trim_end_matches(']');
        if inline.split(',').any(|t| clean(t) == tag) {
            return true;
        }
        for item in lines.by_ref() {
            match item.trim_start().strip_prefix("- ") {
                Some(t) if item.starts_with(char::is_whitespace) || item.starts_with('-') => {
                    if clean(t) == tag {
                        return true;
                    }
                }
                _ => break,
            }
        }
        return false;
    }
    false
}

/// Search terms: words, and "quoted phrases" kept whole. Lowercased.
pub fn terms(query: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut parts = query.split('"');
    let mut quoted = false;
    for part in parts.by_ref() {
        if quoted {
            let phrase = part.split_whitespace().collect::<Vec<_>>().join(" ");
            if !phrase.is_empty() {
                out.push(phrase.to_lowercase());
            }
        } else {
            out.extend(part.split_whitespace().map(str::to_lowercase));
        }
        quoted = !quoted;
    }
    out
}

fn count(haystack: &str, needle: &str) -> u32 {
    u32::try_from(haystack.matches(needle).count()).unwrap_or(u32::MAX)
}

/// About 160 characters around byte offset `at` of `lower`, taken from the original text when
/// lowercasing kept every byte offset (it does for most text), else from `lower`.
fn snippet(doc: &Doc, at: usize) -> String {
    let source = if doc.text.len() == doc.lower.len() {
        &doc.text
    } else {
        &doc.lower
    };
    let chars: Vec<(usize, char)> = source.char_indices().collect();
    let i = chars.partition_point(|(b, _)| *b < at);
    let start = i.saturating_sub(60);
    let end = (i + 100).min(chars.len());
    let mut s: String = chars[start..end].iter().map(|(_, c)| *c).collect();
    s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if start > 0 {
        s.insert(0, '…');
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

impl SearchIndex {
    pub fn is_built(&self) -> bool {
        self.built
    }

    /// Forget everything; the next search rebuilds (libraries were added or removed).
    pub fn invalidate(&mut self) {
        self.docs.clear();
        self.built = false;
    }

    pub fn rebuild(&mut self, settings: &Settings, guard: &PathGuard) {
        self.docs.clear();
        for chat in list_chats(settings, guard).chats {
            self.update(guard, &chat.library_id, &chat.path);
        }
        self.built = true;
    }

    /// Re-read one file after a change; drops it if it's gone, too large or no longer a chat.
    pub fn update(&mut self, guard: &PathGuard, library_id: &str, path: &str) {
        let key = (library_id.to_string(), path.to_string());
        let doc = guard.resolve(Some(library_id), path).ok().and_then(|p| {
            let bytes = guard.read_prefix(&p, MAX_INDEXED_BYTES + 1).ok()?;
            if bytes.len() > MAX_INDEXED_BYTES {
                return None;
            }
            make_doc(
                &String::from_utf8_lossy(&bytes),
                guard.modified_ms(&p).ok().flatten(),
            )
        });
        match doc {
            Some(d) => {
                self.docs.insert(key, d);
            }
            None => {
                self.docs.remove(&key);
            }
        }
    }

    pub fn remove(&mut self, library_id: &str, path: &str) {
        self.docs
            .remove(&(library_id.to_string(), path.to_string()));
    }

    /// How many chats are indexed.
    pub fn len(&self) -> usize {
        self.docs.len()
    }

    pub fn is_empty(&self) -> bool {
        self.docs.is_empty()
    }

    pub fn search(&self, q: &SearchQuery) -> SearchResults {
        let terms = terms(&q.text);
        let mut hits = Vec::new();
        for ((library_id, path), doc) in &self.docs {
            if !q.library_ids.is_empty() && !q.library_ids.contains(library_id) {
                continue;
            }
            if q.skip_helpers && doc.helper {
                continue;
            }
            if let Some(p) = &q.project_id {
                if doc.project_id.as_ref() != Some(p) {
                    continue;
                }
            }
            if let Some(f) = &q.project {
                if !f.matches(library_id, path, doc) {
                    continue;
                }
            }
            if q.from_ms.is_some() || q.to_ms.is_some() {
                let Some(t) = doc.updated_ms else { continue };
                if q.from_ms.is_some_and(|f| t < f) || q.to_ms.is_some_and(|e| t > e) {
                    continue;
                }
            }
            let mut score = 0u32;
            let mut first: Option<usize> = None;
            let mut all = true;
            for term in &terms {
                let in_title = count(&doc.title_lower, term);
                let in_body = count(&doc.lower, term);
                if in_title + in_body == 0 {
                    all = false;
                    break;
                }
                score = score.saturating_add(in_title * 5 + in_body);
                if first.is_none() {
                    first = doc.lower.find(term.as_str());
                }
            }
            if !all {
                continue;
            }
            hits.push(SearchHit {
                library_id: library_id.clone(),
                path: path.clone(),
                title: doc.title.clone(),
                snippet: first.map(|at| snippet(doc, at)).unwrap_or_default(),
                updated_ms: doc.updated_ms,
                score,
            });
        }
        hits.sort_by(|a, b| {
            b.score
                .cmp(&a.score)
                .then(b.updated_ms.cmp(&a.updated_ms))
                .then(a.path.cmp(&b.path))
        });
        let total = hits.len();
        hits.truncate(q.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT));
        SearchResults { hits, total }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_tag_in_every_way_a_list_is_written() {
        assert!(has_tag(
            "title: x\ntags:\n  - llm-chats\n  - subagent\nupdated: y",
            "subagent"
        ));
        assert!(has_tag("tags:\n- subagent", "subagent"));
        assert!(has_tag("tags: [llm-chats, \"subagent\"]", "subagent"));
        assert!(has_tag("tags: subagent", "subagent"));
        assert!(!has_tag(
            "tags:\n  - llm-chats\ntitle: subagent",
            "subagent"
        ));
        assert!(!has_tag("tags: [llm-chats]\nproject: subagent", "subagent"));
        assert!(!has_tag("title: a\n", "subagent"));
    }
    use crate::settings::Library;
    use std::fs;

    fn chat(title: &str, updated: &str, extra: &str, body: &str) -> String {
        format!("---\ntype: Chat\ntitle: \"{title}\"\nupdated: \"{updated}\"\n{extra}---\n\n{body}")
    }

    struct Fixture {
        _tmp: tempfile::TempDir,
        a: std::path::PathBuf,
        guard: PathGuard,
        settings: Settings,
    }

    fn fixture() -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("A");
        let b = tmp.path().join("B");
        fs::create_dir_all(a.join("LLM Chats")).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(
            a.join("LLM Chats/saturn.md"),
            chat(
                "Saturn V stages",
                "2026-10-16T09:00:00.000Z",
                "project-id: \"proj-1\"\n",
                "## User\n\n<!-- chat:msg {\"id\":\"m_1\",\"model\":\"secretmodel\"} -->\nHow many stages did the Saturn V have?\n\n## Assistant\n\nThree stages: S-IC, S-II and S-IVB.\n",
            ),
        )
        .unwrap();
        fs::write(
            a.join("LLM Chats/pasta.md"),
            chat(
                "Dinner",
                "2026-09-01T12:00:00Z",
                "",
                "## User\n\nA recipe for pasta with three cheeses\n",
            ),
        )
        .unwrap();
        fs::write(a.join("note.md"), "---\ntype: Note\n---\nSaturn rings\n").unwrap();
        fs::write(
            b.join("crème.md"),
            chat(
                "Crème brûlée",
                "2026-10-01T08:00:00+02:00",
                "",
                "## User\n\nHow do I caramelise the CRÈME BRÛLÉE top?\n",
            ),
        )
        .unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &a).unwrap();
        guard.add_root("b", &b).unwrap();
        let mut settings = Settings::default();
        for (id, path) in [("a", &a), ("b", &b)] {
            settings.libraries.push(Library {
                id: id.into(),
                label: id.into(),
                path: path.to_string_lossy().into_owned(),
                role: Default::default(),
            });
        }
        Fixture {
            _tmp: tmp,
            a,
            guard,
            settings,
        }
    }

    fn built(f: &Fixture) -> SearchIndex {
        let mut idx = SearchIndex::default();
        idx.rebuild(&f.settings, &f.guard);
        idx
    }

    fn q(text: &str) -> SearchQuery {
        SearchQuery {
            text: text.into(),
            ..Default::default()
        }
    }

    fn paths(r: &SearchResults) -> Vec<&str> {
        r.hits.iter().map(|h| h.path.as_str()).collect()
    }

    #[test]
    fn indexes_only_chats_and_matches_all_terms() {
        let f = fixture();
        let idx = built(&f);
        assert_eq!(idx.len(), 3);
        assert_eq!(paths(&idx.search(&q("saturn"))), ["LLM Chats/saturn.md"]);
        assert_eq!(
            paths(&idx.search(&q("three stages"))),
            ["LLM Chats/saturn.md"]
        );
        assert_eq!(paths(&idx.search(&q("three"))).len(), 2);
        assert!(idx.search(&q("saturn pasta")).hits.is_empty());
        // Metadata comments and headings aren't searchable text.
        assert!(idx.search(&q("secretmodel")).hits.is_empty());
        assert!(idx.search(&q("assistant")).hits.is_empty());
    }

    #[test]
    fn quoted_phrases_match_whole() {
        let f = fixture();
        let idx = built(&f);
        assert_eq!(
            paths(&idx.search(&q("\"three stages\""))),
            ["LLM Chats/saturn.md"]
        );
        assert!(idx.search(&q("\"stages three\"")).hits.is_empty());
        assert_eq!(terms("a \"b  c\" d"), ["a", "b c", "d"]);
    }

    #[test]
    fn is_case_insensitive_for_non_ascii_text() {
        let f = fixture();
        let idx = built(&f);
        let r = idx.search(&q("crème brûlée"));
        assert_eq!(paths(&r), ["crème.md"]);
        assert_eq!(r.hits[0].library_id, "b");
        assert!(r.hits[0].snippet.to_lowercase().contains("crème brûlée"));
    }

    #[test]
    fn filters_by_project_like_the_spec() {
        let f = fixture();
        let p = f.a.join("AI/Projects/apollo/chats");
        fs::create_dir_all(&p).unwrap();
        // A version 0 member by folder, one by name elsewhere, and a chat whose id points to
        // another project although it sits in this folder.
        fs::write(
            p.join("v0.md"),
            chat(
                "Old member",
                "2026-01-01T00:00:00Z",
                "project: \"Apollo\"\n",
                "## User\n\nhi\n",
            ),
        )
        .unwrap();
        fs::write(
            f.a.join("LLM Chats/named.md"),
            chat(
                "Named",
                "2026-01-02T00:00:00Z",
                "project: \"apollo\"\n",
                "## User\n\nhi\n",
            ),
        )
        .unwrap();
        fs::write(
            p.join("other.md"),
            chat(
                "Other",
                "2026-01-03T00:00:00Z",
                "project-id: \"proj-2\"\n",
                "## User\n\nhi\n",
            ),
        )
        .unwrap();
        let idx = built(&f);
        let filter = |id: Option<&str>, lib: &str| {
            let mut query = q("");
            query.project = Some(ProjectFilter {
                id: id.map(String::from),
                library_id: lib.into(),
                folder: "AI/Projects/apollo".into(),
                name: "Apollo".into(),
            });
            let mut out: Vec<String> = paths(&idx.search(&query))
                .into_iter()
                .map(String::from)
                .collect();
            out.sort();
            out
        };
        assert_eq!(
            filter(Some("proj-1"), "a"),
            [
                "AI/Projects/apollo/chats/v0.md",
                "LLM Chats/named.md",
                "LLM Chats/saturn.md"
            ]
        );
        // By id it reaches any library; by folder or name only the project's own.
        assert_eq!(filter(Some("proj-1"), "b"), ["LLM Chats/saturn.md"]);
        assert_eq!(
            filter(None, "a"),
            ["AI/Projects/apollo/chats/v0.md", "LLM Chats/named.md"]
        );
        assert_eq!(
            filter(Some("proj-2"), "a"),
            [
                "AI/Projects/apollo/chats/other.md",
                "AI/Projects/apollo/chats/v0.md",
                "LLM Chats/named.md"
            ]
        );
    }

    #[test]
    fn filters_by_library_project_and_date() {
        let f = fixture();
        let idx = built(&f);
        let mut query = q("");
        query.library_ids = vec!["b".into()];
        assert_eq!(paths(&idx.search(&query)), ["crème.md"]);
        let mut query = q("");
        query.project_id = Some("proj-1".into());
        assert_eq!(paths(&idx.search(&query)), ["LLM Chats/saturn.md"]);
        let mut query = q("");
        query.from_ms = parse_iso_ms("2026-10-01T00:00:00Z");
        // Newest first when there's no text to rank by; 08:00+02:00 is 06:00 UTC on 1 October.
        assert_eq!(
            paths(&idx.search(&query)),
            ["LLM Chats/saturn.md", "crème.md"]
        );
        query.to_ms = parse_iso_ms("2026-10-01T05:59:59Z");
        assert!(idx.search(&query).hits.is_empty());
    }

    #[test]
    fn ranks_title_matches_higher_and_limits_results() {
        let f = fixture();
        fs::write(
            f.a.join("LLM Chats/mention.md"),
            chat(
                "Moon",
                "2026-10-17T00:00:00Z",
                "",
                "## User\n\nSaturn once.\n",
            ),
        )
        .unwrap();
        let idx = built(&f);
        let r = idx.search(&q("saturn"));
        assert_eq!(paths(&r), ["LLM Chats/saturn.md", "LLM Chats/mention.md"]);
        assert!(r.hits[0].score > r.hits[1].score);
        let mut limited = q("saturn");
        limited.limit = Some(1);
        let r = idx.search(&limited);
        assert_eq!((r.hits.len(), r.total), (1, 2));
    }

    #[test]
    fn snippets_show_text_around_the_match() {
        let f = fixture();
        let long = format!("{} needle {}", "word ".repeat(40), "tail ".repeat(40));
        fs::write(
            f.a.join("long.md"),
            chat(
                "Long",
                "2026-10-17T00:00:00Z",
                "",
                &format!("## User\n\n{long}\n"),
            ),
        )
        .unwrap();
        let idx = built(&f);
        let s = &idx.search(&q("needle")).hits[0].snippet;
        assert!(s.starts_with('…') && s.ends_with('…'), "{s}");
        assert!(s.contains("needle"));
        assert!(s.chars().count() <= 162);
    }

    #[test]
    fn updates_and_removals_change_results() {
        let f = fixture();
        let mut idx = built(&f);
        let path = "LLM Chats/pasta.md";
        fs::write(
            f.a.join(path),
            chat(
                "Dinner",
                "2026-09-02T00:00:00Z",
                "",
                "## User\n\nNow it is risotto\n",
            ),
        )
        .unwrap();
        idx.update(&f.guard, "a", path);
        assert!(idx.search(&q("pasta")).hits.is_empty());
        assert_eq!(paths(&idx.search(&q("risotto"))), [path]);
        // A file that stops being a chat drops out.
        fs::write(f.a.join(path), "---\ntype: Note\n---\nrisotto\n").unwrap();
        idx.update(&f.guard, "a", path);
        assert!(idx.search(&q("risotto")).hits.is_empty());
        // So does a deleted one, and a removed library.
        fs::remove_file(f.a.join("LLM Chats/saturn.md")).unwrap();
        idx.update(&f.guard, "a", "LLM Chats/saturn.md");
        assert!(idx.search(&q("saturn")).hits.is_empty());
        idx.remove("b", "crème.md");
        assert!(idx.search(&q("crème")).hits.is_empty());
        idx.invalidate();
        assert!(!idx.is_built());
        assert_eq!(idx.len(), 0);
    }

    #[test]
    fn skips_large_files() {
        let f = fixture();
        let big = chat(
            "Big",
            "2026-10-17T00:00:00Z",
            "",
            &"x".repeat(MAX_INDEXED_BYTES),
        );
        fs::write(f.a.join("big.md"), big).unwrap();
        let idx = built(&f);
        assert!(idx.search(&q("big")).hits.is_empty());
        assert_eq!(idx.len(), 3);
    }

    #[test]
    fn follows_real_file_changes_through_the_watcher() {
        use std::sync::{Arc, Mutex};
        use std::time::{Duration, Instant};
        let f = fixture();
        let guard = Arc::new(Mutex::new(f.guard));
        let index = Arc::new(Mutex::new(SearchIndex::default()));
        index
            .lock()
            .unwrap()
            .rebuild(&f.settings, &guard.lock().unwrap());
        let root = fs::canonicalize(&f.a).unwrap();
        let (g, i) = (guard.clone(), index.clone());
        // The same handling as the app's watcher callback.
        let (_w, failed) = crate::watcher::watch(vec![("a".into(), root)], move |change| {
            let guard = g.lock().unwrap();
            let mut index = i.lock().unwrap();
            if change.kind == "removed" {
                index.remove(&change.library_id, &change.path);
            } else {
                index.update(&guard, &change.library_id, &change.path);
            }
        })
        .unwrap();
        assert!(failed.is_empty());
        std::thread::sleep(Duration::from_millis(200));

        let wait_for = |text: &str, want: usize| {
            let deadline = Instant::now() + Duration::from_secs(10);
            while Instant::now() < deadline {
                if index.lock().unwrap().search(&q(text)).hits.len() == want {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            false
        };
        fs::write(
            f.a.join("LLM Chats/new.md"),
            chat(
                "Fresh",
                "2026-10-17T00:00:00Z",
                "",
                "## User\n\nWritten in Obsidian: gnocchi\n",
            ),
        )
        .unwrap();
        assert!(wait_for("gnocchi", 1), "a new chat wasn't indexed");
        fs::remove_file(f.a.join("LLM Chats/new.md")).unwrap();
        assert!(wait_for("gnocchi", 0), "a deleted chat stayed in the index");
    }

    #[test]
    fn parses_iso_dates() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(
            parse_iso_ms("2026-10-16T09:00:00.000Z"),
            Some(1_792_141_200_000)
        );
        assert_eq!(
            parse_iso_ms("2026-10-16T11:00:00+02:00"),
            Some(1_792_141_200_000)
        );
        assert_eq!(parse_iso_ms("2026-10-16"), Some(1_792_108_800_000));
        assert_eq!(parse_iso_ms("16/10/2026"), None);
        assert_eq!(parse_iso_ms(""), None);
    }
}
