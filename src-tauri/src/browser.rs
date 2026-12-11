//! The Research browser and video windows. Both are separate top-level windows, never part of the main window: their labels
//! match no capability file, so the Tauri bridge refuses every call from them (checked by an end-to-end test). Research pages
//! are remote and untrusted: https only, public host names only, no downloads, no cookies kept (incognito), and a page that
//! tries to open another window is navigated in place only if the address passes the same rules.

use std::sync::atomic::{AtomicU32, Ordering};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

static COUNTER: AtomicU32 = AtomicU32::new(0);

const MAX_URL: usize = 2048;
const PRIVATE_SUFFIXES: &[&str] = &[".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet", ".home.arpa"];

/// What the owner typed, as an address. A missing scheme means https.
pub fn parse_research(raw: &str, allow_local: bool) -> Result<Url, String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > MAX_URL || raw.chars().any(|c| c.is_control() || c == ' ') {
        return Err("type a web address without spaces".into());
    }
    let text = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let url = Url::parse(&text).map_err(|_| "that is not a valid web address".to_string())?;
    check_research(&url, allow_local)?;
    Ok(url)
}

/// The rule every navigation in a research window must pass, including links and redirects.
pub fn check_research(url: &Url, allow_local: bool) -> Result<(), String> {
    if allow_local && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") {
        return Ok(());
    }
    if url.scheme() != "https" {
        return Err("only https addresses open here".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("addresses with a user name or password are not opened".into());
    }
    if !matches!(url.port(), None | Some(443)) {
        return Err("only the standard https port is allowed".into());
    }
    match url.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            // `localhost.` and `printer.local.` (a trailing dot) name the same hosts: judge the name without it.
            let d = d.trim_end_matches('.').to_string();
            if !d.contains('.') || d == "localhost" || PRIVATE_SUFFIXES.iter().any(|s| d.ends_with(s)) {
                return Err("only public web sites open here, not this computer or a local network".into());
            }
            Ok(())
        }
        Some(_) => Err("addresses made of numbers are not opened; use the site's name".into()),
        None => Err("that address has no host".into()),
    }
}

/// The player page is served by our own `mjvideo` scheme, not by the app's protocol: its origin (`http://mjvideo.localhost`) is
/// therefore a foreign origin to Tauri and the bridge refuses every call from it, exactly as for a research page.
pub const VIDEO_HOST: &str = "mjvideo.localhost";
const VIDEO_HTML: &str = include_str!("../assets/video.html");
const VIDEO_JS: &str = include_str!("../assets/video.js");

pub fn video_response(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};
    let (status, mime, body) = match (request.method(), request.uri().path()) {
        (&tauri::http::Method::GET, "/video.html") => (StatusCode::OK, "text/html; charset=utf-8", VIDEO_HTML),
        (&tauri::http::Method::GET, "/video.js") => (StatusCode::OK, "text/javascript; charset=utf-8", VIDEO_JS),
        _ => (StatusCode::NOT_FOUND, "text/plain", "not found"),
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'")
        .body(body.as_bytes().to_vec())
        .unwrap()
}

/// An 11-character YouTube id, the only thing the video window is built from.
pub fn valid_video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn close_all(app: &AppHandle, prefix: &str) {
    for (label, w) in app.webview_windows() {
        if label.starts_with(prefix) {
            let _ = w.destroy();
        }
    }
}

