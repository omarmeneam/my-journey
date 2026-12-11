//! Validators that decide what student projects and relative paths are allowed to touch.
//! Everything here is pure (no process launching) so it can be tested exhaustively.

use std::path::{Component, Path, PathBuf};

const MAX_REL_LEN: usize = 200;
const RESERVED: &[&str] = &["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];

/// A safe relative path inside a workspace: no drive, root, `..`, ADS (`:`), wildcards, reserved device names, trailing dots/spaces.
pub fn validate_relative(rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.len() > MAX_REL_LEN {
        return Err("path must be 1-200 characters".into());
    }
    if rel.contains(['\0', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("path contains a forbidden character".into());
    }
    if rel.starts_with(['/', '\\']) {
        return Err("path must be relative".into());
    }
    let mut out = PathBuf::new();
    for part in rel.split(['/', '\\']) {
        if part.is_empty() || part == "." {
            return Err("path has an empty or '.' segment".into());
        }
        if part == ".." {
            return Err("path may not contain '..'".into());
        }
        if part.ends_with('.') || part.ends_with(' ') {
            return Err("path segments may not end with a dot or space".into());
        }
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        if RESERVED.contains(&stem.as_str()) {
            return Err("path uses a reserved device name".into());
        }
        out.push(part);
    }
    Ok(out)
}

/// A simple identifier for campaign/task folder names.
pub fn validate_segment(s: &str) -> Result<(), String> {
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 80 || !(b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) || !b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-') {
        return Err(format!("invalid name: {s}"));
    }
    Ok(())
}

#[cfg(windows)]
fn is_reparse(p: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    std::fs::symlink_metadata(p).map(|m| m.file_attributes() & 0x400 != 0).unwrap_or(false)
}
#[cfg(not(windows))]
fn is_reparse(p: &Path) -> bool {
    std::fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false)
}

fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => p,
    }
}

/// Resolve `rel` under `root`, refusing anything that would leave it: the root itself must be a real directory, and no
/// existing component below it may be a symlink, junction or other reparse point. Works for paths that don't exist yet.
pub fn resolve_within(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = validate_relative(rel)?;
    let root_c = strip_verbatim(std::fs::canonicalize(root).map_err(|_| "workspace root does not exist".to_string())?);
    if is_reparse(root) {
        return Err("workspace root is a link".into());
    }
    let mut cur = root_c.clone();
    for comp in rel.components() {
        let Component::Normal(name) = comp else { return Err("invalid path component".into()) };
        cur.push(name);
        if cur.exists() || std::fs::symlink_metadata(&cur).is_ok() {
            if is_reparse(&cur) {
                return Err("path goes through a link".into());
            }
            let real = strip_verbatim(std::fs::canonicalize(&cur).map_err(|e| e.to_string())?);
            if !real.starts_with(&root_c) {
                return Err("path escapes the workspace".into());
            }
        }
    }
    if !cur.starts_with(&root_c) {
        return Err("path escapes the workspace".into());
    }
    Ok(cur)
}

const BUILD_INFLUENCERS: &[&str] = &[
    "directory.build.props", "directory.build.targets", "directory.build.rsp", "directory.packages.props", "directory.packages.targets",
    "msbuild.rsp", "global.json", "dotnet-tools.json",
];

/// MSBuild and the SDK silently import files found in parent folders. Refuse to build when any of them is above the project.
pub fn check_ancestors(project_dir: &Path) -> Result<(), String> {
    let mut cur = Some(project_dir);
    while let Some(dir) = cur {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                if BUILD_INFLUENCERS.contains(&name.as_str()) {
                    return Err(format!("{} in {} would change how the project builds; remove it or move the workspace", e.file_name().to_string_lossy(), dir.display()));
                }
            }
        }
        cur = dir.parent();
    }
    Ok(())
}

