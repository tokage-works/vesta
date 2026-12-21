//! The undo and redo histories, and reverting their entries.
//!
//! Reverting an entry (undoing it, or redoing what was undone) does the opposite of what it
//! records, and what it did is recorded the same way: that is the entry for the other direction.
//! Undo takes from the undo history and puts the opposite on the redo history; redo the other way
//! round. So one mechanism does both.
//!
//! Reverting is in three parts: `plan` decides from what is on disk what to do, `run` does it,
//! and `settle` decides what to tell the user, what stays in the history and what goes to the
//! other one. Only `run` touches anything, so the deciding parts are tested without files.

use std::collections::VecDeque;
use std::path::Path;
use std::sync::Mutex;

use windows::core::PCWSTR;

use super::session::{Kind, NO_FLAGS, NO_SINK, run_session};
use super::{recycle, recycle_bin, rename_raw};
use crate::com::{self, Hwnd, shell_item, wide};

const HISTORY_MAX: usize = 50;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Entry {
    /// `current` is the path after renaming.
    Rename { current: String, old_name: String },
    /// `(current, original)` path pairs.
    Move { items: Vec<(String, String)> },
    /// Created items; reverting sends them to the Recycle Bin. `label` names the operation.
    Trash { paths: Vec<String>, label: &'static str },
    /// `(original path, `$R...` path of the item in the Recycle Bin)`; reverting takes them out.
    Restore {
        items: Vec<(String, String)>,
        label: &'static str,
    },
}

/// Which history an entry is taken from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Direction {
    Undo,
    Redo,
}

impl Direction {
    fn other(self) -> Self {
        match self {
            Self::Undo => Self::Redo,
            Self::Redo => Self::Undo,
        }
    }

    fn done(self, label: &str) -> String {
        match self {
            Self::Undo => format!("{label}を元に戻しました"),
            Self::Redo => format!("{label}をやり直しました"),
        }
    }

    fn partly_done(self, label: &str) -> String {
        match self {
            Self::Undo => format!("{label}を元に戻しました（戻せなかった項目があります）"),
            Self::Redo => format!("{label}をやり直しました（やり直せなかった項目があります）"),
        }
    }

    fn not_found(self) -> &'static str {
        match self {
            Self::Undo => NOT_FOUND,
            Self::Redo => REDO_NOT_FOUND,
        }
    }

    fn name_taken(self) -> &'static str {
        match self {
            Self::Undo => NAME_TAKEN,
            Self::Redo => REDO_NAME_TAKEN,
        }
    }
}

static UNDO: Mutex<VecDeque<Entry>> = Mutex::new(VecDeque::new());
static REDO: Mutex<VecDeque<Entry>> = Mutex::new(VecDeque::new());

fn stack(dir: Direction) -> &'static Mutex<VecDeque<Entry>> {
    match dir {
        Direction::Undo => &UNDO,
        Direction::Redo => &REDO,
    }
}

/// The undo history.
#[cfg(test)]
pub(super) fn history() -> &'static Mutex<VecDeque<Entry>> {
    &UNDO
}

/// The redo history.
#[cfg(test)]
pub(super) fn redo_history() -> &'static Mutex<VecDeque<Entry>> {
    &REDO
}

fn push(dir: Direction, entry: Entry) {
    let mut h = com::lock(stack(dir));
    h.push_back(entry);
    while h.len() > HISTORY_MAX {
        h.pop_front();
    }
}

/// Records a new operation for undo.
pub(super) fn record(entry: Entry) {
    push(Direction::Undo, entry);
}

/// A new operation was done: what was undone before can no longer be redone on top of it.
pub(super) fn forget_redo() {
    com::lock(&REDO).clear();
}

// ---------------------------------------------------------------------------------------------
// undo and redo

/// Undoes the newest entry of the undo history. `None` when it is empty.
pub(crate) fn undo_sync(owner: Hwnd, silent: bool) -> Result<Option<String>, String> {
    revert_sync(Direction::Undo, owner, silent)
}

/// Redoes the newest entry of the redo history (the last thing undone). `None` when it is empty.
pub(crate) fn redo_sync(owner: Hwnd, silent: bool) -> Result<Option<String>, String> {
    revert_sync(Direction::Redo, owner, silent)
}

fn revert_sync(dir: Direction, owner: Hwnd, silent: bool) -> Result<Option<String>, String> {
    let entry = com::lock(stack(dir)).pop_back();
    let Some(entry) = entry else { return Ok(None) };
    let Reverted {
        message,
        left,
        opposite,
    } = revert(entry, dir, owner, silent);
    // What could not be reverted but is still there goes back, so the next try takes it again
    // instead of silently moving on to the operation before it.
    if let Some(left) = left {
        push(dir, left);
    }
    if let Some(opposite) = opposite {
        push(dir.other(), opposite);
    }
    message.map(Some)
}

