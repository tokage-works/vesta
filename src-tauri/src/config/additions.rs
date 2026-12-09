//! Items of the default usr/*.xml that the user's files lack (added by an update after the
//! files were written): finding them, and putting the chosen ones into the user's files.
//! Spec: docs/spec/config.md「既定の設定に増えた項目」

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde::Serialize;

use super::xml::{self, Node};

/// The six files and their defaults.
const FILES: [(&str, &str); 6] = [
    ("menu.xml", super::MENU_XML),
    ("tool.xml", super::TOOL_XML),
    ("status.xml", super::STATUS_XML),
    ("link.xml", super::LINK_XML),
    ("keyboard-form.xml", super::KEYBOARD_FORM_XML),
    ("keyboard-folder.xml", super::KEYBOARD_FOLDER_XML),
];

/// The default items already offered, by file (`var/defaults-seen.json`).
pub type Seen = BTreeMap<String, Vec<String>>;

/// A default item the user's file lacks, as the dialog shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Addition {
    /// `<file>|<item>`, to choose it with.
    pub id: String,
    pub file: String,
    pub label: String,
    /// False when there is no place to put it: it can only be added by hand.
    pub placeable: bool,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddResult {
    pub added: usize,
    /// Files that could not be written, with why.
    pub failed: Vec<String>,
}

/// Text to put at a byte offset of the user's file.
#[derive(Debug, Clone, PartialEq)]
struct Insertion {
    pos: usize,
    text: String,
}

/// One item of a default file the user's file lacks.
#[derive(Debug)]
struct Unit {
    id: String,
    /// What it is told apart by (several for a whole submenu).
    keys: Vec<String>,
    label: String,
    place: Option<Insertion>,
}

fn is_keyboard(file: &str) -> bool {
    file.starts_with("keyboard")
}

fn attr<'a>(n: &'a Node, key: &str) -> Option<&'a str> {
    n.attr(key).map(str::trim).filter(|v| !v.is_empty())
}

fn has_menus(n: &Node) -> bool {
    n.children.iter().any(|c| c.name == "menu")
}

/// What an item does: its command, folder or program.
fn target(n: &Node) -> Option<String> {
    if let Some(c) = attr(n, "command") {
        return Some(format!("command:{c}"));
    }
    if let Some(v) = attr(n, "navigate") {
        return Some(format!("navigate:{v}"));
    }
    if let Some(v) = attr(n, "path") {
        return Some(format!("path:{v}"));
    }
    attr(n, "execute").map(|v| format!("execute:{v}|{}", attr(n, "args").unwrap_or("")))
}

/// A menu item that does something (not a separator, not a submenu).
fn menu_key(n: &Node) -> Option<String> {
    if n.name != "menu" || has_menus(n) {
        return None;
    }
    target(n)
}

fn norm_mods(m: &str) -> String {
    let up = m.to_ascii_uppercase();
    "CSAW".chars().filter(|c| up.contains(*c)).collect()
}

fn norm_key(k: &str) -> String {
    let k = k.trim().to_lowercase();
    let alias = match k.as_str() {
        "left" => "←",
        "up" => "↑",
        "right" => "→",
        "down" => "↓",
        "enter" => "return",
        "esc" => "escape",
        "del" => "delete",
        "bs" => "backspace",
        "pgup" => "pageup",
        "pgdn" => "pagedown",
        _ => return k,
    };
    alias.to_string()
}

/// A key binding: the keys and what they do (a popup menu when it has items).
fn bind_key(n: &Node) -> Option<String> {
    if n.name != "bind" {
        return None;
    }
    let key = norm_key(n.attr("key")?);
    let what = if has_menus(n) { "popup".to_string() } else { target(n)? };
    Some(format!(
        "bind:{}+{key}:{what}",
        norm_mods(n.attr("modifier").unwrap_or(""))
    ))
}