const ALLOWED_TFMS: &[&str] = &["net6.0", "net7.0", "net8.0", "net9.0", "net10.0"];
const ALLOWED_PROPS: &[&str] = &[
    "OutputType", "TargetFramework", "Nullable", "ImplicitUsings", "LangVersion", "RootNamespace", "AssemblyName", "AllowUnsafeBlocks",
    "TreatWarningsAsErrors", "WarningLevel", "InvariantGlobalization", "Deterministic", "EnableDefaultCompileItems", "GenerateDocumentationFile",
    "NoWarn", "WarningsAsErrors", "Optimize", "DebugType", "SatelliteResourceLanguages", "UseAppHost",
];

fn bad_value(v: &str) -> bool {
    v.contains("$(") || v.contains("%(") || v.contains("@(") || v.contains(['\0', '\r', '\n', '`'])
}

/// Only plain SDK console projects: `<Project Sdk="Microsoft.NET.Sdk">` with allow-listed properties and `Compile Include`
/// items inside the project. No imports, targets, tasks, packages, project references, conditions or property functions.
pub fn validate_csproj(xml: &str) -> Result<(), String> {
    if xml.len() > 64 * 1024 {
        return Err("project file is too large".into());
    }
    let opts = roxmltree::ParsingOptions { allow_dtd: false, ..Default::default() };
    let doc = roxmltree::Document::parse_with_options(xml, opts).map_err(|e| format!("project file is not valid XML: {e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "Project" || root.tag_name().namespace().is_some_and(|n| !n.is_empty()) && root.tag_name().namespace() != Some("http://schemas.microsoft.com/developer/msbuild/2003") {
        return Err("root element must be <Project>".into());
    }
    for a in root.attributes() {
        if !(a.name() == "Sdk" && a.value() == "Microsoft.NET.Sdk") {
            return Err(format!("attribute {} is not allowed on <Project> (only Sdk=\"Microsoft.NET.Sdk\")", a.name()));
        }
    }
    if root.attribute("Sdk") != Some("Microsoft.NET.Sdk") {
        return Err("<Project> must use Sdk=\"Microsoft.NET.Sdk\"".into());
    }
    let mut has_tfm = false;
    for child in root.children().filter(|n| n.is_element()) {
        if child.attributes().next().is_some() {
            return Err(format!("<{}> may not have attributes (no Condition, Label or similar)", child.tag_name().name()));
        }
        match child.tag_name().name() {
            "PropertyGroup" => {
                for p in child.children().filter(|n| n.is_element()) {
                    let name = p.tag_name().name();
                    if !ALLOWED_PROPS.contains(&name) {
                        return Err(format!("property {name} is not allowed"));
                    }
                    if p.attributes().next().is_some() || p.children().any(|c| c.is_element()) {
                        return Err(format!("property {name} must be plain text"));
                    }
                    let value = p.text().unwrap_or("").trim();
                    if bad_value(value) {
                        return Err(format!("property {name} has a value that uses MSBuild expressions"));
                    }
                    match name {
                        "TargetFramework" => {
                            if !ALLOWED_TFMS.contains(&value) {
                                return Err(format!("TargetFramework {value} is not allowed"));
                            }
                            has_tfm = true;
                        }
                        "OutputType" if value != "Exe" => return Err("OutputType must be Exe".into()),
                        "AssemblyName" | "RootNamespace" if !value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') || value.is_empty() => {
                            return Err(format!("{name} must be letters, digits, '_' or '.'"));
                        }
                        "LangVersion" if !(value == "latest" || value == "default" || value == "preview" || value.chars().all(|c| c.is_ascii_digit() || c == '.')) => {
                            return Err("LangVersion value is not allowed".into());
                        }
                        "NoWarn" | "WarningsAsErrors" if !value.chars().all(|c| c.is_ascii_alphanumeric() || c == ',' || c == ';' || c == '_') => {
                            return Err(format!("{name} may only list warning ids"));
                        }
                        _ => {}
                    }
                }
            }
            "ItemGroup" => {
                for item in child.children().filter(|n| n.is_element()) {
                    let tag = item.tag_name().name();
                    if tag != "Compile" {
                        return Err(format!("item <{tag}> is not allowed (only <Compile Include=...>)"));
                    }
                    let mut attrs = item.attributes();
                    let inc = attrs.next().filter(|a| a.name() == "Include").ok_or("<Compile> needs an Include attribute")?;
                    if attrs.next().is_some() {
                        return Err("<Compile> may only have Include".into());
                    }
                    if bad_value(inc.value()) || inc.value().contains(';') || !inc.value().ends_with(".cs") {
                        return Err("Compile Include must be one plain .cs path".into());
                    }
                    validate_relative(inc.value()).map_err(|e| format!("Compile Include: {e}"))?;
                    if item.children().any(|c| c.is_element()) {
                        return Err("<Compile> may not have child elements".into());
                    }
                }
            }
            other => return Err(format!("<{other}> is not allowed (no Import, Target, UsingTask, packages or references)")),
        }
    }
    if !has_tfm {
        return Err("TargetFramework is required".into());
    }
    Ok(())
}

