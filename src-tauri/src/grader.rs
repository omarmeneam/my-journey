//! Assessment adapters. Everything here is deterministic and pure except `grade_console`, which is given a closure that
//! runs the learner's program. Results distinguish compile errors, runtime errors, timeouts, wrong output, a missing
//! objective and a pass; compiling alone never counts as a pass.

use crate::toolchain::{Diagnostic, RunResult, RunStatus};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;

// ---------- output matchers ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Matcher {
    Exact,
    NormalizedWhitespace,
    CaseInsensitive,
    OrderedContains,
    Regex,
    Numeric,
    /// The last number printed equals the expected one (prompts may contain digits).
    NumericLast,
    /// The numbers printed, in order, equal the expected list, ignoring any other numbers between them.
    ContainsAll,
    /// Every expected number appears among the numbers printed (any order, any extra numbers).
    NumericContains,
}

impl Matcher {
    pub fn parse(s: &str) -> Option<Matcher> {
        Some(match s {
            "exact" => Matcher::Exact,
            "normalized-whitespace" => Matcher::NormalizedWhitespace,
            "case-insensitive" => Matcher::CaseInsensitive,
            "ordered-contains" => Matcher::OrderedContains,
            "regex" => Matcher::Regex,
            "numeric" => Matcher::Numeric,
            "numeric-last" => Matcher::NumericLast,
            "contains-all" => Matcher::ContainsAll,
            "numeric-contains" => Matcher::NumericContains,
            _ => return None,
        })
    }
}

/// CRLF -> LF, trailing whitespace trimmed per line, trailing blank lines removed.
pub fn normalize_lines(s: &str) -> String {
    let unified = s.replace("\r\n", "\n").replace('\r', "\n");
    let mut v: Vec<String> = unified.split('\n').map(|l| l.trim_end().to_string()).collect();
    while v.last().is_some_and(|l| l.is_empty()) {
        v.pop();
    }
    v.join("\n")
}

fn collapse_ws(s: &str) -> String {
    normalize_lines(s).split('\n').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\n")
}

/// Does `actual` satisfy `expected` under `matcher`? `tolerance` is used by the numeric matcher.
pub fn matches(matcher: Matcher, expected: &Value, actual: &str, tolerance: f64) -> Result<bool, String> {
    let exp_str = || expected.as_str().map(str::to_string).ok_or_else(|| "expected must be text".to_string());
    Ok(match matcher {
        Matcher::Exact => normalize_lines(actual) == normalize_lines(&exp_str()?),
        Matcher::NormalizedWhitespace => collapse_ws(actual) == collapse_ws(&exp_str()?),
        Matcher::CaseInsensitive => collapse_ws(actual).to_lowercase() == collapse_ws(&exp_str()?).to_lowercase(),
        Matcher::OrderedContains => {
            let parts: Vec<String> = match expected {
                Value::Array(a) => a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                Value::String(s) => vec![s.clone()],
                _ => return Err("expected must be text or a list of text".into()),
            };
            let hay = actual.replace("\r\n", "\n");
            let mut from = 0;
            parts.iter().all(|p| match hay[from..].find(p.as_str()) {
                Some(i) => {
                    from += i + p.len();
                    true
                }
                None => false,
            })
        }
        Matcher::Regex => {
            let pat = exp_str()?;
            if pat.len() > 2000 {
                return Err("pattern too long".into());
            }
            // The regex crate guarantees linear-time matching, so a hostile pattern cannot hang the grader; the size limits bound memory.
            let re = RegexBuilder::new(&pat).size_limit(1 << 20).dfa_size_limit(1 << 20).build().map_err(|e| e.to_string())?;
            re.is_match(&actual.replace("\r\n", "\n"))
        }
        Matcher::NumericLast => {
            let want = expected_numbers(expected)?;
            let got = numbers(actual);
            match (want.as_slice(), got.last()) {
                ([w], Some(g)) => (w - g).abs() <= tolerance.max(0.0),
                ([_], None) => false, // the program printed no number at all: that is wrong output, not a broken test
                _ => return Err("numeric-last needs exactly one expected number".into()),
            }
        }
        Matcher::NumericContains => {
            let want = expected_numbers(expected)?;
            if want.is_empty() {
                return Err("expected must contain numbers".into());
            }
            let mut got = numbers(actual);
            want.iter().all(|w| match got.iter().position(|g| (w - g).abs() <= tolerance.max(0.0)) {
                Some(i) => {
                    got.remove(i);
                    true
                }
                None => false,
            })
        }
        Matcher::ContainsAll => {
            // Every expected text must appear somewhere in the output, in any order (for output whose order is not the point).
            let parts: Vec<String> = match expected {
                Value::Array(a) => a.iter().map(|v| v.as_str().map(str::to_string).ok_or("every expected item must be text")).collect::<Result<_, _>>()?,
                Value::String(s) => vec![s.clone()],
                _ => return Err("expected must be text or a list of text".into()),
            };
            if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
                return Err("expected must name at least one non-empty text".into());
            }
            parts.iter().all(|p| actual.contains(p.as_str()))
        }
        Matcher::Numeric => {
            let want: Vec<f64> = numbers(&match expected {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return Err("expected must be a number or text with numbers".into()),
            });
            let got = numbers(actual);
            !want.is_empty() && want.len() == got.len() && want.iter().zip(&got).all(|(w, g)| (w - g).abs() <= tolerance.max(0.0))
        }
    })
}

fn expected_numbers(expected: &Value) -> Result<Vec<f64>, String> {
    Ok(match expected {
        Value::String(s) => numbers(s),
        Value::Number(n) => vec![n.as_f64().ok_or("bad number")?],
        Value::Array(a) => a.iter().filter_map(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))).collect(),
        _ => return Err("expected must be a number or text with numbers".into()),
    })
}

/// Numbers in a text: optional sign, digits, optional fraction and exponent. "12.5." (sentence end) is 12.5.
fn numbers(s: &str) -> Vec<f64> {
    use std::sync::OnceLock;
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?").expect("number pattern"));
    re.find_iter(s).filter_map(|m| m.as_str().parse::<f64>().ok()).collect()
}

/// Remove the console's echo of typed input from the output: each typed line, when it stands alone on an output line, is
/// taken out once, in order. A program that prints nothing therefore cannot pass by being echoed its own input.
pub fn strip_echo(stdout: &str, input: &str) -> String {
    let mut typed: Vec<&str> = input.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let mut out: Vec<&str> = Vec::new();
    for line in stdout.split('\n') {
        if let Some(i) = typed.iter().position(|t| *t == line.trim()) {
            typed.remove(i);
        } else {
            out.push(line);
        }
    }
    out.join("\n")
}

// ---------- lexical source checks ----------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tok {
    Ident(String),
    Punct(char),
    Str,
    Num,
}