/// "(_N)" and "_" (access keys) taken out of a menu text.
fn plain_text(text: &str) -> String {
    let c: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] == '(' && c.get(i + 1) == Some(&'_') && c.get(i + 3) == Some(&')') {
            i += 4;
        } else {
            if c[i] != '_' {
                out.push(c[i]);
            }
            i += 1;
        }
    }
    out.trim().to_string()
}

/// A `target` without its kind, for a label.
fn what(target: &str) -> String {
    target
        .split_once(':')
        .map_or(target, |(_, v)| v)
        .trim_end_matches('|')
        .to_string()
}

fn bind_label(n: &Node) -> String {
    let mods = norm_mods(n.attr("modifier").unwrap_or(""));
    let mut keys: Vec<String> = mods
        .chars()
        .map(|c| {
            match c {
                'C' => "Ctrl",
                'S' => "Shift",
                'A' => "Alt",
                _ => "Win",
            }
            .to_string()
        })
        .collect();
    let key = norm_key(n.attr("key").unwrap_or(""));
    let mut chars = key.chars();
    keys.push(match (chars.next(), chars.next()) {
        (Some(c), None) => c.to_uppercase().to_string(),
        _ => {
            let mut k = key.clone();
            if let Some(f) = k.get_mut(0..1) {
                f.make_ascii_uppercase();
            }
            k
        }
    });
    let does = if has_menus(n) {
        "メニュー".to_string()
    } else {
        target(n).map(|t| what(&t)).unwrap_or_default()
    };
    format!("{}：{does}", keys.join("+"))
}

/// The whitespace before `pos` on its line, or "" when something else stands there.
fn indent_at(text: &str, pos: usize) -> &str {
    let ls = text[..pos].rfind('\n').map_or(0, |i| i + 1);
    let lead = &text[ls..pos];
    if lead.chars().all(|c| c == ' ' || c == '\t') {
        lead
    } else {
        ""
    }
}

/// The default element `n`, its lines after the first moved to `indent`.
fn element_text(dtext: &str, n: &Node, indent: &str) -> String {
    let own = indent_at(dtext, n.start);
    let raw = dtext[n.start..n.end].replace("\r\n", "\n");
    let mut lines = raw.split('\n');
    let mut out = lines.next().unwrap_or("").to_string();
    for line in lines {
        out.push('\n');
        out.push_str(indent);
        out.push_str(line.strip_prefix(own).unwrap_or(line));
    }
    out
}

/// The line break the user's file uses.
fn newline(utext: &str) -> &'static str {
    if utext.contains("\r\n") { "\r\n" } else { "\n" }
}

/// Every item key under `n` (itself included).
fn keys_under(n: &Node, key_of: fn(&Node) -> Option<String>, out: &mut Vec<String>) {
    if let Some(k) = key_of(n) {
        out.push(k);
    }
    for c in &n.children {
        keys_under(c, key_of, out);
    }
}

/// Where each item of the user's file is, by key (the first, when one is there twice).
fn user_items(n: &Node, key_of: fn(&Node) -> Option<String>, out: &mut HashMap<String, (usize, usize)>) {
    if let Some(k) = key_of(n) {
        out.entry(k).or_insert((n.start, n.end));
    }
    for c in &n.children {
        user_items(c, key_of, out);
    }
}

struct Walk<'a> {
    user: HashMap<String, (usize, usize)>,
    uroot: &'a Node,
    utext: &'a str,
    dtext: &'a str,
    out: Vec<Unit>,
}

