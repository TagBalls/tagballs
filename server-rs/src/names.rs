//! Renaming yourself mid-game (room.ts 'rename' with shared/names.ts and shared/slurs.ts): a signed-in player's new
//! display name shows here at once ("Mara is now Juno."), checked as the account page checks it: 1 to 16 letters,
//! numbers, spaces, dots, dashes or underscores, never a guest's "Some Ball", never one that passes as staff (staff
//! may), never a slur; once in 5 s. The slur list is carried here as the TypeScript room carries it (compiled in from
//! shared/slurs.ts; a test reads that file and fails if the two differ). A name that passes DISPLAY_RE is plain ASCII,
//! so only wordNorm.ts's ASCII rules apply (digits read as letters, separators split words, runs cut to two, single
//! letters typed apart joined).
use super::*;
use serde_json::json;

const STAFFY_MSG: &str = "Names that look like staff or TagBalls are reserved. Pick another.";
/// shared/slurs.ts SLURS
const SLUR_WORDS: [&str; 27] = [
    "nigger", "niggers", "nigga", "niggas", "niggaz", "faggot", "faggots", "fag", "fags", "faggy", "kike", "kikes", "chink", "chinks", "spic", "spics", "wetback", "wetbacks", "beaner",
    "beaners", "gook", "gooks", "tranny", "trannies", "retard", "retards", "retarded",
];
const SLUR_INSIDE: [&str; 4] = ["nigger", "nigga", "faggot", "tranny"];
const SLUR_ALLOW: [&str; 4] = ["snigger", "sniggers", "sniggered", "sniggering"];
const SLUR_PHRASES: [&str; 0] = [];
/// names.ts STAFFY_WORDS, RESERVED_WHOLE
const STAFFY_WORDS: [&str; 16] = ["admin", "admins", "administrator", "mod", "mods", "moderator", "moderators", "staff", "official", "support", "system", "tagballs", "developer", "developers", "owner", "server"];