/// A small C# lexer: enough to skip comments, strings (regular, verbatim, interpolated, raw) and chars, and yield identifiers.
/// It is NOT a parser: results are labelled "lexical check" in the UI.
pub fn lex(src: &str) -> Vec<Tok> {
    lex_full(src).0
}

/// Tokens plus the number of line (`//`) and block (`/* */`) comments.
pub fn lex_full(src: &str) -> (Vec<Tok>, usize, usize) {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    let (mut line_comments, mut block_comments) = (0usize, 0usize);
    while i < c.len() {
        let ch = c[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch == '/' && c.get(i + 1) == Some(&'/') {
            line_comments += 1;
            while i < c.len() && c[i] != '\n' {
                i += 1;
            }
        } else if ch == '/' && c.get(i + 1) == Some(&'*') {
            block_comments += 1;
            i += 2;
            while i + 1 < c.len() && !(c[i] == '*' && c[i + 1] == '/') {
                i += 1;
            }
            i += 2;
        } else if ch == '"' || ((ch == '@' || ch == '$') && matches!(c.get(i + 1), Some('"' | '@' | '$'))) {
            let mut j = i;
            let mut verbatim = false;
            while j < c.len() && (c[j] == '@' || c[j] == '$') {
                if c[j] == '@' {
                    verbatim = true;
                }
                j += 1;
            }
            if c.get(j) != Some(&'"') {
                out.push(Tok::Punct(ch));
                i += 1;
                continue;
            }
            if c.get(j + 1) == Some(&'"') && c.get(j + 2) == Some(&'"') {
                // raw string literal """..."""
                let mut quotes = 0;
                while c.get(j + quotes) == Some(&'"') {
                    quotes += 1;
                }
                j += quotes;
                while j < c.len() {
                    if c[j] == '"' {
                        let mut k = 0;
                        while c.get(j + k) == Some(&'"') {
                            k += 1;
                        }
                        j += k;
                        if k >= quotes {
                            break;
                        }
                    } else {
                        j += 1;
                    }
                }
            } else {
                j += 1;
                while j < c.len() {
                    if verbatim {
                        if c[j] == '"' {
                            if c.get(j + 1) == Some(&'"') {
                                j += 2;
                                continue;
                            }
                            j += 1;
                            break;
                        }
                    } else if c[j] == '\\' {
                        j += 2;
                        continue;
                    } else if c[j] == '"' {
                        j += 1;
                        break;
                    } else if c[j] == '\n' {
                        break;
                    }
                    j += 1;
                }
            }
            out.push(Tok::Str);
            i = j;
        } else if ch == '\'' {
            let mut j = i + 1;
            while j < c.len() && c[j] != '\'' && c[j] != '\n' {
                if c[j] == '\\' {
                    j += 1;
                }
                j += 1;
            }
            out.push(Tok::Str);
            i = j + 1;
        } else if ch.is_alphabetic() || ch == '_' || ch == '@' {
            let mut j = i + 1;
            while j < c.len() && (c[j].is_alphanumeric() || c[j] == '_') {
                j += 1;
            }
            out.push(Tok::Ident(c[i..j].iter().collect::<String>().trim_start_matches('@').to_string()));
            i = j;
        } else if ch.is_ascii_digit() {
            let mut j = i + 1;
            while j < c.len() && (c[j].is_alphanumeric() || c[j] == '.' || c[j] == '_') {
                j += 1;
            }
            out.push(Tok::Num);
            i = j;
        } else {
            out.push(Tok::Punct(ch));
            i += 1;
        }
    }
    (out, line_comments, block_comments)
}

/// Count calls to a dotted name such as `Console.WriteLine` (also matches `System.Console.WriteLine`), ignoring comments and strings.
pub fn count_invocations(src: &str, target: &str) -> usize {
    let want: Vec<&str> = target.split('.').collect();
    let toks = lex(src);
    let mut n = 0;
    for i in 0..toks.len() {
        let mut k = i;
        let mut ok = true;
        for (w, name) in want.iter().enumerate() {
            if w > 0 {
                if toks.get(k) != Some(&Tok::Punct('.')) {
                    ok = false;
                    break;
                }
                k += 1;
            }
            if toks.get(k) != Some(&Tok::Ident((*name).to_string())) {
                ok = false;
                break;
            }
            k += 1;
        }
        if ok && toks.get(k) == Some(&Tok::Punct('(')) {
            // not the tail of a longer chain such as `Other.Console.WriteLine`, unless it is `System.`-qualified
            let prev_is_dot = i >= 1 && toks[i - 1] == Tok::Punct('.');
            let qualified_by_system = i >= 2 && prev_is_dot && toks[i - 2] == Tok::Ident("System".into());
            if !prev_is_dot || qualified_by_system {
                n += 1;
            }
        }
    }
    n
}

/// Count plain assignments and initialisers (`=`), not `==`, `<=`, `>=`, `!=`, `=>` or compound operators.
pub fn count_assignments(src: &str) -> usize {
    let toks = lex(src);
    let mut n = 0;
    for (i, t) in toks.iter().enumerate() {
        if *t != Tok::Punct('=') {
            continue;
        }
        let prev_op = i > 0 && matches!(toks[i - 1], Tok::Punct('=' | '<' | '>' | '!' | '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^' | '?'));
        let next_op = matches!(toks.get(i + 1), Some(Tok::Punct('=' | '>')));
        if !prev_op && !next_op {
            n += 1;
        }
    }
    n
}

fn tok_text(t: &Tok) -> String {
    match t {
        Tok::Ident(s) => s.clone(),
        Tok::Punct(c) => c.to_string(),
        Tok::Str => "<str>".into(),
        Tok::Num => "<num>".into(),
    }
}

/// Count identifier tokens with this exact name (comments and strings are skipped).
pub fn count_identifier(src: &str, name: &str) -> usize {
    lex(src).iter().filter(|t| matches!(t, Tok::Ident(n) if n == name)).count()
}

/// Does the token sequence occur? `*` in the pattern matches any single token.
pub fn has_token_sequence(src: &str, seq: &[String]) -> bool {
    let toks: Vec<String> = lex(src).iter().map(tok_text).collect();
    !seq.is_empty() && toks.windows(seq.len()).any(|w| w.iter().zip(seq).all(|(t, p)| p == "*" || t == p))
}

/// Is some method declared in the source and called from inside its own body (block or expression body)? Lexical, not a parser.
pub fn has_recursion(src: &str) -> bool {
    let toks = lex(src);
    let not_a_type = ["new", "return", "else", "case", "in", "is", "as", "throw", "await", "typeof", "nameof", "using"];
    for i in 1..toks.len().saturating_sub(1) {
        let (Tok::Ident(name), Tok::Punct('(')) = (&toks[i], &toks[i + 1]) else { continue };
        if !matches!(&toks[i - 1], Tok::Ident(t) if !not_a_type.contains(&t.as_str())) {
            continue;
        }
        // the end of the parameter list
        let mut depth = 0i32;
        let mut j = i + 1;
        while j < toks.len() {
            match toks[j] {
                Tok::Punct('(') => depth += 1,
                Tok::Punct(')') => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            j += 1;
        }
        let body: &[Tok] = match (toks.get(j + 1), toks.get(j + 2)) {
            (Some(Tok::Punct('{')), _) => {
                let mut d = 0i32;
                let mut k = j + 1;
                while k < toks.len() {
                    match toks[k] {
                        Tok::Punct('{') => d += 1,
                        Tok::Punct('}') => {
                            d -= 1;
                            if d == 0 {
                                break;
                            }
                        }
                        _ => {}
                    }
                    k += 1;
                }
                &toks[j + 2..k.min(toks.len())]
            }
            (Some(Tok::Punct('=')), Some(Tok::Punct('>'))) => {
                let mut k = j + 3;
                while k < toks.len() && toks[k] != Tok::Punct(';') {
                    k += 1;
                }
                &toks[j + 3..k.min(toks.len())]
            }
            _ => continue,
        };
        if body.windows(2).any(|w| matches!((&w[0], &w[1]), (Tok::Ident(n), Tok::Punct('(')) if n == name)) {
            return true;
        }
    }
    false
}

/// Lines such as `15: Blue and Red`: map each leading whole number to its line, then check every number in a range
/// against the first label whose `multipleOf` list divides it. Used for FizzBuzz-shaped output.
fn check_number_labels(rule: &Value, stdout: &str) -> (bool, String) {
    let from = rule.get("from").and_then(Value::as_i64).unwrap_or(1);
    let to = rule.get("to").and_then(Value::as_i64).unwrap_or(from);
    let labels = rule.get("labels").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut by_number: BTreeMap<i64, String> = BTreeMap::new();
    for line in stdout.lines() {
        let t = line.trim_start();
        let digits: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() || t[digits.len()..].starts_with(|c: char| c.is_ascii_digit()) {
            continue;
        }
        if let Ok(n) = digits.parse::<i64>() {
            by_number.entry(n).or_insert_with(|| t.to_lowercase());
        }
    }
    let words = |l: &Value, k: &str| -> Vec<String> { l.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect()).unwrap_or_default() };
    for n in from..=to {
        let Some(line) = by_number.get(&n) else { return (false, format!("a line for {n} is missing")) };
        let label = labels.iter().find(|l| l.get("multipleOf").and_then(Value::as_array).map(|m| m.iter().filter_map(Value::as_i64).all(|d| d != 0 && n % d == 0)).unwrap_or(true));
        if let Some(l) = label {
            if !words(l, "has").iter().all(|w| line.contains(w.as_str())) || words(l, "hasNot").iter().any(|w| line.contains(w.as_str())) {
                return (false, format!("the label for {n} is not right"));
            }
        }
    }
    (true, format!("every number from {from} to {to} has the right label"))
}

pub fn has_identifier(src: &str, name: &str) -> bool {
    lex(src).iter().any(|t| matches!(t, Tok::Ident(n) if n == name))
}

// ---------- results ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Pass,
    CompileError,
    RuntimeError,
    Timeout,
    OutputLimit,
    WrongOutput,
    MissingObjective,
    NeedsSelfAssessment,
    Error,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CaseResult {
    pub name: String,
    pub passed: bool,
    pub hidden: bool,
    pub input: Option<String>,
    pub expected: Option<String>,
    pub actual: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RuleResult {
    pub rule: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Grade {
    pub status: Status,
    pub message: String,
    pub cases: Vec<CaseResult>,
    pub rules: Vec<RuleResult>,
    pub diagnostics: Vec<Diagnostic>,
    pub lexical_checks_used: bool,
}

impl Grade {
    pub fn new(status: Status, message: impl Into<String>) -> Grade {
        Grade { status, message: message.into(), cases: vec![], rules: vec![], diagnostics: vec![], lexical_checks_used: false }
    }
    pub fn passed(&self) -> bool {
        self.status == Status::Pass
    }
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

// ---------- console-io / source-check ----------

pub struct Case {
    pub name: String,
    pub input: String,
    pub expected: Value,
    pub matcher: Matcher,
    pub tolerance: f64,
    pub hidden: bool,
    /// Words that must not appear in the output (case-insensitive), for answers that are only right when the others are absent.
    pub forbidden: Vec<String>,
}

pub struct ConsoleSpec {
    pub cases: Vec<Case>,
    pub rules: Vec<Value>,
    /// For programs that by design keep asking until the player quits: a run that is stopped by the time or output cap, or that
    /// crashes by reading past the end of the input, counts as "the program ran until the input ran out". Compile errors, other
    /// crashes and the output checks themselves still apply.
    pub endless: bool,
}

/// Normalise a run of an `endless` program: being stopped for running on, or failing on a missing line of input, is expected.
fn tame_endless(r: RunResult) -> RunResult {
    match r.status {
        RunStatus::TimedOut | RunStatus::OutputLimit => RunResult { status: RunStatus::Exited, exit_code: Some(0), ..r },
        RunStatus::Exited if r.exit_code.unwrap_or(0) != 0 && (r.stderr.contains("NullReferenceException") || r.stderr.contains("ArgumentNullException")) => {
            RunResult { exit_code: Some(0), stderr: String::new(), ..r }
        }
        _ => r,
    }
}

pub fn parse_console_spec(params: Option<&Value>) -> Result<ConsoleSpec, String> {
    let p = params.ok_or("this task has no test cases yet")?;
    let mut cases = Vec::new();
    for (i, c) in p.get("cases").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]).iter().enumerate() {
        let matcher = Matcher::parse(c.get("matcher").and_then(Value::as_str).unwrap_or("normalized-whitespace")).ok_or("unknown matcher")?;
        cases.push(Case {
            name: c.get("name").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("Case {}", i + 1)),
            input: c.get("input").and_then(Value::as_str).unwrap_or("").to_string(),
            expected: c.get("expected").cloned().ok_or("every case needs an expected value")?,
            matcher,
            tolerance: c.get("tolerance").and_then(Value::as_f64).unwrap_or(0.0),
            hidden: c.get("hidden").and_then(Value::as_bool).unwrap_or(false),
            forbidden: c.get("forbidden").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect()).unwrap_or_default(),
        });
    }
    let rules = p.get("rules").and_then(Value::as_array).cloned().unwrap_or_default();
    if cases.is_empty() && rules.is_empty() {
        return Err("this task has no gradable checks yet".into());
    }
    if cases.len() > 40 || rules.len() > 40 {
        return Err("too many checks".into());
    }
    let endless = p.get("endless").and_then(Value::as_bool).unwrap_or(false);
    Ok(ConsoleSpec { cases, rules, endless })
}

