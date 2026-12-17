//! A local log of how many tokens the app's model calls used (docs/decisions.md, "Insights and
//! usage"). One JSON line per call in `usage.jsonl` in the app's config folder: when, provider,
//! model, tokens and what the call was for. Never a chat's name, its text or its library. It is
//! outside every library, so no tool can read it, and nothing is sent anywhere.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

const FILE: &str = "usage.jsonl";
/// While this file exists, nothing is recorded.
const OFF_FILE: &str = "usage.off";
/// Past this size the oldest half of the lines is dropped.
const MAX_BYTES: u64 = 10 * 1024 * 1024;
const MAX_NAME: usize = 100;
/// What a call was for. Anything else is refused.
pub const PURPOSES: [&str; 5] = ["chat", "scheduled", "subagent", "helper", "compaction"];

/// Appends, trims and clears happen one at a time.
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    /// Seconds since 1970.
    pub t: u64,
    pub provider: String,
    pub model: String,
    /// Absent when the provider didn't report tokens.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    pub purpose: String,
}

fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME)
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn enabled(dir: &Path) -> bool {
    !dir.join(OFF_FILE).exists()
}

pub fn set_enabled(dir: &Path, on: bool) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|_| "internal lock poisoned")?;
    let flag = dir.join(OFF_FILE);
    if on {
        match fs::remove_file(&flag) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    } else {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        fs::write(&flag, b"").map_err(|e| e.to_string())
    }
}

/// Adds one call to the log, unless the log is off.
pub fn record(
    dir: &Path,
    now: u64,
    provider: &str,
    model: &str,
    input: Option<u64>,
    output: Option<u64>,
    purpose: &str,
) -> Result<(), String> {
    if !PURPOSES.contains(&purpose) {
        return Err("That isn't a kind of call".into());
    }
    let _guard = LOCK.lock().map_err(|_| "internal lock poisoned")?;
    if !enabled(dir) {
        return Ok(());
    }
    let line = Line {
        t: now,
        provider: clean(provider),
        model: clean(model),
        input,
        output,
        purpose: purpose.to_string(),
    };
    let mut text = serde_json::to_string(&line).map_err(|e| e.to_string())?;
    text.push('\n');
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(FILE);
    let mut options = fs::OpenOptions::new();
    options.create(true).append(true);
    // Only you can read it: it shows when and how much you use the assistant.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut f = options.open(&path).map_err(|e| e.to_string())?;
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_BYTES {
        trim(&path)?;
    }
    Ok(())
}

/// Drops the older half of the lines, keeping whole lines.
fn trim(path: &Path) -> Result<(), String> {
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let lines: Vec<&str> = text.lines().collect();
    let keep = &lines[lines.len() / 2..];
    let mut out = keep.join("\n");
    out.push('\n');
    crate::fsutil::write_private_atomic(path, out.as_bytes()).map_err(|e| e.to_string())
}

