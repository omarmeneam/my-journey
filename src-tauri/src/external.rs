//! Opening things in the owner's real default browser. Only addresses this app built itself are ever opened: the
//! frontend sends ids, Rust looks them up in the installed campaign and builds the address from validated parts.

use crate::campaign::Lesson;

/// The watch address for a lesson. The ids were validated when the campaign was imported; they are checked again here.
pub fn lesson_url(l: &Lesson) -> Result<String, String> {
    let ok = |s: &str, max: usize| !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if l.video_id.len() != 11 || !ok(&l.video_id, 11) {
        return Err("this lesson has no valid video id".into());
    }
    let mut url = format!("https://www.youtube.com/watch?v={}", l.video_id);
    if let Some(p) = &l.playlist_id {
        if !ok(p, 64) {
            return Err("this lesson has an invalid playlist id".into());
        }
        url.push_str(&format!("&list={p}"));
    }
    Ok(url)
}

/// Only https addresses on these hosts may be opened by the app.
const HOSTS: &[&str] = &["www.youtube.com", "youtube.com"];

pub fn check_url(url: &str) -> Result<(), String> {
    let rest = url.strip_prefix("https://").ok_or("only https addresses can be opened")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if !HOSTS.contains(&host) || url.chars().any(|c| c.is_control() || c == ' ' || c == '"' || c == '<' || c == '>' || c == '\\') {
        return Err("that address is not on the allowed list".into());
    }
    Ok(())
}

#[cfg(windows)]
pub fn open_in_default_browser(url: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    check_url(url)?;
    let wide = |s: &str| std::ffi::OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (verb, target) = (wide("open"), wide(url));
    // ShellExecute returns a value greater than 32 on success.
    let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) } as usize;
    if r > 32 { Ok(()) } else { Err(format!("Windows could not open the browser (code {r}).")) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn lesson(video: &str, playlist: Option<&str>) -> Lesson {
        serde_json::from_value(json!({"id": "l", "chapterIds": ["c"], "title": "t", "videoId": video, "playlistId": playlist, "titleVerified": true, "mapping": "inferred"})).unwrap()
    }

    #[test]
    fn urls_are_built_from_validated_ids_only() {
        assert_eq!(lesson_url(&lesson("DZHohhJDjHk", Some("PLsV97"))).unwrap(), "https://www.youtube.com/watch?v=DZHohhJDjHk&list=PLsV97");
        assert_eq!(lesson_url(&lesson("DZHohhJDjHk", None)).unwrap(), "https://www.youtube.com/watch?v=DZHohhJDjHk");
        assert!(lesson_url(&lesson("short", None)).is_err());
        assert!(lesson_url(&lesson("DZHohhJDjH&", None)).is_err());
        assert!(lesson_url(&lesson("DZHohhJDjHk", Some("a&b=c"))).is_err());
    }

    #[test]
    fn only_https_youtube_addresses_pass_the_allow_list() {
        assert!(check_url("https://www.youtube.com/watch?v=DZHohhJDjHk").is_ok());
        for bad in ["http://www.youtube.com/watch", "https://evil.example/watch", "https://www.youtube.com.evil.example/x", "file:///C:/Windows/System32/calc.exe", "https://www.youtube.com/x y", "https://user@www.youtube.com/", "javascript:alert(1)", "https://www.youtube.com/\"; calc"] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
    }
}