impl Walk<'_> {
    /// Where to put default item `siblings[i]` in the user's file: after the nearest item before it
    /// that the user has, else before the nearest one after it, else (top level only) at the end.
    fn place(
        &self,
        siblings: &[Node],
        i: usize,
        key_of: fn(&Node) -> Option<String>,
        nested: bool,
    ) -> Option<Insertion> {
        let (user, uroot, utext, dtext) = (&self.user, self.uroot, self.utext, self.dtext);
        let nl = newline(utext);
        let elem = |indent: &str| element_text(dtext, &siblings[i], indent).replace('\n', nl);
        for s in siblings[..i].iter().rev() {
            if let Some(&(start, end)) = key_of(s).and_then(|k| user.get(&k)) {
                let indent = indent_at(utext, start);
                return Some(Insertion {
                    pos: end,
                    text: format!("{nl}{indent}{}", elem(indent)),
                });
            }
        }
        for s in &siblings[i + 1..] {
            if let Some(&(start, _)) = key_of(s).and_then(|k| user.get(&k)) {
                let indent = indent_at(utext, start);
                return Some(Insertion {
                    pos: start,
                    text: format!("{}{nl}{indent}", elem(indent)),
                });
            }
        }
        if nested || uroot.inner_end == uroot.end {
            return None;
        }
        let indent = uroot
            .children
            .last()
            .map_or("  ", |c| indent_at(utext, c.start))
            .to_string();
        let indent = if indent.is_empty() { "  ".to_string() } else { indent };
        let pos = uroot.inner_end;
        let ls = utext[..pos].rfind('\n').map_or(0, |i| i + 1);
        Some(if utext[ls..pos].chars().all(|c| c == ' ' || c == '\t') {
            Insertion {
                pos: ls,
                text: format!("{indent}{}{nl}", elem(&indent)),
            }
        } else {
            Insertion {
                pos,
                text: format!("{nl}{indent}{}{nl}", elem(&indent)),
            }
        })
    }

    fn menus(&mut self, siblings: &[Node], nested: bool, path: &[String]) {
        for (i, n) in siblings.iter().enumerate() {
            if n.name != "menu" {
                continue;
            }
            let text = n.attr("text").map(plain_text).unwrap_or_default();
            if let Some(k) = menu_key(n) {
                if self.user.contains_key(&k) {
                    continue;
                }
                let name = if text.is_empty() { what(&k) } else { text };
                self.out.push(Unit {
                    id: k.clone(),
                    keys: vec![k],
                    label: [path, &[name]].concat().join(" › "),
                    place: self.place(siblings, i, menu_key, nested),
                });
            } else if has_menus(n) {
                let mut keys = Vec::new();
                keys_under(n, menu_key, &mut keys);
                if keys.is_empty() {
                    continue;
                }
                let inner = [path, std::slice::from_ref(&text)].concat();
                if keys.iter().any(|k| self.user.contains_key(k)) {
                    self.menus(&n.children, true, &inner);
                } else {
                    self.out.push(Unit {
                        id: format!("group:{}", keys.join(",")),
                        keys,
                        label: format!("{}（サブメニュー）", inner.join(" › ")),
                        place: self.place(siblings, i, menu_key, nested),
                    });
                }
            }
        }
    }

    fn binds(&mut self, siblings: &[Node]) {
        for (i, n) in siblings.iter().enumerate() {
            let Some(k) = bind_key(n) else { continue };
            if self.user.contains_key(&k) {
                continue;
            }
            self.out.push(Unit {
                id: k.clone(),
                keys: vec![k],
                label: bind_label(n),
                place: self.place(siblings, i, bind_key, false),
            });
        }
    }
}

/// The items of default `dtext` that `utext` (the user's file) lacks.
fn units(file: &str, dtext: &str, utext: &str) -> Result<Vec<Unit>, String> {
    let droot = xml::parse_tree(dtext)?;
    let uroot = xml::parse_tree(utext)?;
    let keyboard = is_keyboard(file);
    let expected = if keyboard { "keyboard" } else { "menu" };
    if uroot.name != expected {
        return Err(format!("root element is <{}>", uroot.name));
    }
    let mut user = HashMap::new();
    user_items(&uroot, if keyboard { bind_key } else { menu_key }, &mut user);
    let mut walk = Walk {
        user,
        uroot: &uroot,
        utext,
        dtext,
        out: Vec::new(),
    };
    if keyboard {
        walk.binds(&droot.children);
    } else {
        walk.menus(&droot.children, false, &[]);
    }
    Ok(walk.out)
}