pub fn clear(dir: &Path) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|_| "internal lock poisoned")?;
    match fs::remove_file(dir.join(FILE)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Lines that parse; a damaged line is skipped.
fn read_lines(dir: &Path) -> Vec<Line> {
    fs::read_to_string(dir.join(FILE))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct Totals {
    pub calls: u64,
    pub input: u64,
    pub output: u64,
    /// Calls whose provider reported no tokens.
    pub unknown: u64,
}

impl Totals {
    fn add(&mut self, l: &Line) {
        self.calls += 1;
        match (l.input, l.output) {
            (None, None) => self.unknown += 1,
            (i, o) => {
                self.input += i.unwrap_or(0);
                self.output += o.unwrap_or(0);
            }
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Row {
    pub name: String,
    #[serde(flatten)]
    pub totals: Totals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Period {
    #[serde(flatten)]
    pub totals: Totals,
    pub by_model: Vec<Row>,
    pub by_purpose: Vec<Row>,
}

#[derive(Debug, Serialize)]
pub struct Day {
    /// When the day starts, in seconds since 1970 (the user's midnight).
    pub start: u64,
    #[serde(flatten)]
    pub totals: Totals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub enabled: bool,
    pub today: Period,
    pub week: Period,
    pub month: Period,
    /// The last 30 days, oldest first, including days with no calls.
    pub days: Vec<Day>,
}

/// How many days the page asks for: 30, and the end of the last one.
pub const DAYS: usize = 30;

fn period(lines: &[&Line]) -> Period {
    let mut totals = Totals::default();
    let mut models: BTreeMap<String, Totals> = BTreeMap::new();
    let mut purposes: BTreeMap<String, Totals> = BTreeMap::new();
    for l in lines {
        totals.add(l);
        let name = if l.model.is_empty() {
            "(unknown)".to_string()
        } else {
            l.model.clone()
        };
        models.entry(name).or_default().add(l);
        purposes.entry(l.purpose.clone()).or_default().add(l);
    }
    let rows = |m: BTreeMap<String, Totals>| {
        let mut v: Vec<Row> = m
            .into_iter()
            .map(|(name, totals)| Row { name, totals })
            .collect();
        v.sort_by(|a, b| {
            (b.totals.input + b.totals.output)
                .cmp(&(a.totals.input + a.totals.output))
                .then(b.totals.calls.cmp(&a.totals.calls))
                .then(a.name.cmp(&b.name))
        });
        v
    };
    Period {
        totals,
        by_model: rows(models),
        by_purpose: rows(purposes),
    }
}

/// `starts` are the page's local midnights: the start of each of the last 30 days, oldest first,
/// then the start of the day after the last. The page works them out one by one, so a day that
/// is 23 or 25 hours long (daylight saving) still ends at your midnight.
pub fn summary(dir: &Path, starts: &[u64]) -> Result<Summary, String> {
    if starts.len() != DAYS + 1 || starts.windows(2).any(|w| w[0] >= w[1]) {
        return Err("That isn't a list of days".into());
    }
    let lines = read_lines(dir);
    let within = |first_day: usize| -> Vec<&Line> {
        lines
            .iter()
            .filter(|l| l.t >= starts[first_day] && l.t < starts[DAYS])
            .collect()
    };
    let days = (0..DAYS)
        .map(|i| {
            let mut totals = Totals::default();
            for l in lines
                .iter()
                .filter(|l| l.t >= starts[i] && l.t < starts[i + 1])
            {
                totals.add(l);
            }
            Day {
                start: starts[i],
                totals,
            }
        })
        .collect();
    Ok(Summary {
        enabled: enabled(dir),
        today: period(&within(DAYS - 1)),
        week: period(&within(DAYS - 7)),
        month: period(&within(0)),
        days,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 86_400;
    const NOON: u64 = 1_797_422_400;

    fn rec(dir: &Path, t: u64, model: &str, i: Option<u64>, o: Option<u64>, purpose: &str) {
        record(dir, t, "anthropic", model, i, o, purpose).unwrap();
    }

    /// The page's list for UTC days: 30 midnights ending with the one after today.
    fn starts() -> Vec<u64> {
        let first = NOON - NOON % DAY - (DAYS as u64 - 1) * DAY;
        (0..=DAYS as u64).map(|i| first + i * DAY).collect()
    }

    #[test]
    fn days_follow_the_starts_the_page_gives() {
        let tmp = tempfile::tempdir().unwrap();
        let mut st = starts();
        // A 23-hour day (clocks go forward): a call in its last hour is still on that day.
        let i = 10;
        for s in st.iter_mut().skip(i + 1) {
            *s -= 3600;
        }
        rec(tmp.path(), st[i + 1] - 1800, "m", Some(1), Some(1), "chat");
        let s = summary(tmp.path(), &st).unwrap();
        assert_eq!(s.days[i].totals.calls, 1);
        assert_eq!(s.days[i + 1].totals.calls, 0);
        assert!(summary(tmp.path(), &st[1..]).is_err());
        let mut bad = starts();
        bad.swap(3, 4);
        assert!(summary(tmp.path(), &bad).is_err());
    }

    #[test]
    fn records_lines_without_any_chat_text() {
        let tmp = tempfile::tempdir().unwrap();
        rec(tmp.path(), NOON, "claude-x", Some(10), Some(5), "chat");
        rec(tmp.path(), NOON, "local", None, None, "helper");
        let text = fs::read_to_string(tmp.path().join(FILE)).unwrap();
        assert_eq!(text.lines().count(), 2);
        assert!(text.lines().next().unwrap().contains("\"input\":10"));
        // A call with no tokens has no token keys.
        assert!(!text.lines().nth(1).unwrap().contains("input"));
        assert!(record(tmp.path(), NOON, "p", "m", None, None, "secret chat title").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn the_log_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        rec(tmp.path(), NOON, "m", Some(1), Some(1), "chat");
        let mode = fs::metadata(tmp.path().join(FILE))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0, "{mode:o}");
    }

    #[test]
    fn names_are_cleaned_and_capped() {
        let tmp = tempfile::tempdir().unwrap();
        record(
            tmp.path(),
            NOON,
            "p\nq",
            &"m".repeat(500),
            None,
            None,
            "chat",
        )
        .unwrap();
        let line = &read_lines(tmp.path())[0];
        assert_eq!(line.provider, "pq");
        assert_eq!(line.model.len(), MAX_NAME);
    }

    #[test]
    fn sums_by_period_model_and_purpose() {
        let tmp = tempfile::tempdir().unwrap();
        rec(tmp.path(), NOON, "big", Some(100), Some(50), "chat");
        rec(tmp.path(), NOON, "big", Some(10), Some(5), "compaction");
        rec(tmp.path(), NOON, "small", None, None, "helper");
        rec(
            tmp.path(),
            NOON - 3 * DAY,
            "big",
            Some(1000),
            Some(0),
            "scheduled",
        );
        rec(
            tmp.path(),
            NOON - 20 * DAY,
            "small",
            Some(7),
            Some(7),
            "subagent",
        );
        rec(
            tmp.path(),
            NOON - 40 * DAY,
            "old",
            Some(9999),
            Some(9999),
            "chat",
        );
        let s = summary(tmp.path(), &starts()).unwrap();
        assert_eq!((s.today.totals.calls, s.today.totals.input), (3, 110));
        assert_eq!(s.today.totals.unknown, 1);
        assert_eq!(s.today.by_model[0].name, "big");
        assert_eq!(s.today.by_purpose.len(), 3);
        assert_eq!((s.week.totals.calls, s.week.totals.input), (4, 1110));
        // The 40-day-old call is outside every period.
        assert_eq!((s.month.totals.calls, s.month.totals.output), (5, 62));
        assert_eq!(s.days.len(), 30);
        assert_eq!(s.days[29].start, NOON - NOON % DAY);
        assert_eq!(s.days[29].totals.calls, 3);
        assert_eq!(s.days[26].totals.input, 1000);
        assert_eq!(s.days[0].start, NOON - NOON % DAY - 29 * DAY);
    }

    #[test]
    fn can_be_turned_off_and_cleared() {
        let tmp = tempfile::tempdir().unwrap();
        rec(tmp.path(), NOON, "m", Some(1), Some(1), "chat");
        set_enabled(tmp.path(), false).unwrap();
        rec(tmp.path(), NOON, "m", Some(1), Some(1), "chat");
        let s = summary(tmp.path(), &starts()).unwrap();
        assert!(!s.enabled);
        assert_eq!(s.month.totals.calls, 1);
        clear(tmp.path()).unwrap();
        clear(tmp.path()).unwrap();
        assert_eq!(
            summary(tmp.path(), &starts()).unwrap().month.totals.calls,
            0
        );
        set_enabled(tmp.path(), true).unwrap();
        assert!(summary(tmp.path(), &starts()).unwrap().enabled);
    }

    #[test]
    fn trims_the_oldest_lines_and_skips_damaged_ones() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE);
        let mut text = String::from("not json\n");
        for i in 0..10u64 {
            text.push_str(&format!(
                "{{\"t\":{i},\"provider\":\"p\",\"model\":\"m\",\"purpose\":\"chat\"}}\n"
            ));
        }
        fs::write(&path, text).unwrap();
        assert_eq!(read_lines(tmp.path()).len(), 10);
        trim(&path).unwrap();
        let kept = read_lines(tmp.path());
        assert_eq!(kept.len(), 6);
        assert_eq!(kept[0].t, 4);
    }
}