pub(super) const NOT_FOUND: &str = "元に戻す対象の項目が見つかりません";
pub(super) const NAME_TAKEN: &str = "元の場所に同じ名前の項目があるため、戻せません";
pub(super) const REDO_NOT_FOUND: &str = "やり直す対象の項目が見つかりません";
pub(super) const REDO_NAME_TAKEN: &str = "行き先に同じ名前の項目があるため、やり直せません";

pub(super) fn exists(path: &str) -> bool {
    Path::new(path).exists()
}

/// What reverting an entry gives.
#[derive(Debug, PartialEq)]
struct Reverted {
    /// The message for the user, or the error.
    message: Result<String, String>,
    /// The part of the entry that was not reverted and still can be (stays in its history).
    left: Option<Entry>,
    /// What was done, as an entry of the other history.
    opposite: Option<Entry>,
}

fn revert(entry: Entry, dir: Direction, owner: Hwnd, silent: bool) -> Reverted {
    match plan(entry, dir, exists) {
        Plan::Refuse { error, keep } => Reverted {
            message: Err(error.into()),
            left: keep,
            opposite: None,
        },
        Plan::Run(step) => {
            let done = run(&step, owner, silent);
            settle(step, dir, done, exists)
        }
        Plan::Restore { items, label } => {
            let results = recycle_bin::restore(&items, owner, silent);
            settle_restore(items, label, dir, results, exists)
        }
    }
}

/// What reverting an entry comes to, given what is on disk now.
#[derive(Debug, PartialEq)]
enum Plan {
    /// Nothing can be done: the error to report, and what stays in the history.
    Refuse { error: &'static str, keep: Option<Entry> },
    /// One file operation.
    Run(Step),
    /// Items to take out of the Recycle Bin, each with its own result.
    Restore {
        items: Vec<(String, String)>,
        label: &'static str,
    },
}

/// One file operation that reverts an entry.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Rename {
        current: String,
        old_name: String,
    },
    /// `free` are moved back. `blocked` have something at their original place now: they stay
    /// where they are, and in the history.
    Move {
        free: Vec<(String, String)>,
        blocked: Vec<(String, String)>,
    },
    Trash {
        paths: Vec<String>,
        label: &'static str,
    },
}

fn plan(entry: Entry, dir: Direction, exists: impl Fn(&str) -> bool) -> Plan {
    match entry {
        Entry::Rename { current, old_name } => {
            if !exists(&current) {
                return Plan::Refuse {
                    error: dir.not_found(),
                    keep: None,
                };
            }
            Plan::Run(Step::Rename { current, old_name })
        }
        Entry::Move { items } => {
            // Never replaces what is at the original place now, like undoing a delete.
            let present: Vec<(String, String)> = items.into_iter().filter(|(c, _)| exists(c)).collect();
            let (blocked, free): (Vec<_>, Vec<_>) = present.into_iter().partition(|(_, o)| exists(o));
            if free.is_empty() {
                let error = if blocked.is_empty() {
                    dir.not_found()
                } else {
                    dir.name_taken()
                };
                let keep = (!blocked.is_empty()).then_some(Entry::Move { items: blocked });
                return Plan::Refuse { error, keep };
            }
            Plan::Run(Step::Move { free, blocked })
        }
        Entry::Trash { paths, label } => {
            let existing: Vec<String> = paths.into_iter().filter(|p| exists(p)).collect();
            if existing.is_empty() {
                return Plan::Refuse {
                    error: dir.not_found(),
                    keep: None,
                };
            }
            Plan::Run(Step::Trash { paths: existing, label })
        }
        // Whether an item can go back is looked at when it is its turn (`recycle_bin::restore`).
        Entry::Restore { items, label } => Plan::Restore { items, label },
    }
}