pub fn open_research(app: &AppHandle, raw: &str, allow_local: bool) -> Result<String, String> {
    let url = parse_research(raw, allow_local)?;
    close_all(app, "research-");
    let label = format!("research-{}", COUNTER.fetch_add(1, Ordering::Relaxed) + 1);
    let (popup_app, popup_label) = (app.clone(), label.clone());
    let mut b = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.clone()))
        .title("My Journey: Research (separate window, nothing here is saved)")
        .inner_size(1100.0, 760.0)
        .incognito(true)
        .on_navigation(move |u| check_research(u, allow_local).is_ok())
        .on_download(|_, event| !matches!(event, DownloadEvent::Requested { .. }))
        .on_new_window(move |u, _| {
            if check_research(&u, allow_local).is_ok() {
                if let Some(w) = popup_app.get_webview_window(&popup_label) {
                    let _ = w.navigate(u);
                }
            }
            NewWindowResponse::Deny
        });
    if let Some(main) = app.get_webview_window("main") {
        b = b.parent(&main).map_err(|e| e.to_string())?;
    }
    b.build().map_err(|e| e.to_string())?;
    Ok(label)
}

/// The in-app player: a small page of our own that frames the privacy-friendly YouTube embed and sends a normal referrer
/// (the embed refuses to play without one, "error 153"). Anything that is not that page or the embed is refused.
pub fn open_video(app: &AppHandle, video_id: &str, title: &str) -> Result<String, String> {
    if !valid_video_id(video_id) {
        return Err("this lesson has no valid video id".into());
    }
    close_all(app, "video-");
    let label = format!("video-{}", COUNTER.fetch_add(1, Ordering::Relaxed) + 1);
    let shown: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    let mut b = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(Url::parse(&format!("http://{VIDEO_HOST}/video.html?v={video_id}")).map_err(|e| e.to_string())?))
        .title(format!("My Journey: {shown}"))
        .inner_size(1000.0, 640.0)
        .incognito(true)
        .on_navigation(|u| (u.host_str() == Some(VIDEO_HOST) && u.path() == "/video.html") || (u.scheme() == "https" && u.host_str() == Some("www.youtube-nocookie.com")))
        .on_download(|_, event| !matches!(event, DownloadEvent::Requested { .. }))
        .on_new_window(|_, _| NewWindowResponse::Deny);
    if let Some(main) = app.get_webview_window("main") {
        b = b.parent(&main).map_err(|e| e.to_string())?;
    }
    b.build().map_err(|e| e.to_string())?;
    Ok(label)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_addresses_are_normalised_and_only_public_https_is_accepted() {
        assert_eq!(parse_research("learn.microsoft.com/dotnet/csharp", false).unwrap().as_str(), "https://learn.microsoft.com/dotnet/csharp");
        assert!(parse_research("https://docs.rs/regex/latest/regex/", false).is_ok());
        for bad in [
            "http://learn.microsoft.com", "ftp://example.com", "file:///C:/Windows/win.ini", "javascript:alert(1)", "data:text/html,hi", "about:blank",
            "https://localhost/", "https://localhost./", "https://localhost../", "https://printer.local/", "https://printer.local./", "https://nas.lan./", "https://intranet./", "https://nas.lan/x", "https://intranet/", "https://127.0.0.1/", "https://192.168.1.1/", "https://[::1]/",
            "https://user:pw@example.com/", "https://example.com:8443/", "https://exa mple.com", "", "   ", "https://",
        ] {
            assert!(parse_research(bad, false).is_err(), "{bad:?} must be refused");
        }
        assert!(parse_research(&format!("https://example.com/{}", "a".repeat(3000)), false).is_err(), "very long addresses are refused");
    }

    #[test]
    fn the_local_exception_exists_only_for_tests_and_only_for_127_0_0_1_over_http() {
        let u = Url::parse("http://127.0.0.1:5555/p").unwrap();
        assert!(check_research(&u, false).is_err());
        assert!(check_research(&u, true).is_ok());
        assert!(check_research(&Url::parse("http://192.168.0.2/").unwrap(), true).is_err());
        assert!(check_research(&Url::parse("http://localhost/").unwrap(), true).is_err());
    }

    #[test]
    fn the_player_page_is_served_with_a_locked_down_policy_and_nothing_else_is() {
        let get = |p: &str| tauri::http::Request::builder().method("GET").uri(format!("http://{VIDEO_HOST}{p}")).body(Vec::new()).unwrap();
        let html = video_response(&get("/video.html"));
        assert_eq!(html.status(), 200);
        let csp = html.headers().get("Content-Security-Policy").unwrap().to_str().unwrap();
        assert!(csp.contains("default-src 'none'") && csp.contains("frame-src https://www.youtube-nocookie.com") && !csp.contains("unsafe-eval"));
        assert_eq!(video_response(&get("/video.js")).status(), 200);
        for p in ["/", "/secret", "/../Cargo.toml", "/video.html/x"] {
            assert_eq!(video_response(&get(p)).status(), 404, "{p}");
        }
        let post = tauri::http::Request::builder().method("POST").uri(format!("http://{VIDEO_HOST}/video.html")).body(Vec::new()).unwrap();
        assert_eq!(video_response(&post).status(), 404);
    }

    #[test]
    fn the_main_window_is_the_only_one_allowed_to_call_app_commands() {
        let cap = include_str!("../capabilities/default.json");
        assert!(cap.contains("\"windows\": [
    \"main\"
  ]"), "the capability must name only the main window");
        let lib = include_str!("lib.rs");
        let start = lib.find("generate_handler![").expect("handler list");
        let list = &lib[start + "generate_handler![".len()..];
        let list = &list[..list.find(']').unwrap()];
        let names: Vec<&str> = list.split(',').map(|n| n.trim().rsplit("::").next().unwrap()).filter(|n| !n.is_empty()).collect();
        assert!(names.len() > 50);
        for n in names {
            assert!(cap.contains(&format!("\"allow-{}\"", n.replace('_', "-"))), "command {n} has no permission in capabilities/default.json");
        }
    }

    /// Test-only commands must refuse to run unless the build is a debug build or a sandbox session. A command added later
    /// that forgets the guard would be reachable from the main window of a normal release session.
    #[test]
    fn every_debug_command_checks_the_test_hook_guard() {
        let lib = include_str!("lib.rs");
        let mut found = 0;
        for (i, _) in lib.match_indices("fn debug_") {
            let body_start = lib[i..].find('{').map(|n| i + n).expect("a body");
            let end = lib[body_start..].find("\n}").map(|n| body_start + n).expect("the end of the body");
            let body = &lib[body_start..end];
            let name = &lib[i + 3..lib[i..].find('(').map(|n| i + n).unwrap()];
            assert!(body.contains("test_hooks()"), "{name} does not check test_hooks()");
            found += 1;
        }
        assert!(found >= 6, "expected the known debug commands, found {found}");
    }

    /// Environment overrides that redirect files exist only behind the same guard (or in debug builds).
    #[test]
    fn environment_overrides_sit_behind_a_guard() {
        let lib = include_str!("lib.rs");
        for var in ["MYJOURNEY_TEST_STORY_ZIP", "MYJOURNEY_TEST_PNG_DIR"] {
            let at = lib.find(&format!("\"{var}\"")).unwrap_or_else(|| panic!("{var} not found"));
            let mut from = at.saturating_sub(300);
            while !lib.is_char_boundary(from) { from -= 1; }
            let window = &lib[from..at];
            assert!(window.contains("test_hooks()"), "{var} is read without test_hooks() just before it");
        }
        // the data-dir override is compiled out of release builds
        assert!(lib.contains("if cfg!(debug_assertions) { std::env::var(\"MYJOURNEY_DATA_DIR\")"));
    }

    #[test]
    fn video_ids_are_eleven_safe_characters() {
        assert!(valid_video_id("DZHohhJDjHk"));
        assert!(valid_video_id("a-_B0123456"));
        for bad in ["", "short", "DZHohhJDjHkk", "DZHohh/DjHk", "DZHohhJDjH\"", "../../etc/pa", "DZHohhJD jHk"] {
            assert!(!valid_video_id(bad), "{bad:?}");
        }
    }
}