/// `utext` with the insertions made (those at the same place in the order given).
fn apply(utext: &str, mut ins: Vec<Insertion>) -> String {
    ins.sort_by_key(|i| i.pos); // stable: keeps the order of the default file
    let mut out = String::with_capacity(utext.len() + ins.iter().map(|i| i.text.len()).sum::<usize>());
    let mut at = 0;
    for i in ins {
        out.push_str(&utext[at..i.pos]);
        out.push_str(&i.text);
        at = i.pos;
    }
    out.push_str(&utext[at..]);
    out
}

fn read_user(usr: &Path, file: &str) -> Option<(Vec<u8>, String, xml::Encoding)> {
    let bytes = fs::read(usr.join(file)).ok()?;
    let (text, enc) = xml::decode_as(&bytes);
    Some((bytes, text, enc))
}

/// The default items the user's files lack. With `seen`, only those not offered before.
/// Files that are missing or cannot be read are left out.
pub fn list_additions(usr: &Path, seen: Option<&Seen>) -> Vec<Addition> {
    let mut out = Vec::new();
    for (file, dtext) in FILES {
        let Some((_, utext, _)) = read_user(usr, file) else {
            continue;
        };
        let Ok(units) = units(file, dtext, &utext) else {
            continue;
        };
        let known: HashSet<&String> = seen.and_then(|s| s.get(file)).into_iter().flatten().collect();
        for u in units {
            if seen.is_some() && u.keys.iter().all(|k| known.contains(k)) {
                continue;
            }
            out.push(Addition {
                id: format!("{file}|{}", u.id),
                file: file.to_string(),
                label: u.label,
                placeable: u.place.is_some(),
            });
        }
    }
    out
}

/// `seen` with every item of the default files added.
pub fn mark_seen(seen: Option<Seen>) -> Seen {
    let mut seen = seen.unwrap_or_default();
    for (file, dtext) in FILES {
        let Ok(root) = xml::parse_tree(dtext) else { continue };
        let mut keys = Vec::new();
        keys_under(&root, if is_keyboard(file) { bind_key } else { menu_key }, &mut keys);
        let list = seen.entry(file.to_string()).or_default();
        for k in keys {
            if !list.contains(&k) {
                list.push(k);
            }
        }
    }
    seen
}

