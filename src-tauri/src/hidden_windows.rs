//! Keeps the app's hidden windows from being closed from outside. Spec: docs/spec/ui.md「ウィンドウ」.
//!
//! Besides the main window, the main thread owns hidden top-level windows that the app cannot do
//! without: tao's "Tao Thread Event Target" (every request to Tauri from another thread arrives
//! there: destroying the window, its handle for a drag, `run_on_main_thread`, events) and the
//! single-instance plugin's `<identifier>-sic` (a second start hands its arguments over there).
//! Both pass `WM_CLOSE` to `DefWindowProc`, which destroys them: one `WM_CLOSE` from another
//! program then leaves a window that saves but never closes and cannot start a drag.
//! Here they ignore `WM_CLOSE`, and each one is logged with the program that was in front.

use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::{
    GetCurrentThreadId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumThreadWindows, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId, WM_CLOSE,
};
use windows::core::{BOOL, PWSTR};

use crate::com::from_wide_buf;

const SUBCLASS_ID: usize = 0x4156_4843; // "AVHC"

/// Class of tao's window for requests from other threads.
pub const EVENT_TARGET_CLASS: &str = "Tao Thread Event Target";

/// Whether a window of class `class` is one of the hidden windows to keep open.
pub fn is_kept(class: &str, identifier: &str) -> bool {
    class == EVENT_TARGET_CLASS || class.strip_suffix("-sic") == Some(identifier)
}

fn class_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Subclasses the kept windows of the calling thread. Call on the main thread, after the
/// plugins have made their windows. Returns the classes of the windows it protected.
pub fn protect(identifier: &str) -> Vec<String> {
    struct Found<'a> {
        identifier: &'a str,
        hwnds: Vec<HWND>,
    }
    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let found = unsafe { &mut *(lparam.0 as *mut Found) };
        if is_kept(&class_of(hwnd), found.identifier) {
            found.hwnds.push(hwnd);
        }
        true.into()
    }
    let mut found = Found {
        identifier,
        hwnds: Vec::new(),
    };
    unsafe {
        let _ = EnumThreadWindows(GetCurrentThreadId(), Some(each), LPARAM(&mut found as *mut _ as isize));
    }
    found
        .hwnds
        .into_iter()
        .filter(|&h| keep_open(h))
        .map(class_of)
        .collect()
}

/// Makes `hwnd` (a window of the calling thread) ignore `WM_CLOSE`.
pub fn keep_open(hwnd: HWND) -> bool {
    unsafe { SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0) }.as_bool()
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if msg == WM_CLOSE {
        crate::logfile::line(&format!(
            "ignored WM_CLOSE sent to the hidden window \"{}\" (in front: {})",
            class_of(hwnd),
            foreground_program().as_deref().unwrap_or("?")
        ));
        return LRESULT(0);
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

/// File name of the program whose window is in front.
fn foreground_program() -> Option<String> {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        if pid == 0 {
            return None;
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        ok.ok()?;
        let path = from_wide_buf(&buf[..len as usize]);
        Some(path.rsplit('\\').next().unwrap_or(&path).to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, IsWindow, SendMessageW, WINDOW_EX_STYLE, WS_OVERLAPPED,
    };
    use windows::core::w;

    #[test]
    fn which_windows_are_kept() {
        assert!(is_kept("Tao Thread Event Target", "io.github.khlizard.vesta"));
        assert!(is_kept("io.github.khlizard.vesta-sic", "io.github.khlizard.vesta"));
        assert!(!is_kept("other.app-sic", "io.github.khlizard.vesta"));
        assert!(!is_kept("Tauri Window", "io.github.khlizard.vesta"));
        assert!(!is_kept("IME", "io.github.khlizard.vesta"));
    }

    #[test]
    fn a_kept_window_survives_wm_close() {
        // A hidden window of a system class stands in for tao's: both leave WM_CLOSE to
        // DefWindowProc.
        let make = || unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("STATIC"),
                w!(""),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                None,
                None,
                None,
                None,
            )
            .unwrap()
        };
        let plain = make();
        unsafe { SendMessageW(plain, WM_CLOSE, None, None) };
        assert!(
            !unsafe { IsWindow(Some(plain)) }.as_bool(),
            "WM_CLOSE should destroy it"
        );

        let kept = make();
        assert!(keep_open(kept));
        unsafe { SendMessageW(kept, WM_CLOSE, None, None) };
        assert!(
            unsafe { IsWindow(Some(kept)) }.as_bool(),
            "WM_CLOSE destroyed a kept window"
        );
        unsafe { DestroyWindow(kept) }.unwrap();
    }

    #[test]
    fn names_the_program_in_front() {
        // Not every test run has a window in front; when there is one, it has a file name.
        if let Some(name) = foreground_program() {
            assert!(!name.is_empty() && !name.contains('\\'), "{name}");
        }
    }
}