pub const NUGET_CONFIG: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<configuration>\n  <packageSources>\n    <clear />\n  </packageSources>\n</configuration>\n";

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("mj-sec-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn relative_paths_are_strict() {
        assert!(validate_relative("Program.cs").is_ok());
        assert!(validate_relative("src/Models/User.cs").is_ok());
        assert!(validate_relative("src\\a.cs").is_ok());
        for bad in ["", "/etc/x", "\\x", "C:\\x", "C:x", "a/../b", "..", "../x", "a//b", "a/./b", "a:stream", "NUL", "con.txt", "a/aux", "x.", "x ", "a*b", "a?b", "a|b", "a<b", "a\0b", &"x".repeat(300)] {
            assert!(validate_relative(bad).is_err(), "{bad:?} should be rejected");
        }
    }

    #[test]
    fn segments_are_identifier_like() {
        assert!(validate_segment("ch03-hello-world").is_ok());
        for bad in ["", "Up", "a b", "../x", "-x", "a/b", &"x".repeat(81)] {
            assert!(validate_segment(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn resolve_stays_inside_the_root() {
        let root = tmpdir("resolve");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/a.cs"), "x").unwrap();
        let ok = resolve_within(&root, "src/a.cs").unwrap();
        assert!(ok.ends_with("src\\a.cs") || ok.ends_with("src/a.cs"));
        assert!(resolve_within(&root, "src/new/deep.cs").is_ok(), "non-existent targets are fine");
        assert!(resolve_within(&root, "../outside.txt").is_err());
        assert!(resolve_within(&root, "C:\\Windows\\win.ini").is_err());
        assert!(resolve_within(&root.join("missing"), "a.cs").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn junctions_and_symlinks_are_refused() {
        let root = tmpdir("junction");
        let outside = tmpdir("junction-outside");
        std::fs::write(outside.join("secret.txt"), "s").unwrap();
        // directory junction (no admin rights needed)
        let link = root.join("link");
        let ok = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&outside).output().map(|o| o.status.success()).unwrap_or(false);
        assert!(ok, "could not create a test junction");
        assert!(resolve_within(&root, "link/secret.txt").is_err(), "junction escape must be refused");
        assert!(resolve_within(&root, "link").is_err());
        // junction as the root itself
        assert!(resolve_within(&link, "secret.txt").is_err());
        let _ = std::process::Command::new("cmd").args(["/c", "rmdir"]).arg(&link).output();
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn ancestors_with_build_files_are_refused() {
        let root = tmpdir("anc");
        let proj = root.join("ws/task");
        std::fs::create_dir_all(&proj).unwrap();
        assert!(check_ancestors(&proj).is_ok(), "a clean temp tree has no build-influencing files above it");
        std::fs::write(root.join("ws/Directory.Build.props"), "<Project/>").unwrap();
        assert!(check_ancestors(&proj).is_err());
        std::fs::remove_file(root.join("ws/Directory.Build.props")).unwrap();
        std::fs::write(proj.join("directory.build.targets"), "<Project/>").unwrap();
        assert!(check_ancestors(&proj).is_err(), "case-insensitive match in the project folder");
        let _ = std::fs::remove_dir_all(&root);
    }

    const GOOD: &str = r#"<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <LangVersion>10.0</LangVersion>
  </PropertyGroup>
  <ItemGroup>
    <Compile Include="Extra/Helper.cs" />
  </ItemGroup>
</Project>"#;

    #[test]
    fn plain_console_project_is_accepted() {
        assert_eq!(validate_csproj(GOOD), Ok(()));
    }

    #[test]
    fn dangerous_project_features_are_rejected() {
        let wrap = |inner: &str| format!("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>{inner}</Project>");
        let cases = [
            wrap("<Import Project=\"evil.targets\" />"),
            wrap("<Target Name=\"X\" BeforeTargets=\"Build\"><Exec Command=\"calc\" /></Target>"),
            wrap("<UsingTask TaskName=\"T\" AssemblyFile=\"x.dll\" />"),
            wrap("<ItemGroup><PackageReference Include=\"Evil\" Version=\"1.0\" /></ItemGroup>"),
            wrap("<ItemGroup><ProjectReference Include=\"..\\other\\o.csproj\" /></ItemGroup>"),
            wrap("<ItemGroup><Reference Include=\"x.dll\" /></ItemGroup>"),
            wrap("<ItemGroup><Compile Include=\"..\\..\\x.cs\" /></ItemGroup>"),
            wrap("<ItemGroup><Compile Include=\"C:\\x.cs\" /></ItemGroup>"),
            wrap("<ItemGroup><Compile Include=\"a.cs;b.cs\" /></ItemGroup>"),
            wrap("<ItemGroup><Compile Include=\"*.cs\" /></ItemGroup>"),
            wrap("<ItemGroup><Compile Include=\"a.cs\" Condition=\"true\" /></ItemGroup>"),
            wrap("<ItemGroup><None Include=\"a.txt\" /></ItemGroup>"),
            wrap("<PropertyGroup><BaseIntermediateOutputPath>C:\\x\\</BaseIntermediateOutputPath></PropertyGroup>"),
            wrap("<PropertyGroup><PreBuildEvent>calc</PreBuildEvent></PropertyGroup>"),
            wrap("<PropertyGroup Condition=\"'$(X)'=='1'\"><Nullable>enable</Nullable></PropertyGroup>"),
            wrap("<PropertyGroup><AssemblyName>$([System.IO.File]::ReadAllText('C:\\x'))</AssemblyName></PropertyGroup>"),
            wrap("<PropertyGroup><LangVersion>$(Evil)</LangVersion></PropertyGroup>"),
            wrap("<PropertyGroup><OutputType>WinExe</OutputType></PropertyGroup>"),
            wrap("<PropertyGroup><NoWarn>CS1;$(x)</NoWarn></PropertyGroup>"),
        ];
        for c in cases {
            assert!(validate_csproj(&c).is_err(), "should be rejected: {c}");
        }
        assert!(validate_csproj("<Project Sdk=\"Microsoft.NET.Sdk.Web\"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>").is_err());
        assert!(validate_csproj("<Project Sdk=\"Microsoft.NET.Sdk\" InitialTargets=\"X\"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>").is_err());
        assert!(validate_csproj("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>netcoreapp1.0</TargetFramework></PropertyGroup></Project>").is_err());
        assert!(validate_csproj("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>").is_err(), "needs a TargetFramework");
        assert!(validate_csproj("<Project Sdk=\"Microsoft.NET.Sdk\"").is_err());
        assert!(validate_csproj("<!DOCTYPE Project [<!ENTITY x SYSTEM \"file:///c:/windows/win.ini\">]><Project Sdk=\"Microsoft.NET.Sdk\"/>").is_err(), "DTDs are refused");
        assert!(validate_csproj(&"x".repeat(70_000)).is_err());
    }
}