/// Runs `step`. Returns the `(original path, `$R...` path)` of the items it sent to the Recycle
/// Bin (only a `Trash` step sends any).
fn run(step: &Step, owner: Hwnd, silent: bool) -> Result<Vec<(String, String)>, String> {
    match step {
        Step::Rename { current, old_name } => rename_raw(current, old_name, owner, silent)
            .and_then(|out| out.require_some())
            .map(|()| Vec::new()),
        Step::Move { free, .. } => run_session(owner, NO_FLAGS, silent, |op| unsafe {
            for (current, original) in free {
                let o = Path::new(original);
                let (Some(parent), Some(name)) = (o.parent().and_then(|p| p.to_str()), o.file_name()) else {
                    continue;
                };
                let item = shell_item(current)?;
                let dest = shell_item(parent)?;
                let nw = wide(&name.to_string_lossy());
                op.MoveItem(&item, &dest, PCWSTR(nw.as_ptr()), NO_SINK)?;
            }
            Ok(())
        })
        .and_then(|out| out.require_some())
        .map(|()| Vec::new()),
        Step::Trash { paths, .. } => {
            let out = recycle(paths, owner, silent)?;
            out.require_some()?;
            Ok(out
                .ok_events(Kind::Delete)
                .filter_map(|e| e.created.clone().map(|c| (e.source.clone(), c)))
                .collect())
        }
    }
}

/// After `step` ran with the result `done`: the message, what is left to revert, and what was
/// done (for the other history).
fn settle(
    step: Step,
    dir: Direction,
    done: Result<Vec<(String, String)>, String>,
    exists: impl Fn(&str) -> bool,
) -> Reverted {
    match step {
        Step::Rename { current, old_name } => {
            let path = Path::new(&current);
            let renamed = path.with_file_name(&old_name).to_string_lossy().into_owned();
            let opposite = match (&done, path.file_name()) {
                (Ok(_), Some(name)) if exists(&renamed) => Some(Entry::Rename {
                    current: renamed,
                    old_name: name.to_string_lossy().into_owned(),
                }),
                _ => None,
            };
            // (Not just "still there": after reverting a change of case, `current` still matches.)
            let left = (done.is_err() && exists(&current)).then_some(Entry::Rename { current, old_name });
            Reverted {
                message: done.map(|_| dir.done("名前の変更")),
                left,
                opposite,
            }
        }
        Step::Move { free, blocked } => {
            // Moved: gone from where it was, and at the place it went back to.
            let moved: Vec<(String, String)> = free
                .iter()
                .filter(|(c, o)| !exists(c) && exists(o))
                .map(|(c, o)| (o.clone(), c.clone()))
                .collect();
            let left: Vec<_> = free.into_iter().chain(blocked).filter(|(c, _)| exists(c)).collect();
            let message = match done {
                Ok(_) if left.is_empty() => Ok(dir.done("移動")),
                Ok(_) => Ok(dir.partly_done("移動")),
                Err(e) => Err(e),
            };
            Reverted {
                message,
                left: (!left.is_empty()).then_some(Entry::Move { items: left }),
                opposite: (!moved.is_empty()).then_some(Entry::Move { items: moved }),
            }
        }
        Step::Trash { paths, label } => {
            let recycled: Vec<(String, String)> = match &done {
                Ok(recycled) => recycled.iter().filter(|(o, _)| !exists(o)).cloned().collect(),
                Err(_) => Vec::new(),
            };
            let left: Vec<String> = paths.into_iter().filter(|p| exists(p)).collect();
            Reverted {
                message: done.map(|_| dir.done(label)),
                left: (!left.is_empty()).then_some(Entry::Trash { paths: left, label }),
                opposite: (!recycled.is_empty()).then_some(Entry::Restore { items: recycled, label }),
            }
        }
    }
}