fn eval_rule(rule: &Value, stdout: &str, stderr: &str, exit_code: Option<i64>, sources: &str, lexical: &mut bool) -> RuleResult {
    let kind = rule.get("kind").and_then(Value::as_str).unwrap_or("");
    let num = |k: &str| rule.get(k).and_then(Value::as_u64);
    let text = |k: &str| rule.get(k).and_then(Value::as_str).unwrap_or("");
    let lines = normalize_lines(stdout).split('\n').filter(|l| !l.trim().is_empty()).count();
    let (passed, detail) = match kind {
        "stdout-nonempty" => (!stdout.trim().is_empty(), "the program printed something".to_string()),
        "stdout-differs-from" => (!stdout.trim().is_empty() && collapse_ws(stdout) != collapse_ws(text("value")), format!("the output is not just \"{}\"", text("value"))),
        "stdout-contains" => (stdout.contains(text("value")), format!("the output contains \"{}\"", text("value"))),
        "stdout-lines" => (lines as u64 >= num("min").unwrap_or(1), format!("at least {} lines of output (found {lines})", num("min").unwrap_or(1))),
        "exit-code" => (exit_code == rule.get("equals").and_then(Value::as_i64), format!("exit code is {}", rule.get("equals").and_then(Value::as_i64).unwrap_or(0))),
        "no-stderr" => (stderr.trim().is_empty(), "nothing was written to the error stream".to_string()),
        "invocation-count" => {
            *lexical = true;
            let target = text("target");
            let n = count_invocations(sources, target);
            (
                n as u64 >= num("min").unwrap_or(1) && num("max").is_none_or(|m| n as u64 <= m),
                format!("{target}(…) is called at least {} times in your code (found {n})", num("min").unwrap_or(1)),
            )
        }
        "comment-count" => {
            *lexical = true;
            let (_, line, block) = lex_full(sources);
            let style = rule.get("style").and_then(Value::as_str).unwrap_or("any");
            let n = match style {
                "line" => line,
                "block" => block,
                _ => line + block,
            };
            (n as u64 >= num("min").unwrap_or(1), format!("your code has at least {} {} comment(s) (found {n})", num("min").unwrap_or(1), match style { "line" => "// line", "block" => "/* block */", _ => "" }))
        }
        "identifier-absent" => {
            *lexical = true;
            let names: Vec<String> = match rule.get("names").and_then(Value::as_array) {
                Some(a) => a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                None => vec![text("name").to_string()],
            };
            (!names.iter().any(|a| has_identifier(sources, a)), format!("your code does not use {}", names.iter().map(|a| format!("`{a}`")).collect::<Vec<_>>().join(" or ")))
        }
        "identifier-count" => {
            *lexical = true;
            let n = count_identifier(sources, text("name"));
            (n as u64 >= num("min").unwrap_or(1), format!("`{}` appears at least {} times in your code (found {n})", text("name"), num("min").unwrap_or(1)))
        }
        "token-sequence" => {
            *lexical = true;
            let to_seq = |a: &Vec<Value>| -> Vec<String> { a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect() };
            // `alts` lists alternative sequences (any one satisfies the check); `seq` is the single-sequence form.
            let mut options: Vec<Vec<String>> = rule.get("alts").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_array).map(to_seq).collect()).unwrap_or_default();
            if let Some(a) = rule.get("seq").and_then(Value::as_array) {
                options.push(to_seq(a));
            }
            let found = options.iter().any(|seq| has_token_sequence(sources, seq));
            // `absent: true` turns the check around: none of the sequences may appear.
            if rule.get("absent").and_then(Value::as_bool).unwrap_or(false) {
                (!found, format!("your code has no `{}`", text("show")))
            } else {
                (found, format!("your code declares `{}`", text("show")))
            }
        }
        "recursive-method" => {
            *lexical = true;
            (has_recursion(sources), "a method calls itself".to_string())
        }
        "number-labels" => {
            let (ok, d) = check_number_labels(rule, stdout);
            (ok, d)
        }
        "identifier-present" => {
            *lexical = true;
            // `names` lists alternatives: any one of them satisfies the check.
            let alts: Vec<String> = match rule.get("names").and_then(Value::as_array) {
                Some(a) => a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                None => vec![text("name").to_string()],
            };
            (alts.iter().any(|a| has_identifier(sources, a)), format!("your code uses {}", alts.iter().map(|a| format!("`{a}`")).collect::<Vec<_>>().join(" or ")))
        }
        "assignment-count" => {
            *lexical = true;
            let n = count_assignments(sources);
            (n as u64 >= num("min").unwrap_or(1), format!("your code has at least {} assignments or initialisers (found {n})", num("min").unwrap_or(1)))
        }
        other => (false, format!("unknown check \"{other}\"")),
    };
    RuleResult { rule: kind.to_string(), passed, detail }
}