/// Puts the chosen items (`Addition::id`) into the user's files. Each file changed is kept as
/// `<file>.bak` first.
pub fn add_chosen(usr: &Path, chosen: &[String]) -> AddResult {
    let mut result = AddResult::default();
    for (file, dtext) in FILES {
        let ids: HashSet<&str> = chosen
            .iter()
            .filter_map(|c| c.split_once('|'))
            .filter(|(f, _)| *f == file)
            .map(|(_, id)| id)
            .collect();
        if ids.is_empty() {
            continue;
        }
        let Some((bytes, utext, enc)) = read_user(usr, file) else {
            result.failed.push(format!("{file}: 読めません"));
            continue;
        };
        let units = match units(file, dtext, &utext) {
            Ok(u) => u,
            Err(e) => {
                result.failed.push(format!("{file}: {e}"));
                continue;
            }
        };
        let ins: Vec<Insertion> = units
            .into_iter()
            .filter(|u| ids.contains(u.id.as_str()))
            .filter_map(|u| u.place)
            .collect();
        if ins.is_empty() {
            continue;
        }
        let count = ins.len();
        let Some(new_bytes) = xml::encode(&apply(&utext, ins), enc) else {
            result
                .failed
                .push(format!("{file}: Shift_JIS で書けない文字があります"));
            continue;
        };
        let written = fs::write(usr.join(format!("{file}.bak")), &bytes)
            .and_then(|()| crate::store::replace_file(&usr.join(file), &new_bytes));
        match written {
            Ok(()) => result.added += count,
            Err(e) => result.failed.push(format!("{file}: {e}")),
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEYS_DEFAULT: &str = "<keyboard>\n  <bind modifier=\"A\" key=\"↑\" command=\"Current.Go.Up\"/>\n  <!-- dates -->\n  <bind modifier=\"C\" key=\";\" command=\"Text.Date\"/>\n  <bind modifier=\"A\" key=\"↑\" command=\"Text.Date.Next\"/>\n  <bind modifier=\"SC\" key=\"C\">\n    <menu text=\"_P : パス\" command=\"Current.Copy.Path\"/>\n  </bind>\n</keyboard>\n";

    fn ids(file: &str, d: &str, u: &str) -> Vec<String> {
        units(file, d, u).unwrap().into_iter().map(|u| u.id).collect()
    }

    fn add_all(file: &str, d: &str, u: &str) -> String {
        apply(
            u,
            units(file, d, u).unwrap().into_iter().filter_map(|u| u.place).collect(),
        )
    }

    #[test]
    fn keys_are_told_apart_by_keys_and_command() {
        let user = "<keyboard>\n  <bind modifier=\"a\" key=\"up\" command=\"Current.Go.Up\"/>\n  <bind modifier=\"CS\" key=\"c\"><menu text=\"x\" command=\"Y\"/></bind>\n</keyboard>";
        assert_eq!(
            ids("keyboard-form.xml", KEYS_DEFAULT, user),
            vec!["bind:C+;:command:Text.Date", "bind:A+↑:command:Text.Date.Next"]
        );
    }

    #[test]
    fn keys_go_after_the_one_before_them_with_its_indent() {
        let user = "<keyboard>\r\n    <bind modifier=\"A\" key=\"↑\" command=\"Current.Go.Up\"/>\r\n    <bind key=\"F5\" command=\"Current.Refresh\"/>\r\n</keyboard>\r\n";
        let d = "<keyboard>\n  <bind modifier=\"A\" key=\"↑\" command=\"Current.Go.Up\"/>\n  <bind modifier=\"C\" key=\";\" command=\"Text.Date\"/>\n  <bind modifier=\"A\" key=\"↑\" command=\"Text.Date.Next\"/>\n</keyboard>\n";
        assert_eq!(
            add_all("keyboard-form.xml", d, user),
            "<keyboard>\r\n    <bind modifier=\"A\" key=\"↑\" command=\"Current.Go.Up\"/>\r\n    <bind modifier=\"C\" key=\";\" command=\"Text.Date\"/>\r\n    <bind modifier=\"A\" key=\"↑\" command=\"Text.Date.Next\"/>\r\n    <bind key=\"F5\" command=\"Current.Refresh\"/>\r\n</keyboard>\r\n"
        );
    }

    #[test]
    fn with_nothing_to_follow_a_key_goes_last() {
        let user = "<keyboard>\n  <bind key=\"F5\" command=\"Current.Refresh\"/>\n</keyboard>\n";
        let out = add_all("keyboard-form.xml", KEYS_DEFAULT, user);
        assert!(out.ends_with(
            "  <bind key=\"F5\" command=\"Current.Refresh\"/>\n  <bind modifier=\"A\" key=\"↑\" command=\"Current.Go.Up\"/>\n  <bind modifier=\"C\" key=\";\" command=\"Text.Date\"/>\n  <bind modifier=\"A\" key=\"↑\" command=\"Text.Date.Next\"/>\n  <bind modifier=\"SC\" key=\"C\">\n    <menu text=\"_P : パス\" command=\"Current.Copy.Path\"/>\n  </bind>\n</keyboard>\n"
        ), "{out}");
        assert!(xml::parse_tree(&out).is_ok());
    }

    const MENU_DEFAULT: &str = "<menu>\n  <menu text=\"ファイル(_F)\">\n    <menu text=\"新しいフォルダー(_N)...\" command=\"Current.NewFolder\"/>\n    <menu/>\n    <menu text=\"終了(_X)\" command=\"System.Exit\"/>\n  </menu>\n  <menu text=\"ツール(_O)\">\n    <menu text=\"読み直す(_R)\" command=\"Option.Reload\"/>\n    <menu text=\"比べる(_D)...\" command=\"Option.CheckDefaults\"/>\n    <menu text=\"サブ\">\n      <menu text=\"A\" command=\"A\"/>\n      <menu text=\"B\" command=\"B\"/>\n    </menu>\n  </menu>\n</menu>\n";

    #[test]
    fn menu_items_are_found_anywhere_and_by_what_they_do() {
        // The user moved Exit and renamed Reload; the submenu is missing as a whole.
        let user = "<menu>\n  <menu text=\"File\">\n    <menu text=\"Reload\" command=\"Option.Reload\"/>\n  </menu>\n  <menu text=\"Etc\">\n    <menu text=\"Bye\" command=\"System.Exit\"/>\n  </menu>\n</menu>\n";
        let u = units("menu.xml", MENU_DEFAULT, user).unwrap();
        let got: Vec<(&str, &str, bool)> = u
            .iter()
            .map(|u| (u.id.as_str(), u.label.as_str(), u.place.is_some()))
            .collect();
        assert_eq!(
            got,
            vec![
                ("command:Current.NewFolder", "ファイル › 新しいフォルダー...", true),
                ("command:Option.CheckDefaults", "ツール › 比べる...", true),
                ("group:command:A,command:B", "ツール › サブ（サブメニュー）", true),
            ]
        );
        let out = add_all("menu.xml", MENU_DEFAULT, user);
        assert_eq!(
            out,
            "<menu>\n  <menu text=\"File\">\n    <menu text=\"Reload\" command=\"Option.Reload\"/>\n    <menu text=\"比べる(_D)...\" command=\"Option.CheckDefaults\"/>\n    <menu text=\"サブ\">\n      <menu text=\"A\" command=\"A\"/>\n      <menu text=\"B\" command=\"B\"/>\n    </menu>\n  </menu>\n  <menu text=\"Etc\">\n    <menu text=\"新しいフォルダー(_N)...\" command=\"Current.NewFolder\"/>\n    <menu text=\"Bye\" command=\"System.Exit\"/>\n  </menu>\n</menu>\n"
        );
    }

    #[test]
    fn an_item_in_a_submenu_with_no_neighbour_cannot_be_placed() {
        let d = "<menu>\n  <menu text=\"T\">\n    <menu text=\"A\" command=\"A\"/>\n    <menu text=\"S\">\n      <menu text=\"B\" command=\"B\"/>\n      <menu text=\"C\" command=\"C\"/>\n    </menu>\n  </menu>\n</menu>";
        // B is there but not as C's neighbour's... C's only neighbour is B, which the user has: placeable.
        let user =
            "<menu><menu text=\"X\"><menu text=\"B\" command=\"B\"/></menu><menu text=\"A\" command=\"A\"/></menu>";
        let u = units("menu.xml", d, user).unwrap();
        assert_eq!(u.len(), 1);
        assert!(u[0].place.is_some());
        // A's neighbours are a submenu only: no place inside T.
        let user =
            "<menu><menu text=\"X\"><menu text=\"B\" command=\"B\"/><menu text=\"C\" command=\"C\"/></menu></menu>";
        let u = units("menu.xml", d, user).unwrap();
        assert_eq!(
            u.iter().map(|u| (u.id.as_str(), u.place.is_some())).collect::<Vec<_>>(),
            vec![("command:A", false)]
        );
    }

    #[test]
    fn separators_and_empty_submenus_are_not_items() {
        let d = "<menu><menu/><menu text=\"S\"><menu/></menu><menu text=\"A\" command=\"A\"/></menu>";
        let user = "<menu><menu text=\"A\" command=\"A\"/></menu>";
        assert!(ids("tool.xml", d, user).is_empty());
    }

    #[test]
    fn labels() {
        assert_eq!(plain_text("新しいフォルダー(_N)..."), "新しいフォルダー...");
        assert_eq!(plain_text("_P : パス"), "P : パス");
        let root = xml::parse_tree(KEYS_DEFAULT).unwrap();
        let labels: Vec<String> = root.children.iter().map(bind_label).collect();
        assert_eq!(
            labels,
            vec![
                "Alt+↑：Current.Go.Up",
                "Ctrl+;：Text.Date",
                "Alt+↑：Text.Date.Next",
                "Ctrl+Shift+C：メニュー"
            ]
        );
        let exe = xml::parse_tree("<bind modifier=\"C\" key=\"escape\" execute=\"a.exe\"/>").unwrap();
        assert_eq!(bind_label(&exe), "Ctrl+Escape：a.exe");
    }

    #[test]
    fn seen_items_are_not_offered_again() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("keyboard-form.xml"), "<keyboard>\n</keyboard>\n").unwrap();
        let all = list_additions(dir.path(), None);
        assert!(!all.is_empty());
        assert!(all.iter().all(|a| a.file == "keyboard-form.xml" && a.placeable));
        // No record yet: everything missing is offered.
        assert_eq!(list_additions(dir.path(), Some(&Seen::new())), all);
        let seen = mark_seen(None);
        assert!(list_additions(dir.path(), Some(&seen)).is_empty());
        assert_eq!(list_additions(dir.path(), None), all);
        assert_eq!(mark_seen(Some(seen.clone())), seen);
    }

    #[test]
    fn the_default_files_lack_nothing() {
        let dir = tempfile::tempdir().unwrap();
        super::super::load(dir.path());
        assert!(list_additions(dir.path(), None).is_empty());
    }

    #[test]
    fn chosen_items_are_added_and_the_old_file_kept() {
        let dir = tempfile::tempdir().unwrap();
        let old = "<?xml version=\"1.0\" encoding=\"Shift_JIS\"?>\n<!-- キー -->\n<keyboard>\n  <bind key=\"F5\" command=\"Current.Refresh\"/>\n</keyboard>\n";
        let (sjis, _, _) = encoding_rs::SHIFT_JIS.encode(old);
        fs::write(dir.path().join("keyboard-form.xml"), &sjis).unwrap();
        let list = list_additions(dir.path(), None);
        let first = list[0].id.clone();
        let r = add_chosen(
            dir.path(),
            &[first, "keyboard-form.xml|bind:C+x:command:Nothing".into()],
        );
        assert_eq!((r.added, r.failed.len()), (1, 0), "{:?}", r.failed);
        assert_eq!(
            fs::read(dir.path().join("keyboard-form.xml.bak")).unwrap(),
            sjis.to_vec()
        );
        let now = fs::read(dir.path().join("keyboard-form.xml")).unwrap();
        let (text, enc) = xml::decode_as(&now);
        assert_eq!(enc, xml::Encoding::ShiftJis);
        assert_eq!(list_additions(dir.path(), None).len(), list.len() - 1);
        assert!(text.starts_with("<?xml") && text.contains("<bind key=\"F5\" command=\"Current.Refresh\"/>"));
        assert!(xml::parse_tree(&text).is_ok());
    }

    /// Lists what a real usr/ folder lacks: set VESTA_TEST_USR and run with --ignored --nocapture.
    #[test]
    #[ignore]
    fn real_user_additions() {
        let Ok(dir) = std::env::var("VESTA_TEST_USR") else {
            return;
        };
        let list = list_additions(Path::new(&dir), None);
        for a in &list {
            println!("{}	{}	{}", a.file, a.label, if a.placeable { "" } else { "(by hand)" });
        }
        // With VESTA_TEST_USR_OUT (a copy of the folder), every item is added there.
        if let Ok(out) = std::env::var("VESTA_TEST_USR_OUT") {
            let ids: Vec<String> = list.into_iter().map(|a| a.id).collect();
            println!("{:?}", add_chosen(Path::new(&out), &ids));
        }
    }

    #[test]
    fn encodings_round_trip() {
        let s = "<menu text=\"開く\"/>";
        for enc in [
            xml::Encoding::Utf8,
            xml::Encoding::Utf8Bom,
            xml::Encoding::Utf16Le,
            xml::Encoding::Utf16Be,
            xml::Encoding::ShiftJis,
        ] {
            assert_eq!(xml::decode_as(&xml::encode(s, enc).unwrap()), (s.to_string(), enc));
        }
        assert_eq!(xml::encode("😀", xml::Encoding::ShiftJis), None);
    }
}