/// After restoring `items` with `results` (one for each, in order): the message, what is left
/// to revert (the items that failed and are still in the Recycle Bin), and what was restored.
fn settle_restore(
    items: Vec<(String, String)>,
    label: &'static str,
    dir: Direction,
    results: Vec<Result<(), String>>,
    exists: impl Fn(&str) -> bool,
) -> Reverted {
    let mut errors = Vec::new();
    let mut left = Vec::new();
    let mut restored = Vec::new();
    for ((original, bin_path), result) in items.into_iter().zip(results) {
        match result {
            Ok(()) => restored.push(original),
            Err(e) => {
                errors.push(format!("{original}: {e}"));
                if exists(&bin_path) {
                    left.push((original, bin_path));
                }
            }
        }
    }
    let message = if errors.is_empty() {
        Ok(dir.done(label))
    } else {
        Err(errors.join("\n"))
    };
    Reverted {
        message,
        left: (!left.is_empty()).then_some(Entry::Restore { items: left, label }),
        opposite: (!restored.is_empty()).then_some(Entry::Trash { paths: restored, label }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Direction::{Redo, Undo};

    fn pair(a: &str, b: &str) -> (String, String) {
        (a.to_string(), b.to_string())
    }

    /// "Exists" for the paths listed.
    fn on_disk<'a>(paths: &'a [&'a str]) -> impl Fn(&str) -> bool + 'a {
        move |p| paths.contains(&p)
    }

    #[test]
    fn a_rename_is_reverted_only_while_the_item_is_there() {
        let entry = Entry::Rename {
            current: r"C:\a\new.txt".into(),
            old_name: "old.txt".into(),
        };
        assert_eq!(
            plan(entry.clone(), Undo, on_disk(&[])),
            Plan::Refuse {
                error: NOT_FOUND,
                keep: None
            }
        );
        assert_eq!(
            plan(entry.clone(), Redo, on_disk(&[])),
            Plan::Refuse {
                error: REDO_NOT_FOUND,
                keep: None
            }
        );
        let step = Step::Rename {
            current: r"C:\a\new.txt".into(),
            old_name: "old.txt".into(),
        };
        assert_eq!(
            plan(entry.clone(), Undo, on_disk(&[r"C:\a\new.txt"])),
            Plan::Run(step.clone())
        );

        // Done: nothing is left, and the opposite renames it back again.
        let r = settle(step.clone(), Undo, Ok(Vec::new()), on_disk(&[r"C:\a\old.txt"]));
        assert_eq!(r.message, Ok("名前の変更を元に戻しました".to_string()));
        assert_eq!(r.left, None);
        assert_eq!(
            r.opposite,
            Some(Entry::Rename {
                current: r"C:\a\old.txt".into(),
                old_name: "new.txt".into()
            })
        );
        // A change of case only: the old path still "exists", nothing is left.
        let r = settle(
            step.clone(),
            Redo,
            Ok(Vec::new()),
            on_disk(&[r"C:\a\new.txt", r"C:\a\old.txt"]),
        );
        assert_eq!(r.message, Ok("名前の変更をやり直しました".to_string()));
        assert_eq!(r.left, None);
        // Failed and still there: stays in the history. Failed and gone: dropped.
        let r = settle(step.clone(), Undo, Err("denied".into()), on_disk(&[r"C:\a\new.txt"]));
        assert_eq!(r.message, Err("denied".to_string()));
        assert_eq!(r.left, Some(entry));
        assert_eq!(r.opposite, None);
        assert_eq!(settle(step, Undo, Err("denied".into()), on_disk(&[])).left, None);
    }

    #[test]
    fn a_move_goes_back_only_where_the_original_place_is_free() {
        let a = pair(r"C:\dst\a.txt", r"C:\src\a.txt");
        let b = pair(r"C:\dst\b.txt", r"C:\src\b.txt");
        let gone = pair(r"C:\dst\gone.txt", r"C:\src\gone.txt");
        let entry = Entry::Move {
            items: vec![a.clone(), b.clone(), gone],
        };

        // Everything is gone from where it was moved to.
        assert_eq!(
            plan(entry.clone(), Undo, on_disk(&[])),
            Plan::Refuse {
                error: NOT_FOUND,
                keep: None
            }
        );
        // Every item still there has something at its original place: kept for another try.
        let all_blocked = [a.0.as_str(), a.1.as_str()];
        assert_eq!(
            plan(entry.clone(), Undo, on_disk(&all_blocked)),
            Plan::Refuse {
                error: NAME_TAKEN,
                keep: Some(Entry::Move { items: vec![a.clone()] })
            }
        );
        assert_eq!(
            plan(entry.clone(), Redo, on_disk(&all_blocked)),
            Plan::Refuse {
                error: REDO_NAME_TAKEN,
                keep: Some(Entry::Move { items: vec![a.clone()] })
            }
        );
        // `a` can go back, `b` cannot; what is gone is left out.
        let before = [a.0.as_str(), b.0.as_str(), b.1.as_str()];
        let step = Step::Move {
            free: vec![a.clone()],
            blocked: vec![b.clone()],
        };
        assert_eq!(plan(entry.clone(), Undo, on_disk(&before)), Plan::Run(step.clone()));

        // `a` went back, `b` is still at the destination.
        let after = [a.1.as_str(), b.0.as_str(), b.1.as_str()];
        let r = settle(step.clone(), Undo, Ok(Vec::new()), on_disk(&after));
        assert_eq!(
            r.message,
            Ok("移動を元に戻しました（戻せなかった項目があります）".to_string())
        );
        assert_eq!(r.left, Some(Entry::Move { items: vec![b.clone()] }));
        // Redoing moves `a` to where it was moved to the first time.
        assert_eq!(
            r.opposite,
            Some(Entry::Move {
                items: vec![(a.1.clone(), a.0.clone())]
            })
        );

        // Nothing was blocked and all went back.
        let all = Step::Move {
            free: vec![a.clone(), b.clone()],
            blocked: Vec::new(),
        };
        let r = settle(
            all.clone(),
            Redo,
            Ok(Vec::new()),
            on_disk(&[a.1.as_str(), b.1.as_str()]),
        );
        assert_eq!(r.message, Ok("移動をやり直しました".to_string()));
        assert_eq!(r.left, None);

        // The operation failed: the error, and whatever is still at the destination stays.
        let r = settle(all, Undo, Err("denied".into()), on_disk(&[a.0.as_str(), b.1.as_str()]));
        assert_eq!(r.message, Err("denied".to_string()));
        assert_eq!(r.left, Some(Entry::Move { items: vec![a] }));
        // `b` went back before the failure: it can be redone.
        assert_eq!(
            r.opposite,
            Some(Entry::Move {
                items: vec![(b.1.clone(), b.0.clone())]
            })
        );
    }

    #[test]
    fn created_items_are_recycled_while_they_are_there() {
        let paths = vec![r"C:\a\copy.txt".to_string(), r"C:\a\gone.txt".to_string()];
        let entry = Entry::Trash {
            paths, label: "コピー"
        };
        assert_eq!(
            plan(entry.clone(), Undo, on_disk(&[])),
            Plan::Refuse {
                error: NOT_FOUND,
                keep: None
            }
        );
        let step = Step::Trash {
            paths: vec![r"C:\a\copy.txt".to_string()],
            label: "コピー",
        };
        assert_eq!(plan(entry, Undo, on_disk(&[r"C:\a\copy.txt"])), Plan::Run(step.clone()));

        let bin = pair(r"C:\a\copy.txt", r"C:\$Recycle.Bin\S-1\$RX.txt");
        let r = settle(step.clone(), Undo, Ok(vec![bin.clone()]), on_disk(&[]));
        assert_eq!(r.message, Ok("コピーを元に戻しました".to_string()));
        assert_eq!(r.left, None);
        // Redoing takes the copy back out of the Recycle Bin.
        assert_eq!(
            r.opposite,
            Some(Entry::Restore {
                items: vec![bin],
                label: "コピー"
            })
        );
        // Cancelled or failed: what is still there can be tried again.
        let r = settle(
            step,
            Undo,
            Err("操作が中止されました".into()),
            on_disk(&[r"C:\a\copy.txt"]),
        );
        assert_eq!(r.message, Err("操作が中止されました".to_string()));
        assert_eq!(
            r.left,
            Some(Entry::Trash {
                paths: vec![r"C:\a\copy.txt".to_string()],
                label: "コピー"
            })
        );
        assert_eq!(r.opposite, None);
    }

    #[test]
    fn restoring_reports_each_failure_and_keeps_what_is_still_in_the_bin() {
        let a = pair(r"C:\a\a.txt", r"C:\$Recycle.Bin\S-1\$RA.txt");
        let b = pair(r"C:\a\b.txt", r"C:\$Recycle.Bin\S-1\$RB.txt");
        let c = pair(r"C:\a\c.txt", r"C:\$Recycle.Bin\S-1\$RC.txt");
        let items = vec![a.clone(), b.clone(), c.clone()];
        // The plan leaves every item in: each is looked at when it is restored.
        assert_eq!(
            plan(
                Entry::Restore {
                    items: items.clone(),
                    label: "削除"
                },
                Undo,
                on_disk(&[])
            ),
            Plan::Restore {
                items: items.clone(),
                label: "削除"
            }
        );

        let r = settle_restore(items.clone(), "削除", Undo, vec![Ok(()), Ok(()), Ok(())], on_disk(&[]));
        assert_eq!(r.message, Ok("削除を元に戻しました".to_string()));
        assert_eq!(r.left, None);
        assert_eq!(
            r.opposite,
            Some(Entry::Trash {
                paths: vec![a.0.clone(), b.0.clone(), c.0.clone()],
                label: "削除"
            })
        );

        // `b` is blocked and still in the bin; `c` failed and is no longer there.
        let results = vec![Ok(()), Err(NAME_TAKEN.to_string()), Err("gone".to_string())];
        let r = settle_restore(items, "コピー", Redo, results, on_disk(&[b.1.as_str()]));
        assert_eq!(r.message, Err(format!("{}: {NAME_TAKEN}\n{}: gone", b.0, c.0)));
        assert_eq!(
            r.left,
            Some(Entry::Restore {
                items: vec![b],
                label: "コピー"
            })
        );
        assert_eq!(
            r.opposite,
            Some(Entry::Trash {
                paths: vec![a.0],
                label: "コピー"
            })
        );
    }
}