/// names.ts DISPLAY_RE: /^[A-Za-z0-9_](?:[A-Za-z0-9_ .-]{0,14}[A-Za-z0-9_.])?$/
fn display_ok(s: &str) -> bool {
    let b = s.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    if b.is_empty() || b.len() > 16 || !word(b[0]) {
        return false;
    }
    if b.len() == 1 {
        return true;
    }
    let last = b[b.len() - 1];
    (word(last) || last == b'.') && b[1..b.len() - 1].iter().all(|&c| word(c) || matches!(c, b' ' | b'.' | b'-'))
}
/// names.ts GUESTY_RE: /^some\s*ball\b/i (on a name DISPLAY_RE passed)
fn guesty(s: &str) -> bool {
    let l = s.to_ascii_lowercase();
    let Some(rest) = l.strip_prefix("some") else { return false };
    let Some(rest) = rest.trim_start_matches(|c: char| c.is_whitespace()).strip_prefix("ball") else { return false };
    rest.chars().next().map_or(true, |c| !(c.is_ascii_alphanumeric() || c == '_'))
}
/// names.ts fold: letters that look alike in most fonts read as one: "rn" as m, then I, l and 1 as l (e05af720)
fn fold(s: &str) -> String {
    s.replace("rn", "m").chars().map(|c| if matches!(c, 'i' | 'l' | '1') { 'l' } else { c }).collect()
}
/// names.ts readAs: lower case, look-alike digits as letters, 1 as i and as l, and the whole folded
fn read_as(s: &str) -> [String; 3] {
    let t: String = s.to_lowercase().chars().map(|c| match c { '0' => 'o', '3' => 'e', '4' => 'a', '5' => 's', '7' => 't', '8' => 'b', c => c }).collect();
    [t.replace('1', "i"), t.replace('1', "l"), fold(&t)]
}
/// names.ts oneOff: one letter added, dropped or changed (not the same word)
fn one_off(a: &str, b: &str) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.len().abs_diff(b.len()) > 1 || a == b {
        return false;
    }
    let (mut i, mut j, mut d) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        if a[i] == b[j] {
            i += 1;
            j += 1;
            continue;
        }
        d += 1;
        if d > 1 {
            return false;
        }
        if a.len() > b.len() {
            i += 1;
        } else if b.len() > a.len() {
            j += 1;
        } else {
            i += 1;
            j += 1;
        }
    }
    d + (a.len() - i) + (b.len() - j) <= 1
}
/// names.ts staffyWord: a staff word as it is or folded, or a long one (8 letters or more folded) one letter off
fn staffy_word(r: &str) -> bool {
    if STAFFY_WORDS.contains(&r) || STAFFY_WORDS.iter().any(|w| fold(w) == r) {
        return true;
    }
    r.chars().count() >= 7 && STAFFY_WORDS.iter().map(|w| fold(w)).filter(|w| w.chars().count() >= 8).any(|w| one_off(&fold(r), &w))
}
/// names.ts TB_STAFF: /^tb(?:mod|mods|admln|admlns|staff|support|team|offlclal|dev|devs)$/ (TBMod, TB_Admin, tbstaff)
fn tb_staff(c: &str) -> bool {
    c.strip_prefix("tb").map_or(false, |r| ["mod", "mods", "admln", "admlns", "staff", "support", "team", "offlclal", "dev", "devs"].contains(&r))
}
/// names.ts staffyName
fn staffy_name(name: &str) -> bool {
    // (camelCase split: each lower-case letter followed by an upper-case one, left to right, as a global replace)
    let c: Vec<char> = name.chars().collect();
    let mut split = String::new();
    let mut i = 0;
    while i < c.len() {
        if i + 1 < c.len() && c[i].is_ascii_lowercase() && c[i + 1].is_ascii_uppercase() {
            split.push(c[i]);
            split.push(' ');
            split.push(c[i + 1]);
            i += 2;
        } else {
            split.push(c[i]);
            i += 1;
        }
    }
    let sep = |c: char| c.is_whitespace() || matches!(c, '.' | '_' | '-');
    if split.split(sep).filter(|w| !w.is_empty()).any(|w| read_as(w).iter().any(|r| staffy_word(r))) {
        return true;
    }
    let whole: String = name.chars().filter(|c| !sep(*c)).collect();
    read_as(&whole).iter().any(|c| {
        let f = fold(c);
        staffy_word(c) || c == "deletedplayer" || tb_staff(&f) || c.contains("tagballs") || c.contains("administrator") || c.contains("moderator") || f.contains("tagballs") || f.contains("admlnlstrator") || f.contains("moderator")
    })
}
/// names.ts displayProblem
fn display_problem(s: &str) -> Option<&'static str> {
    if !display_ok(s) {
        return Some("Display names are 1 to 16 letters, numbers, spaces, dots, dashes or underscores.");
    }
    if guesty(s) {
        return Some("\u{201c}Some Ball\u{201d} names are for guests. Pick another.");
    }
    if staffy_name(s) {
        return Some(STAFFY_MSG);
    }
    None
}
/// wordNorm.ts tokens for ASCII text: (the word, how many of its last letters came from digits or symbols)
fn tokens(text: &str) -> Vec<(String, usize)> {
    let mut runs: Vec<(Vec<char>, Vec<bool>)> = vec![];
    let mut cur: (Vec<char>, Vec<bool>) = (vec![], vec![]);
    for ch in text.chars() {
        let c = ch.to_ascii_lowercase();
        let (l, soft) = match c {
            '0' => ('o', true),
            '1' | '!' => ('i', true),
            '3' => ('e', true),
            '4' | '@' => ('a', true),
            '5' | '$' => ('s', true),
            '7' | '+' => ('t', true),
            c => (c, false),
        };
        if l.is_ascii_lowercase() {
            cur.0.push(l);
            cur.1.push(soft);
        } else if !cur.0.is_empty() {
            runs.push(std::mem::take(&mut cur));
        }
    }
    if !cur.0.is_empty() {
        runs.push(cur);
    }
    // (runs of 3 or more of a letter cut to 2)
    let squeeze = |r: (Vec<char>, Vec<bool>)| {
        let mut o: (Vec<char>, Vec<bool>) = (vec![], vec![]);
        for (k, &l) in r.0.iter().enumerate() {
            let n = o.0.len();
            if n >= 2 && o.0[n - 1] == l && o.0[n - 2] == l {
                continue;
            }
            o.0.push(l);
            o.1.push(r.1[k]);
        }
        o
    };
    // (single letters typed apart joined: "k y s")
    let mut joined: Vec<(Vec<char>, Vec<bool>)> = vec![];
    let mut single: Option<(Vec<char>, Vec<bool>)> = None;
    for r in runs.into_iter().map(squeeze) {
        if r.0.len() == 1 {
            let s = single.get_or_insert((vec![], vec![]));
            s.0.push(r.0[0]);
            s.1.push(r.1[0]);
            continue;
        }
        if let Some(s) = single.take() {
            joined.push(squeeze(s));
        }
        joined.push(r);
    }
    if let Some(s) = single.take() {
        joined.push(squeeze(s));
    }
    joined.into_iter().map(|(l, s)| (l.iter().collect(), s.iter().rev().take_while(|x| **x).count())).collect()
}
fn dedupe(w: &str) -> String {
    let mut o = String::new();
    for c in w.chars() {
        if o.chars().last() != Some(c) {
            o.push(c);
        }
    }
    o
}
fn slur_word(w: &str) -> bool {
    if w.is_empty() || SLUR_ALLOW.contains(&w) {
        return false;
    }
    let words = SLUR_WORDS.iter();
    if words.clone().any(|x| *x == w) || SLUR_INSIDE.iter().any(|i| w.contains(i)) {
        return true;
    }
    let doubled = w.as_bytes().windows(2).any(|p| p[0] == p[1]);
    doubled && words.map(|x| dedupe(x)).any(|x| x == dedupe(w))
}
/// slurs.ts blockedText (for an ASCII name)
pub(crate) fn blocked_text(text: &str) -> bool {
    let ts = tokens(text);
    for (w, soft) in &ts {
        let n = w.len();
        if (*soft > 0 && *soft < n && slur_word(&w[..n - soft])) || slur_word(w) {
            return true;
        }
    }
    SLUR_PHRASES.iter().any(|p| {
        let pw: Vec<&str> = p.split(' ').collect();
        ts.windows(pw.len()).any(|win| win.iter().zip(&pw).all(|(t, w)| t.0 == *w))
    })
}
/// names.ts cleanName: String(v ?? '') trimmed, runs of blanks as one space
fn clean_name(v: &Value) -> String {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.as_f64().map(js_num).unwrap_or_default(),
        _ => "[object Object]".into(),
    };
    s.split(|c: char| c.is_whitespace()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// host.ts guestName: "Some Ball" and a number nobody in the room has (30 random tries from 1 to 99 with the
    /// room's Math.random, then the first free one)
    pub fn guest_name(&mut self) -> String {
        let used: Vec<String> = self.players.iter().map(|p| p.name.to_lowercase()).collect();
        let free = |n: u32| !used.contains(&format!("some ball {n}"));
        for _ in 0..30 {
            let n = 1 + (self.random() * 99.0).floor() as u32;
            if free(n) {
                return format!("Some Ball {n}");
            }
        }
        let mut n = 1;
        while !free(n) {
            n += 1;
        }
        format!("Some Ball {n}")
    }
    /// the 'rename' message: a signed-in player's new display name, shown here at once
    pub(crate) fn rename(&mut self, i: usize, msg: &Value) {
        let p = &self.players[i];
        if p.ext.user_id.is_none() || p.bot.is_some() {
            return;
        }
        let pid = p.id;
        let name = clean_name(&msg["name"]);
        let want = if !name.is_empty() { name } else { p.ext.account.clone().filter(|a| !a.is_empty()).unwrap_or_else(|| p.name.clone()) };
        // (a name with a slur is refused, as on the account page)
        let bad = if Some(&want) == p.ext.account.as_ref() { None } else { display_problem(&want).or_else(|| blocked_text(&want).then_some("That name can\u{2019}t be used. Pick another.")) };
        if let Some(b) = bad {
            if !(b == STAFFY_MSG && (p.ext.admin || p.ext.staff)) {
                return self.say_to(pid, json!({ "t": "error", "msg": b }));
            }
        }
        if want == p.name {
            return;
        }
        if (self.tick as i64) - p.ext.renamed_at.map_or(-1_000_000_000, |r| r as i64) < 5 * 60 {
            return self.say_to(pid, json!({ "t": "error", "msg": "Wait a few seconds." }));
        }
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.renamed_at = Some(t);
        let was = std::mem::replace(&mut p.name, want.clone());
        self.system(&format!("{was} is now {want}."), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// the quoted strings of one list in slurs.ts (`words: [...]` and the rest)
    fn ts_list(src: &str, key: &str) -> Vec<String> {
        let at = src.find(&format!("{key}: [")).expect(key) + key.len() + 3;
        let end = at + src[at..].find(']').unwrap();
        src[at..end].split('\'').skip(1).step_by(2).map(String::from).collect()
    }
    #[test]
    fn slur_list_is_shared_slurs_ts() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/slurs.ts")).expect("slurs.ts");
        assert_eq!(ts_list(&src, "words"), SLUR_WORDS.to_vec());
        assert_eq!(ts_list(&src, "inside"), SLUR_INSIDE.to_vec());
        assert_eq!(ts_list(&src, "allow"), SLUR_ALLOW.to_vec());
        assert_eq!(ts_list(&src, "phrases"), SLUR_PHRASES.to_vec());
    }
    /// tools/names-dump.ts's names with the TypeScript's staffyName verdicts (TB_NAMES_DUMP=<file>; skipped without it)
    #[test]
    fn staffy_dump() {
        let Ok(path) = std::env::var("TB_NAMES_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("names");
        let (mut n, mut bad) = (0, vec![]);
        for l in text.lines() {
            let Some((name, v)) = l.rsplit_once('\t') else { continue };
            n += 1;
            if staffy_name(name) != (v == "1") {
                bad.push(name.to_string());
            }
        }
        assert!(bad.is_empty(), "{} of {n} differ: {:?}", bad.len(), &bad[..bad.len().min(10)]);
        say!("staffy names: {n} of {n} the same");
    }
    #[test]
    fn names() {
        for (n, ok) in [("Juno", true), ("a", true), ("Juno.", true), ("Juno-", false), (" Juno", false), ("Juno Mara Bobby!", false), ("ABCDEFGHIJKLMNOPQ", false), ("x_y.z-w", true)] {
            assert_eq!(display_ok(n), ok, "{n}");
        }
        assert!(guesty("Some Ball") && guesty("someball") && guesty("Some ball.x") && !guesty("someball2") && !guesty("Somebody"));
        assert!(staffy_name("Admin") && staffy_name("TagBalls Mod") && staffy_name("x_Moderator_x") && staffy_name("Adm1n") && staffy_name("OfficialStaff") && staffy_name("Deleted player"));
        assert!(!staffy_name("Modern") && !staffy_name("Admiral") && !staffy_name("Badminton") && !staffy_name("Juno"));
        // (scripts/reserved-names-test.ts's lists, e05af720's look-alikes among them)
        for n in ["Admin", "TagBalls Mod", "x_Moderator_x", "Adm1n", "OfficialStaff", "tagba11s", "TAGBALLS", "mod", "The Owner", "Support", "M0D", "Tag.Balls", "administrator9", "Mo D", "SystemBot", "TagBaIIs", "TagbaIls Team", "Adrnin", "Admln", "TBMod", "TB_Admin", "tbstaff", "Moderatar", "Tagball", "Oficial"] {
            assert!(staffy_name(n), "not refused: {n}");
        }
        for n in ["Modern", "Admiral", "Badminton", "Van", "Moddy", "Stafford", "Systematic", "Owners Club", "Tag", "Balls", "Dev", "Supporter", "Lily", "Milan", "Bill", "Darnell", "Morning", "Turnip", "Ballistic", "Modeler", "Develops", "Officer", "Kirin", "Moderate", "Tbone", "Team"] {
            assert!(!staffy_name(n), "refused: {n}");
        }
        assert!(!blocked_text("k y s") && !blocked_text("kys") && blocked_text("n1gger") && blocked_text("fag1") && blocked_text("xniggerx") && blocked_text("retaaarded"));
        assert!(!blocked_text("spice") && !blocked_text("snigger") && !blocked_text("Juno") && !blocked_text("class"));
    }
}