/// Grade a console task. `run` executes the built program with the given stdin. `sources` is the concatenated learner source.
pub fn grade_console(spec: &ConsoleSpec, sources: &str, mut run: impl FnMut(&str) -> Result<RunResult, String>) -> Grade {
    let mut g = Grade::new(Status::Pass, "");
    let mut first_failure: Option<Status> = None;
    // A non-zero exit code is a failure unless the task explicitly checks the exit code itself.
    let allow_nonzero = spec.rules.iter().any(|r| r.get("kind").and_then(Value::as_str) == Some("exit-code"));
    let crashed = |r: &RunResult| matches!(r.status, RunStatus::Exited) && !allow_nonzero && r.exit_code.unwrap_or(0) != 0;
    let crash_note = |r: &RunResult| match r.stderr.lines().find(|l| !l.trim().is_empty()) {
        Some(l) => format!("The program crashed: {}", clip(l, 200)),
        None => format!("The program ended with exit code {}.", r.exit_code.unwrap_or(0)),
    };
    let note_fail = |s: Status, slot: &mut Option<Status>| {
        if slot.is_none() {
            *slot = Some(s);
        }
    };
    let mut runs: Vec<RunResult> = Vec::new();
    for c in &spec.cases {
        let r = match run(&c.input) {
            Ok(r) if spec.endless => tame_endless(r),
            Ok(r) => r,
            Err(e) => return Grade::new(Status::Error, e),
        };
        let (passed, note, status) = match r.status {
            RunStatus::TimedOut => (false, Some("The program ran too long and was stopped.".to_string()), Some(Status::Timeout)),
            RunStatus::OutputLimit => (false, Some("The program printed too much and was stopped.".to_string()), Some(Status::OutputLimit)),
            RunStatus::Cancelled => (false, Some("Stopped.".to_string()), Some(Status::Error)),
            RunStatus::Exited if crashed(&r) => (false, Some(crash_note(&r)), Some(Status::RuntimeError)),
            RunStatus::Exited => match matches(c.matcher, &c.expected, &r.stdout, c.tolerance) {
                Ok(true) if c.forbidden.iter().any(|w| r.stdout.to_lowercase().contains(w.as_str())) => (false, None, Some(Status::WrongOutput)),
                Ok(true) => (true, None, None),
                Ok(false) => (false, None, Some(Status::WrongOutput)),
                Err(e) => return Grade::new(Status::Error, format!("This task's test is broken: {e}")),
            },
        };
        if !passed {
            note_fail(status.clone().unwrap_or(Status::WrongOutput), &mut first_failure);
        }
        g.cases.push(CaseResult {
            name: c.name.clone(),
            passed,
            hidden: c.hidden,
            input: (!c.hidden).then(|| clip(&c.input, 500)),
            expected: (!c.hidden).then(|| clip(&match &c.expected { Value::String(s) => s.clone(), v => v.to_string() }, 1000)),
            actual: (!c.hidden).then(|| clip(&r.stdout, 1000)),
            note,
        });
        runs.push(r);
    }
    if spec.cases.is_empty() && !spec.rules.is_empty() {
        let r = match run("") {
            Ok(r) if spec.endless => tame_endless(r),
            Ok(r) => r,
            Err(e) => return Grade::new(Status::Error, e),
        };
        match r.status {
            RunStatus::TimedOut => note_fail(Status::Timeout, &mut first_failure),
            RunStatus::OutputLimit => note_fail(Status::OutputLimit, &mut first_failure),
            RunStatus::Cancelled => note_fail(Status::Error, &mut first_failure),
            RunStatus::Exited if crashed(&r) => note_fail(Status::RuntimeError, &mut first_failure),
            RunStatus::Exited => {}
        }
        runs.push(r);
    }
    // Every rule must hold for every run (each case), not only the last one.
    let mut lexical = false;
    for rule in &spec.rules {
        let mut combined: Option<RuleResult> = None;
        for r in &runs {
            let rr = eval_rule(rule, &r.stdout, &r.stderr, r.exit_code, sources, &mut lexical);
            combined = match combined {
                None => Some(rr),
                Some(prev) if !prev.passed => Some(prev),
                Some(_) => Some(rr),
            };
        }
        if let Some(rr) = combined {
            if !rr.passed {
                note_fail(Status::MissingObjective, &mut first_failure);
            }
            g.rules.push(rr);
        }
    }
    g.lexical_checks_used = lexical;
    match first_failure {
        None => {
            g.status = Status::Pass;
            g.message = "All checks passed.".into();
        }
        Some(s) => {
            g.message = match &s {
                Status::WrongOutput => {
                    let n = g.cases.iter().filter(|c| !c.passed).count();
                    format!("The output is not right yet: {n} of {} test{} did not match.", g.cases.len(), if g.cases.len() == 1 { "" } else { "s" })
                }
                Status::MissingObjective => "The program runs, but one of the task's objectives is not met yet.".into(),
                Status::Timeout => "The program ran too long and was stopped (check for an endless loop or waiting for input).".into(),
                Status::OutputLimit => "The program printed far too much output and was stopped.".into(),
                Status::RuntimeError => "The program crashed while running.".into(),
                _ => "Something went wrong while checking.".into(),
            };
            g.status = s;
        }
    }
    g
}

// ---------- knowledge checks ----------

fn norm_answer(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace() || *c == '.' || *c == '#')
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Questions as shown to the learner: answers are removed.
pub fn knowledge_questions(params: Option<&Value>) -> Result<Vec<Value>, String> {
    let qs = params.and_then(|p| p.get("questions")).and_then(Value::as_array).ok_or("this knowledge check has no questions yet")?;
    Ok(qs
        .iter()
        .map(|q| {
            let mut o = serde_json::Map::new();
            for k in ["id", "type", "prompt", "options"] {
                if let Some(v) = q.get(k) {
                    o.insert(k.into(), v.clone());
                }
            }
            Value::Object(o)
        })
        .collect())
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeResult {
    pub passed: bool,
    pub correct: usize,
    pub total: usize,
    /// Per-question correctness. The correct answers are never returned.
    pub per_question: BTreeMap<String, bool>,
}

pub fn grade_knowledge(params: Option<&Value>, answers: &BTreeMap<String, Value>) -> Result<KnowledgeResult, String> {
    let qs = params.and_then(|p| p.get("questions")).and_then(Value::as_array).ok_or("this knowledge check has no questions yet")?;
    let mut per = BTreeMap::new();
    for q in qs {
        let id = q.get("id").and_then(Value::as_str).ok_or("question without id")?.to_string();
        let given = answers.get(&id);
        let ok = match (q.get("type").and_then(Value::as_str), given) {
            (Some("true-false"), Some(Value::Bool(b))) => q.get("answer").and_then(Value::as_bool) == Some(*b),
            (Some("choice"), Some(Value::Number(n))) => q.get("correct").and_then(Value::as_u64) == n.as_u64(),
            (Some("short"), Some(Value::String(s))) => {
                let g = norm_answer(s);
                !g.is_empty() && q.get("accepted").and_then(Value::as_array).is_some_and(|a| a.iter().filter_map(Value::as_str).any(|x| norm_answer(x) == g))
            }
            _ => false,
        };
        per.insert(id, ok);
    }
    let correct = per.values().filter(|v| **v).count();
    Ok(KnowledgeResult { passed: correct == per.len() && !per.is_empty(), correct, total: per.len(), per_question: per })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ran(stdout: &str) -> RunResult {
        RunResult { status: RunStatus::Exited, exit_code: Some(0), stdout: stdout.into(), stderr: String::new(), truncated: false, elapsed_ms: 1 }
    }

    #[test]
    fn matchers_behave() {
        let s = |v: &str| Value::String(v.into());
        assert!(matches(Matcher::Exact, &s("a\nb"), "a\r\nb\r\n\r\n", 0.0).unwrap());
        assert!(!matches(Matcher::Exact, &s("a b"), "a  b", 0.0).unwrap());
        assert!(matches(Matcher::NormalizedWhitespace, &s("a b\nc"), "a   b  \n c\n", 0.0).unwrap());
        assert!(!matches(Matcher::NormalizedWhitespace, &s("Hello"), "hello", 0.0).unwrap());
        assert!(matches(Matcher::CaseInsensitive, &s("Hello World"), "hello   WORLD\n", 0.0).unwrap());
        assert!(matches(Matcher::OrderedContains, &json!(["one", "two"]), "x one y two z", 0.0).unwrap());
        assert!(!matches(Matcher::OrderedContains, &json!(["one", "two"]), "two one", 0.0).unwrap());
        assert!(matches(Matcher::Regex, &s(r"^Total: \d+$"), "Total: 42", 0.0).unwrap());
        assert!(!matches(Matcher::Regex, &s(r"^\d+$"), "abc", 0.0).unwrap());
        assert!(matches(Matcher::Regex, &s("(a+)+$"), &format!("{}!", "a".repeat(5000)), 0.0).is_ok(), "pathological patterns finish quickly");
        assert!(matches(Matcher::Regex, &s("("), "x", 0.0).is_err());
        assert!(matches(Matcher::Numeric, &s("3.14"), "pi is about 3.1416", 0.01).unwrap());
        assert!(!matches(Matcher::Numeric, &s("3.14"), "3.5", 0.01).unwrap());
        assert!(matches(Matcher::Numeric, &s("1 2"), "1.0 2.0", 0.0).unwrap());
    }

    #[test]
    fn comments_are_counted_by_style_and_not_inside_strings() {
        let src = "// one
int a = 1; /* two */ string s = \"// not a comment\"; // three
";
        let (_, line, block) = lex_full(src);
        assert_eq!((line, block), (2, 1));
        let mut lexical = false;
        let rule = |style: &str, min: u64| serde_json::json!({"kind": "comment-count", "style": style, "min": min});
        assert!(eval_rule(&rule("block", 1), "", "", Some(0), src, &mut lexical).passed);
        assert!(!eval_rule(&rule("block", 2), "", "", Some(0), src, &mut lexical).passed);
        assert!(eval_rule(&rule("any", 3), "", "", Some(0), src, &mut lexical).passed);
        assert!(lexical);
    }

    #[test]
    fn review_fixes_numbers_echo_and_empty_expectations() {
        // a sentence-final period, ranges and signs do not hide numbers
        assert_eq!(numbers("Area: 12.5. Done"), vec![12.5]);
        assert_eq!(numbers("temp -3.5C, 2e3 and 1-3"), vec![-3.5, 2000.0, 1.0, -3.0]);
        assert!(matches(Matcher::NumericLast, &json!(12.5), "Total: 12.5.", 0.001).unwrap());
        // no number printed is wrong output, not a broken test; a malformed expectation is still broken
        assert_eq!(matches(Matcher::NumericLast, &json!(12.5), "Done", 0.001), Ok(false));
        assert!(matches(Matcher::NumericLast, &json!([1, 2]), "Done", 0.0).is_err());
        // contains-all refuses expectations that would pass on any output
        for bad in [json!([]), json!([1, 2]), json!(["ok", 3]), json!([""]), json!("")] {
            assert!(matches(Matcher::ContainsAll, &bad, "anything", 0.0).is_err(), "{bad}");
        }
        // the console's echo of typed lines is removed once each, in order
        assert_eq!(strip_echo("Enter a number: 
4
You typed four
", "4
"), "Enter a number: 
You typed four
");
        assert_eq!(strip_echo("4
4
", "4
"), "4
");
        assert!(!matches(Matcher::NumericContains, &json!(4), &strip_echo("4
", "4
"), 0.0).unwrap(), "a silent program cannot pass on its own input");
    }

    #[test]
    fn numeric_last_ignores_prompt_digits_and_contains_all_ignores_order() {
        let out = "Enter value 1: Enter value 2: Area: 12.5
";
        assert!(matches(Matcher::NumericLast, &json!(12.5), out, 0.001).unwrap());
        assert!(matches(Matcher::NumericLast, &json!("12.5"), out, 0.001).unwrap());
        assert!(!matches(Matcher::NumericLast, &json!(12), out, 0.001).unwrap());
        assert!(matches(Matcher::NumericLast, &json!([1, 2]), out, 0.0).is_err(), "needs exactly one number");
        assert!(matches(Matcher::ContainsAll, &json!(["b", "a"]), "a then b", 0.0).unwrap());
        assert!(!matches(Matcher::ContainsAll, &json!(["a", "c"]), "a then b", 0.0).unwrap());
    }

    #[test]
    fn assignments_are_counted_but_comparisons_and_compound_operators_are_not() {
        assert_eq!(count_assignments("int a = 1; a = 2; if (a == 2 && a != 3 && a <= 4 && a >= 0) { a += 1; } var f = x => x; string s = \"=\";"), 4);
        assert_eq!(count_assignments("// a = 1
int b = 2;"), 1);
    }

    #[test]
    fn number_matchers_for_loosely_formatted_output() {
        assert!(matches(Matcher::NumericContains, &json!([7, 1]), "Each shelf: 7, left for the drawer: 1", 0.0).unwrap());
        assert!(matches(Matcher::NumericContains, &json!([1, 7]), "1 left; 7 each", 0.0).unwrap());
        assert!(!matches(Matcher::NumericContains, &json!([7, 7]), "7 each", 0.0).unwrap(), "each printed number is used once");
        let mut lexical = false;
        let rule = json!({"kind": "identifier-present", "names": ["ForegroundColor", "BackgroundColor"]});
        assert!(eval_rule(&rule, "", "", Some(0), "Console.BackgroundColor = ConsoleColor.Red;", &mut lexical).passed);
        assert!(!eval_rule(&rule, "", "", Some(0), "Console.Title = \"x\";", &mut lexical).passed);
    }

    #[test]
    fn structural_rules_find_signatures_recursion_and_absent_loops() {
        let src = "int ReadValue(string text) { Console.Write(text); return int.Parse(Console.ReadLine()); }
int ReadValueBetween(string prompt, int min, int max) { return 0; }";
        let seq = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(has_token_sequence(src, &seq(&["int", "ReadValue", "(", "string", "*", ")"])));
        assert!(has_token_sequence(src, &seq(&["int", "ReadValueBetween", "(", "string", "*", ",", "int", "*", ",", "int", "*", ")"])));
        assert!(!has_token_sequence(src, &seq(&["void", "ReadValue"])));
        assert!(has_recursion("void Count(int n) { if (n == 0) return; Console.WriteLine(n); Count(n - 1); }
Count(10);"));
        assert!(has_recursion("int Fact(int n) => n <= 1 ? 1 : n * Fact(n - 1);"));
        assert!(!has_recursion("void Count(int n) { Console.WriteLine(n); }
Count(10);"), "a call from outside is not recursion");
        assert!(!has_recursion("void A(int n) { B(n); }
void B(int n) { }"));
        assert_eq!(count_identifier("new int[2]; new int[3]; // new", "new"), 2);
        let mut lexical = false;
        let no_loops = json!({"kind": "identifier-absent", "names": ["for", "while", "do", "foreach"]});
        assert!(eval_rule(&no_loops, "", "", Some(0), "void C(int n) { if (n > 0) { Console.WriteLine(n); C(n - 1); } }", &mut lexical).passed);
        assert!(!eval_rule(&no_loops, "", "", Some(0), "for (int i = 0; i < 3; i++) { }", &mut lexical).passed);
    }

    #[test]
    fn numbered_labels_are_checked_per_line() {
        let rule = json!({"kind": "number-labels", "from": 1, "to": 15, "labels": [
            {"multipleOf": [3, 5], "has": ["red", "blue"]}, {"multipleOf": [3], "has": ["red"], "hasNot": ["blue"]},
            {"multipleOf": [5], "has": ["blue"], "hasNot": ["red"]}, {"has": ["plain"], "hasNot": ["red", "blue"]}]});
        let good: String = (1..=15).map(|n| format!("{n}: {}
", if n % 15 == 0 { "Blue and Red" } else if n % 3 == 0 { "Red" } else if n % 5 == 0 { "Blue" } else { "Plain" })).collect();
        assert!(check_number_labels(&rule, &good).0);
        assert!(!check_number_labels(&rule, &good.replace("9: Red", "9: Plain")).0);
        assert!(!check_number_labels(&rule, &good.replace("15: Blue and Red", "15: Red")).0);
        assert!(!check_number_labels(&rule, &good.replace("7: Plain
", "")).0, "a missing line fails");
    }

    #[test]
    fn lexical_counts_ignore_comments_and_strings() {
        let src = r#"
            Console.WriteLine("a");
            // Console.WriteLine("commented");
            /* Console.WriteLine("block"); */
            var s = "Console.WriteLine(fake)";
            System.Console.WriteLine('x'.ToString());
            Console . WriteLine ( @"verbatim ""Console.WriteLine(""" );
            Other.Console.WriteLine("not ours");
            Console.WriteLine($"interp {1+1}");
            Console.Write("no");
        "#;
        assert_eq!(count_invocations(src, "Console.WriteLine"), 4);
        assert_eq!(count_invocations(src, "Console.Write"), 1);
        assert!(!has_identifier(src, "verbatim"), "identifier text inside strings is ignored");
        assert!(has_identifier("int total = 0;", "total"));
        assert_eq!(count_invocations("var x = \"\"\"raw Console.WriteLine(\"q\") \"\"\"; Console.WriteLine(1);", "Console.WriteLine"), 1);
    }

    #[test]
    fn forbidden_words_make_an_otherwise_matching_output_wrong() {
        let spec = parse_console_spec(Some(&json!({"cases": [{"input": "4", "expected": ["Tick"], "matcher": "ordered-contains", "forbidden": ["Tock"]}]}))).unwrap();
        assert!(grade_console(&spec, "", |_| Ok(ran("Enter a number: Tick
"))).passed());
        assert_eq!(grade_console(&spec, "", |_| Ok(ran("Tick
TOCK
"))).status, Status::WrongOutput, "case does not matter");
    }

    #[test]
    fn long_status_line_patterns_compile_with_ascii_classes() {
        let st = |n: u32| format!(r"boxes[^0-9A-Za-z_]+{n}[^0-9A-Za-z_]+3[^0-9A-Za-z_]+mass[^0-9A-Za-z_]+1\.1[0-9]{{0,7}}[^0-9A-Za-z_]+10[^0-9A-Za-z_]+space[^0-9A-Za-z_]+4\.05[0-9]{{0,7}}[^0-9A-Za-z_]+6");
        let pat = format!("(?is){}", (0..7).map(st).collect::<Vec<_>>().join(".*?"));
        assert!(pat.len() > 500 && pat.len() < 2000, "{}", pat.len());
        let line = |n: u32| format!("Boxes: {n}/3 Mass: 1.1/10 Space: 4.05/6
");
        let out: String = (0..7).map(line).collect();
        assert_eq!(matches(Matcher::Regex, &Value::String(pat), &out, 0.0), Ok(true));
    }

    #[test]
    fn token_sequence_accepts_alternatives() {
        let rule = json!({"kind": "token-sequence", "alts": [["(", "*", ",", "*", ")", "*", "="], ["=", "(", "*", ",", "*", ")"]], "show": "a pair"});
        let ok = |src: &str| eval_rule(&rule, "", "", Some(0), src, &mut false).passed;
        assert!(ok("(int, int) p = (1, 2);") && ok("var p = (1, 2);") && !ok("Foo(1, 2);"));
        let none = json!({"kind": "token-sequence", "absent": true, "alts": [["public", "*", "*", ";"], ["public", "*", "*", "="]], "show": "public field"});
        let clean = |src: &str| eval_rule(&none, "", "", Some(0), src, &mut false).passed;
        assert!(clean("class A { private int _x; public A() { } public int X() { return _x; } }") && !clean("class A { public int _x; }") && !clean("class A { public int _x = 3; }"));
    }

    #[test]
    fn endless_programs_may_run_on_or_fall_over_at_the_end_of_input() {
        let spec = parse_console_spec(Some(&json!({"endless": true, "cases": [{"input": "open
", "expected": ["Opened"], "matcher": "ordered-contains"}]}))).unwrap();
        let stopped = grade_console(&spec, "", |_| Ok(RunResult { status: RunStatus::OutputLimit, ..ran("Opened
prompt
prompt
") }));
        assert!(stopped.passed(), "{stopped:?}");
        let nre = grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(-532462766), stderr: "Unhandled exception. System.NullReferenceException".into(), ..ran("Opened
") }));
        assert!(nre.passed(), "{nre:?}");
        let other = grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(-532462766), stderr: "Unhandled exception. System.Exception: boom".into(), ..ran("Opened
") }));
        assert_eq!(other.status, Status::RuntimeError, "only the end-of-input failures are forgiven");
        let wrong = grade_console(&spec, "", |_| Ok(RunResult { status: RunStatus::TimedOut, ..ran("nothing useful") }));
        assert_eq!(wrong.status, Status::WrongOutput, "the output is still checked");
        let strict = parse_console_spec(Some(&json!({"cases": [{"input": "", "expected": ["x"], "matcher": "ordered-contains"}]}))).unwrap();
        assert_eq!(grade_console(&strict, "", |_| Ok(RunResult { status: RunStatus::TimedOut, ..ran("x") })).status, Status::Timeout, "without the flag a timeout still fails");
    }

    #[test]
    fn console_cases_pass_and_fail_with_the_right_status() {
        let spec = parse_console_spec(Some(&json!({"cases": [
            {"input": "RB", "expected": "The kettle is on.\nWho is the tea for?\nNoted: RB gets tea."},
            {"input": "Ada", "expected": "The kettle is on.\nWho is the tea for?\nNoted: Ada gets tea.", "hidden": true}
        ]})))
        .unwrap();
        let good = |input: &str| Ok(ran(&format!("The kettle is on.\nWho is the tea for?\nNoted: {} gets tea.\n", input.trim())));
        let g = grade_console(&spec, "", good);
        assert!(g.passed(), "{g:?}");
        assert!(g.cases[1].hidden && g.cases[1].expected.is_none() && g.cases[1].actual.is_none(), "hidden cases reveal nothing");
        let g = grade_console(&spec, "", |i| Ok(ran(&format!("The kettle is on.\nWho is the tea for?\nNoted: {} gets tea.", if i.contains("Ada") { "x" } else { i.trim() }))));
        assert_eq!(g.status, Status::WrongOutput);
        assert!(g.cases[0].passed && !g.cases[1].passed && g.cases[1].expected.is_none());
        let g = grade_console(&spec, "", |_| Ok(RunResult { status: RunStatus::TimedOut, exit_code: None, ..ran("") }));
        assert_eq!(g.status, Status::Timeout);
        let g = grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(-532462766), stderr: "Unhandled exception. System.Exception: boom".into(), ..ran("") }));
        assert_eq!(g.status, Status::RuntimeError);
        assert!(g.cases[0].note.as_deref().unwrap().contains("boom"));
        let g = grade_console(&spec, "", |_| Ok(RunResult { status: RunStatus::OutputLimit, ..ran("") }));
        assert_eq!(g.status, Status::OutputLimit);
        let g = grade_console(&spec, "", |_| Err("could not start".into()));
        assert_eq!(g.status, Status::Error);
    }

    #[test]
    fn rules_cover_the_chapter_3_objectives() {
        let hello = parse_console_spec(Some(&json!({"rules": [{"kind": "stdout-nonempty"}, {"kind": "stdout-differs-from", "value": "Hello, World!"}]}))).unwrap();
        assert!(grade_console(&hello, "", |_| Ok(ran("Greetings!\n"))).passed());
        assert_eq!(grade_console(&hello, "", |_| Ok(ran("Hello, World!\n"))).status, Status::MissingObjective);
        assert_eq!(grade_console(&hello, "", |_| Ok(ran(""))).status, Status::MissingObjective);
        let five = parse_console_spec(Some(&json!({"rules": [{"kind": "invocation-count", "target": "Console.WriteLine", "min": 5}, {"kind": "stdout-lines", "min": 5}]}))).unwrap();
        let src5 = "Console.WriteLine(1);".repeat(5);
        let out5 = "1\n2\n3\n4\n5\n";
        let g = grade_console(&five, &src5, |_| Ok(ran(out5)));
        assert!(g.passed() && g.lexical_checks_used, "{g:?}");
        // five lines printed by one loop do not satisfy a five-statement objective
        let g = grade_console(&five, "for (int i=0;i<5;i++) Console.WriteLine(i);", |_| Ok(ran(out5)));
        assert_eq!(g.status, Status::MissingObjective);
        assert!(!g.rules[0].passed && g.rules[1].passed);
        // statements that are only in comments do not count
        let g = grade_console(&five, &"// Console.WriteLine(1);\n".repeat(5), |_| Ok(ran(out5)));
        assert_eq!(g.status, Status::MissingObjective);
    }

    #[test]
    fn a_failing_exit_code_is_a_failure_even_without_error_output() {
        let spec = parse_console_spec(Some(&json!({"cases": [{"input": "", "expected": "ok"}]}))).unwrap();
        let g = grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(1), ..ran("ok
") }));
        assert_eq!(g.status, Status::RuntimeError, "{g:?}");
        assert!(g.cases[0].note.as_deref().unwrap().contains("exit code 1"));
        // a task that checks the exit code itself decides what is acceptable
        let spec = parse_console_spec(Some(&json!({"cases": [{"input": "", "expected": "ok"}], "rules": [{"kind": "exit-code", "equals": 3}]}))).unwrap();
        assert!(grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(3), ..ran("ok") })).passed());
        assert_eq!(grade_console(&spec, "", |_| Ok(RunResult { exit_code: Some(0), ..ran("ok") })).status, Status::MissingObjective);
        let rules_only = parse_console_spec(Some(&json!({"rules": [{"kind": "stdout-nonempty"}]}))).unwrap();
        assert_eq!(grade_console(&rules_only, "", |_| Ok(RunResult { exit_code: Some(2), ..ran("x") })).status, Status::RuntimeError);
    }

    #[test]
    fn rules_must_hold_for_every_case_not_only_the_last() {
        let spec = parse_console_spec(Some(&json!({
            "cases": [{"input": "a", "expected": "A"}, {"input": "b", "expected": "B"}],
            "rules": [{"kind": "no-stderr"}]
        })))
        .unwrap();
        // the first run writes to stderr but still prints the right answer; the last run is clean
        let g = grade_console(&spec, "", |i| Ok(RunResult { stderr: if i == "a" { "warning".into() } else { String::new() }, ..ran(&i.to_uppercase()) }));
        assert_eq!(g.status, Status::MissingObjective, "{g:?}");
        assert!(!g.rules[0].passed);
        let g = grade_console(&spec, "", |i| Ok(ran(&i.to_uppercase())));
        assert!(g.passed());
        assert_eq!(g.rules.len(), 1, "one result per rule, not one per run");
    }

    #[test]
    fn broken_or_empty_specs_are_reported() {
        assert!(parse_console_spec(None).is_err());
        assert!(parse_console_spec(Some(&json!({}))).is_err());
        assert!(parse_console_spec(Some(&json!({"cases": [{"input": "x"}]}))).is_err());
        assert!(parse_console_spec(Some(&json!({"cases": [{"input": "x", "expected": "y", "matcher": "magic"}]}))).is_err());
        let spec = parse_console_spec(Some(&json!({"cases": [{"input": "", "expected": "(", "matcher": "regex"}]}))).unwrap();
        assert_eq!(grade_console(&spec, "", |_| Ok(ran("x"))).status, Status::Error);
    }

    fn kc() -> Value {
        json!({"questions": [
            {"id": "q1", "type": "true-false", "prompt": "?", "answer": false},
            {"id": "q2", "type": "short", "prompt": "?", "accepted": [".net", "dotnet", "dot net"]},
            {"id": "q3", "type": "choice", "prompt": "?", "options": ["a", "b"], "correct": 1}
        ]})
    }

    #[test]
    fn knowledge_questions_never_reveal_answers() {
        let qs = knowledge_questions(Some(&kc())).unwrap();
        let text = serde_json::to_string(&qs).unwrap();
        assert!(!text.contains("accepted") && !text.contains("\"answer\"") && !text.contains("correct"), "{text}");
        assert_eq!(qs.len(), 3);
    }

    #[test]
    fn knowledge_grading_is_strict_but_forgiving_about_form() {
        let p = kc();
        let a = |pairs: &[(&str, Value)]| pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect::<BTreeMap<_, _>>();
        let r = grade_knowledge(Some(&p), &a(&[("q1", json!(false)), ("q2", json!("  .NET ")), ("q3", json!(1))])).unwrap();
        assert!(r.passed && r.correct == 3);
        let r = grade_knowledge(Some(&p), &a(&[("q1", json!(false)), ("q2", json!("Dot  Net!")), ("q3", json!(1))])).unwrap();
        assert!(r.passed, "case, spacing and punctuation are ignored");
        let r = grade_knowledge(Some(&p), &a(&[("q1", json!(true)), ("q2", json!("java")), ("q3", json!(0))])).unwrap();
        assert!(!r.passed && r.correct == 0);
        let r = grade_knowledge(Some(&p), &a(&[("q1", json!(false))])).unwrap();
        assert!(!r.passed && r.correct == 1, "unanswered questions are wrong");
        let r = grade_knowledge(Some(&p), &a(&[("q1", json!("false")), ("q2", json!("")), ("q3", json!(null))])).unwrap();
        assert!(!r.passed && r.correct == 0, "wrong types and blanks never pass");
        assert!(grade_knowledge(None, &a(&[])).is_err());
    }
}
