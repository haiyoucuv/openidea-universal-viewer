use openidea_plugin::{
    host::{self, Invocation, Project},
    register_plugin, Error, FileKind, LogLevel, NotificationLevel, Plugin,
};

const CMD_COMPRESS_TO_ZIP: &str = "compress-to-zip";

/// Auditable, zero-shell-interpolation Python fallback for systems where `tar`
/// is GNU tar (Linux) rather than libarchive bsdtar (Windows 10/11, macOS).
const PY_ZIP_SCRIPT: &str = r#"import os, sys, zipfile
out, base, items = sys.argv[1], sys.argv[2], sys.argv[3:]
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for rel in items:
        full = os.path.join(base, rel)
        if os.path.isdir(full):
            added = False
            for root, dirs, files in os.walk(full):
                dirs.sort()
                files.sort()
                arc_dir = os.path.relpath(root, base).replace(os.sep, "/").rstrip("/") + "/"
                if not dirs and not files:
                    zf.writestr(zipfile.ZipInfo(arc_dir), b"")
                    added = True
                for f in files:
                    fp = os.path.join(root, f)
                    zf.write(fp, os.path.relpath(fp, base).replace(os.sep, "/"))
                    added = True
            if not added:
                zf.writestr(zipfile.ZipInfo(rel.replace(os.sep, "/").rstrip("/") + "/"), b"")
        else:
            zf.write(full, rel.replace(os.sep, "/"))
"#;

#[derive(Default)]
pub struct UniversalViewerPlugin;

impl Plugin for UniversalViewerPlugin {
    fn run_command(
        &mut self,
        id: &str,
        ctx: &Invocation,
        arg: Option<&str>,
    ) -> Result<Option<String>, Error> {
        match id {
            CMD_COMPRESS_TO_ZIP => compress_to_zip(ctx, arg),
            other => Err(Error::Invalid(format!("unknown command: {other}"))),
        }
    }
}

register_plugin!(UniversalViewerPlugin);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Lang {
    Zh,
    Ja,
    En,
}

fn current_lang() -> Lang {
    let locale = host::locale().to_ascii_lowercase();
    if locale.starts_with("zh") {
        Lang::Zh
    } else if locale.starts_with("ja") {
        Lang::Ja
    } else {
        Lang::En
    }
}

#[derive(Debug, PartialEq, Eq)]
struct ArchivePlan {
    parent_dir: String,
    rel_entries: Vec<String>,
    base_name: String,
}

fn compress_to_zip(ctx: &Invocation, arg: Option<&str>) -> Result<Option<String>, Error> {
    let lang = current_lang();

    let raw_paths = collect_selected_paths(ctx, arg);
    if raw_paths.is_empty() {
        notify_warn(
            lang,
            ("未选中文件", "ファイルが選択されていません", "Nothing Selected"),
            (
                "请在文件栏中先选择至少一个文件或文件夹。",
                "プロジェクトツリーで 1 つ以上のファイルまたはフォルダーを選択してください。",
                "Select at least one file or folder in the Project view first.",
            ),
        );
        return Ok(None);
    }

    let project = host::invoking_project()
        .or_else(|| raw_paths.first().and_then(|p| host::project_of(p)));
    let Some(project) = project else {
        notify_error(
            lang,
            ("打包失败", "ZIP 圧縮に失敗しました", "Compress to ZIP Failed"),
            (
                "未找到打开的项目上下文，无法确定打包目录。",
                "開いているプロジェクトが見つからないため、出力先を特定できません。",
                "No open project context was found for the selected files.",
            ),
        );
        return Ok(None);
    };

    let project_root = normalize_path(&project.root()?);
    let selected = dedupe_and_prune_descendants(&raw_paths);

    // Ensure every selected item sits strictly inside the project root so its
    // sibling parent directory is inside the project.
    for path in &selected {
        if !is_strictly_inside(path, &project_root) {
            notify_warn(
                lang,
                ("无法打包根目录", "ルートフォルダーは圧縮できません", "Cannot Compress Project Root"),
                (
                    "无法在项目根目录外创建压缩包，请选择项目内的文件或文件夹。",
                    "プロジェクトルートの外には ZIP を作成できません。プロジェクト内のファイルまたはフォルダーを選択してください。",
                    "Cannot create a ZIP outside the project root. Select files or folders inside the project instead.",
                ),
            );
            return Ok(None);
        }
    }

    let is_single_dir = if selected.len() == 1 {
        matches!(project.stat(&selected[0]), Ok(stat) if stat.kind == FileKind::Directory)
    } else {
        false
    };

    let Some(plan) = build_archive_plan(&selected, is_single_dir) else {
        notify_error(
            lang,
            ("打包失败", "ZIP 圧縮に失敗しました", "Compress to ZIP Failed"),
            (
                "无法计算选中文件的公共同级目录。",
                "選択した項目の共通ディレクトリを特定できませんでした。",
                "Could not determine a common sibling directory for the selected paths.",
            ),
        );
        return Ok(None);
    };

    if !is_same_or_inside(&plan.parent_dir, &project_root) {
        notify_warn(
            lang,
            ("无法打包", "圧縮できません", "Cannot Compress Selection"),
            (
                "选中项的同级目录超出当前项目范围。",
                "選択項目の親ディレクトリがプロジェクト範囲外です。",
                "The sibling directory of the selection is outside the open project.",
            ),
        );
        return Ok(None);
    }

    let zip_path = choose_unique_zip_path(&project, &plan.parent_dir, &plan.base_name)?;
    let zip_name = file_name(&zip_path);

    let task_title = match lang {
        Lang::Zh => format!("正在打包 {zip_name}…"),
        Lang::Ja => format!("{zip_name} を作成中…"),
        Lang::En => format!("Compressing {zip_name}…"),
    };
    let task = host::begin_task(&task_title, true);
    let count = plan.rel_entries.len();
    let progress_msg = match lang {
        Lang::Zh => format!("共 {count} 个项目"),
        Lang::Ja => format!("{count} 件を圧縮中"),
        Lang::En => format!("Archiving {count} item{}", if count == 1 { "" } else { "s" }),
    };
    task.report(0, None, Some(&progress_msg));

    match create_zip_via_process(&project, &zip_path, &plan.parent_dir, &plan.rel_entries) {
        Ok(()) => {
            drop(task);
            let size_text = project
                .stat(&zip_path)
                .ok()
                .map(|s| format_bytes(s.size))
                .unwrap_or_default();

            let _ = host::select_in_project_view("project", &zip_path, Some(true));

            let (title, body) = match lang {
                Lang::Zh => (
                    "打包完成",
                    if size_text.is_empty() {
                        format!("已在同级目录创建 {zip_name}（{count} 个项目）")
                    } else {
                        format!("已在同级目录创建 {zip_name}（{count} 个项目，{size_text}）")
                    },
                ),
                Lang::Ja => (
                    "ZIP を作成しました",
                    if size_text.is_empty() {
                        format!("{zip_name} を作成しました（{count} 件）")
                    } else {
                        format!("{zip_name} を作成しました（{count} 件、{size_text}）")
                    },
                ),
                Lang::En => (
                    "ZIP Created",
                    if size_text.is_empty() {
                        format!(
                            "Created {zip_name} ({count} item{})",
                            if count == 1 { "" } else { "s" }
                        )
                    } else {
                        format!(
                            "Created {zip_name} ({count} item{}, {size_text})",
                            if count == 1 { "" } else { "s" }
                        )
                    },
                ),
            };
            host::notify(NotificationLevel::Info, title, &body);
            Ok(None)
        }
        Err(ZipRunError::PermissionDenied) => {
            drop(task);
            notify_warn(
                lang,
                (
                    "需要启用打包权限",
                    "ZIP 圧縮の権限が必要です",
                    "Permission Required for ZIP Compression",
                ),
                (
                    "打包为 ZIP 需要启用可选权限 process:tar（Windows / macOS）或 process:python3（Linux）。请前往「设置 → 插件 → 万能文件预览器」开启对应权限后重试。",
                    "ZIP に圧縮するにはオプション権限 process:tar（Windows / macOS）または process:python3（Linux）が必要です。「設定 → プラグイン → ユニバーサルファイルビューアー」で有効にして再試行してください。",
                    "Compress to ZIP requires the optional capability process:tar (Windows/macOS) or process:python3 (Linux). Enable it in Settings → Plugins → Universal File Viewer and try again.",
                ),
            );
            Ok(None)
        }
        Err(ZipRunError::Cancelled) => {
            drop(task);
            Err(Error::Cancelled)
        }
        Err(ZipRunError::Failed(detail)) => {
            drop(task);
            host::log(LogLevel::Error, &format!("compress-to-zip failed: {detail}"));
            let (title, body) = match lang {
                Lang::Zh => ("打包失败", format!("创建 {zip_name} 失败：{detail}")),
                Lang::Ja => ("ZIP 圧縮に失敗しました", format!("{zip_name} の作成に失敗しました: {detail}")),
                Lang::En => ("Compress to ZIP Failed", format!("Failed to create {zip_name}: {detail}")),
            };
            host::notify(NotificationLevel::Error, title, &body);
            Ok(None)
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ZipRunError {
    PermissionDenied,
    Cancelled,
    Failed(String),
}

fn create_zip_via_process(
    project: &Project,
    zip_path: &str,
    parent_dir: &str,
    rel_entries: &[String],
) -> Result<(), ZipRunError> {
    // 1. Try system `tar` (bsdtar on Windows 10/11 & macOS supports --format zip + UTF-8 headers).
    let mut tar_args = Vec::with_capacity(9 + rel_entries.len());
    tar_args.extend([
        "--format".to_string(),
        "zip".to_string(),
        "--options".to_string(),
        "hdrcharset=UTF-8".to_string(),
        "-cf".to_string(),
        zip_path.to_string(),
        "-C".to_string(),
        parent_dir.to_string(),
        "--".to_string(),
    ]);
    tar_args.extend(rel_entries.iter().cloned());

    let mut tar_denied = false;
    let mut tar_error: Option<String> = None;

    match project.run_process("tar", &tar_args, None) {
        Ok(out) if out.status == Some(0) => {
            return Ok(());
        }
        Ok(out) => {
            let msg = compact_stderr(&out.stderr, &out.stdout, out.status);
            tar_error = Some(format!("tar: {msg}"));
        }
        Err(Error::Cancelled) => return Err(ZipRunError::Cancelled),
        Err(Error::Denied(_)) => {
            tar_denied = true;
        }
        Err(err) => {
            tar_error = Some(format!("tar: {err}"));
        }
    }

    // 2. Fallback to `python3` stdlib zipfile (standard on Linux & macOS, optional on Windows).
    let mut py_args = Vec::with_capacity(4 + rel_entries.len());
    py_args.push("-c".to_string());
    py_args.push(PY_ZIP_SCRIPT.to_string());
    py_args.push(zip_path.to_string());
    py_args.push(parent_dir.to_string());
    py_args.extend(rel_entries.iter().cloned());

    match project.run_process("python3", &py_args, None) {
        Ok(out) if out.status == Some(0) => Ok(()),
        Ok(out) => {
            let py_msg = compact_stderr(&out.stderr, &out.stdout, out.status);
            match tar_error {
                Some(t) => Err(ZipRunError::Failed(format!("{t}; python3: {py_msg}"))),
                None => Err(ZipRunError::Failed(format!("python3: {py_msg}"))),
            }
        }
        Err(Error::Cancelled) => Err(ZipRunError::Cancelled),
        Err(Error::Denied(_)) => {
            if tar_denied {
                Err(ZipRunError::PermissionDenied)
            } else if let Some(t) = tar_error {
                // e.g. Linux GNU tar rejected `--format zip` and python3 optional grant is not enabled yet.
                if t.to_ascii_lowercase().contains("invalid archive format")
                    || t.to_ascii_lowercase().contains("unrecognized option")
                    || t.to_ascii_lowercase().contains("invalid option")
                {
                    Err(ZipRunError::PermissionDenied)
                } else {
                    Err(ZipRunError::Failed(t))
                }
            } else {
                Err(ZipRunError::PermissionDenied)
            }
        }
        Err(err) => match tar_error {
            Some(t) => Err(ZipRunError::Failed(format!("{t}; python3: {err}"))),
            None => Err(ZipRunError::Failed(format!("python3: {err}"))),
        },
    }
}

fn compact_stderr(stderr: &str, stdout: &str, status: Option<i32>) -> String {
    let text = if !stderr.trim().is_empty() {
        stderr.trim()
    } else if !stdout.trim().is_empty() {
        stdout.trim()
    } else {
        ""
    };
    if !text.is_empty() {
        let first_line = text.lines().next().unwrap_or(text).trim();
        let truncated: String = first_line.chars().take(240).collect();
        return truncated;
    }
    match status {
        Some(code) => format!("exited with status {code}"),
        None => "terminated by signal".to_string(),
    }
}

fn collect_selected_paths(ctx: &Invocation, arg: Option<&str>) -> Vec<String> {
    let paths = ctx.selected_paths();
    if !paths.is_empty() {
        return paths;
    }
    let Some(raw) = arg.map(str::trim).filter(|s| !s.is_empty()) else {
        return Vec::new();
    };
    parse_paths_from_arg(raw)
}

/// Minimal fallback parser for menu JSON args like `{"path":"...","paths":["..."]}`
/// or a plain path string, without pulling in external JSON crates.
fn parse_paths_from_arg(raw: &str) -> Vec<String> {
    if !raw.starts_with('{') {
        return vec![raw.to_string()];
    }
    if let Some(arr) = extract_json_string_array(raw, "\"paths\"") {
        if !arr.is_empty() {
            return arr;
        }
    }
    if let Some(single) = extract_json_string_field(raw, "\"path\"") {
        if !single.is_empty() {
            return vec![single];
        }
    }
    Vec::new()
}

fn extract_json_string_array(src: &str, key: &str) -> Option<Vec<String>> {
    let pos = src.find(key)?;
    let rest = &src[pos + key.len()..];
    let bracket = rest.find('[')?;
    let mut i = bracket + 1;
    let bytes = rest.as_bytes();
    let mut out = Vec::new();
    while i < bytes.len() {
        while i < bytes.len() && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r' | b',') {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b']' {
            break;
        }
        if bytes[i] != b'"' {
            return None;
        }
        let (s, next) = parse_json_string(rest, i)?;
        out.push(s);
        i = next;
    }
    Some(out)
}

fn extract_json_string_field(src: &str, key: &str) -> Option<String> {
    let pos = src.find(key)?;
    let rest = &src[pos + key.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    if !after.starts_with('"') {
        return None;
    }
    let (s, _) = parse_json_string(after, 0)?;
    Some(s)
}

fn parse_json_string(src: &str, start_quote: usize) -> Option<(String, usize)> {
    let mut chars = src[start_quote + 1..].char_indices();
    let mut out = String::new();
    while let Some((idx, ch)) = chars.next() {
        match ch {
            '"' => return Some((out, start_quote + 1 + idx + 1)),
            '\\' => {
                let (_, esc) = chars.next()?;
                match esc {
                    '"' => out.push('"'),
                    '\\' => out.push('\\'),
                    '/' => out.push('/'),
                    'n' => out.push('\n'),
                    'r' => out.push('\r'),
                    't' => out.push('\t'),
                    'u' => {
                        let mut hex = String::with_capacity(4);
                        for _ in 0..4 {
                            hex.push(chars.next()?.1);
                        }
                        if let Ok(code) = u32::from_str_radix(&hex, 16) {
                            if let Some(c) = char::from_u32(code) {
                                out.push(c);
                            }
                        }
                    }
                    other => out.push(other),
                }
            }
            other => out.push(other),
        }
    }
    None
}

fn normalize_path(path: &str) -> String {
    let mut s = path.trim().replace('\\', "/");
    while s.len() > 1 && s.ends_with('/') {
        // Keep drive root like `C:/` intact.
        if s.len() == 3 && s.as_bytes()[1] == b':' {
            break;
        }
        s.pop();
    }
    s
}

fn path_cmp_key(path: &str) -> String {
    // Normalize Windows drive letter case (`e:/` vs `E:/`) for comparison.
    let bytes = path.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let mut out = String::with_capacity(path.len());
        out.push((bytes[0] as char).to_ascii_lowercase());
        out.push_str(&path[1..]);
        out
    } else {
        path.to_string()
    }
}

fn is_strictly_inside(child: &str, dir: &str) -> bool {
    let c = path_cmp_key(child);
    let d = path_cmp_key(dir);
    if d == "/" {
        return c.starts_with('/') && c.len() > 1;
    }
    if d.ends_with('/') {
        return c.starts_with(&d) && c.len() > d.len();
    }
    c.len() > d.len() && c.starts_with(&d) && c.as_bytes()[d.len()] == b'/'
}

fn is_same_or_inside(path: &str, root: &str) -> bool {
    path_cmp_key(path) == path_cmp_key(root) || is_strictly_inside(path, root)
}

fn parent_of(path: &str) -> Option<String> {
    let norm = normalize_path(path);
    if norm == "/" || (norm.len() == 3 && norm.as_bytes()[1] == b':' && norm.ends_with('/')) {
        return None;
    }
    let slash = norm.rfind('/')?;
    if slash == 0 {
        Some("/".to_string())
    } else if slash == 2 && norm.as_bytes()[1] == b':' {
        Some(norm[..=slash].to_string())
    } else {
        Some(norm[..slash].to_string())
    }
}

fn file_name(path: &str) -> &str {
    let trimmed = path.trim_end_matches('/');
    match trimmed.rfind('/') {
        Some(idx) => &trimmed[idx + 1..],
        None => trimmed,
    }
}

fn dedupe_and_prune_descendants(raw: &[String]) -> Vec<String> {
    let mut unique: Vec<String> = Vec::with_capacity(raw.len());
    for p in raw {
        let norm = normalize_path(p);
        if norm.is_empty() {
            continue;
        }
        let key = path_cmp_key(&norm);
        if !unique.iter().any(|existing| path_cmp_key(existing) == key) {
            unique.push(norm);
        }
    }
    let mut kept = Vec::with_capacity(unique.len());
    for (idx, candidate) in unique.iter().enumerate() {
        let covered_by_ancestor = unique
            .iter()
            .enumerate()
            .any(|(j, other)| j != idx && is_strictly_inside(candidate, other));
        if !covered_by_ancestor {
            kept.push(candidate.clone());
        }
    }
    kept
}

fn split_dir_components(dir: &str) -> Vec<&str> {
    if dir == "/" {
        return vec![""];
    }
    dir.trim_end_matches('/').split('/').collect()
}

fn common_parent_dir(parents: &[String]) -> Option<String> {
    let first = parents.first()?;
    let mut prefix: Vec<&str> = split_dir_components(first);
    for p in &parents[1..] {
        let parts = split_dir_components(p);
        let mut common = 0;
        while common < prefix.len() && common < parts.len() {
            let eq = if common == 0 && prefix[0].ends_with(':') && parts[0].ends_with(':') {
                prefix[0].eq_ignore_ascii_case(parts[0])
            } else {
                prefix[common] == parts[common]
            };
            if !eq {
                break;
            }
            common += 1;
        }
        prefix.truncate(common);
        if prefix.is_empty() {
            return None;
        }
    }
    if prefix.len() == 1 && prefix[0].is_empty() {
        Some("/".to_string())
    } else if prefix.len() == 1 && prefix[0].ends_with(':') {
        Some(format!("{}/", prefix[0]))
    } else {
        Some(prefix.join("/"))
    }
}

fn strip_last_extension(name: &str) -> &str {
    match name.rfind('.') {
        // Keep dotfiles like `.gitignore` intact.
        Some(dot) if dot > 0 => &name[..dot],
        _ => name,
    }
}

fn build_archive_plan(selected: &[String], is_single_dir: bool) -> Option<ArchivePlan> {
    if selected.is_empty() {
        return None;
    }
    let mut parents = Vec::with_capacity(selected.len());
    for path in selected {
        parents.push(parent_of(path)?);
    }
    let parent_dir = common_parent_dir(&parents)?;
    let prefix_len = if parent_dir.ends_with('/') {
        parent_dir.len()
    } else {
        parent_dir.len() + 1
    };

    let mut rel_entries = Vec::with_capacity(selected.len());
    for path in selected {
        if !is_strictly_inside(path, &parent_dir) {
            return None;
        }
        let rel = &path[prefix_len..];
        if rel.is_empty() {
            return None;
        }
        rel_entries.push(rel.to_string());
    }

    let base_name = if selected.len() == 1 {
        let name = file_name(&selected[0]);
        if is_single_dir {
            name.to_string()
        } else {
            strip_last_extension(name).to_string()
        }
    } else {
        let dir_name = file_name(&parent_dir);
        if dir_name.is_empty() || dir_name.ends_with(':') {
            "archive".to_string()
        } else {
            dir_name.to_string()
        }
    };

    let base_name = if base_name.trim().is_empty() {
        "archive".to_string()
    } else {
        base_name
    };

    Some(ArchivePlan {
        parent_dir,
        rel_entries,
        base_name,
    })
}

fn join_path(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

fn choose_unique_zip_path(
    project: &Project,
    parent_dir: &str,
    base_name: &str,
) -> Result<String, Error> {
    let first = join_path(parent_dir, &format!("{base_name}.zip"));
    if !project.exists(&first)? {
        return Ok(first);
    }
    for n in 1..=999 {
        let candidate = join_path(parent_dir, &format!("{base_name} ({n}).zip"));
        if !project.exists(&candidate)? {
            return Ok(candidate);
        }
    }
    Err(Error::Failed(format!(
        "too many existing archives named {base_name} (n).zip"
    )))
}

fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.2} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

fn notify_warn(lang: Lang, title: (&str, &str, &str), body: (&str, &str, &str)) {
    let (t, b) = match lang {
        Lang::Zh => (title.0, body.0),
        Lang::Ja => (title.1, body.1),
        Lang::En => (title.2, body.2),
    };
    host::notify(NotificationLevel::Warning, t, b);
}

fn notify_error(lang: Lang, title: (&str, &str, &str), body: (&str, &str, &str)) {
    let (t, b) = match lang {
        Lang::Zh => (title.0, body.0),
        Lang::Ja => (title.1, body.1),
        Lang::En => (title.2, body.2),
    };
    host::notify(NotificationLevel::Error, t, b);
}

#[cfg(test)]
mod tests {
    use super::*;
    use openidea_plugin::{mock::MockHost, NotificationLevel, ProcessOutput};

    #[test]
    fn plan_single_file_strips_extension_and_keeps_sibling_dir() {
        let plan = build_archive_plan(&["E:/work/demo/report.pdf".into()], false).unwrap();
        assert_eq!(plan.parent_dir, "E:/work/demo");
        assert_eq!(plan.rel_entries, vec!["report.pdf"]);
        assert_eq!(plan.base_name, "report");
    }

    #[test]
    fn plan_single_dotfile_preserves_name() {
        let plan = build_archive_plan(&["/repo/.gitignore".into()], false).unwrap();
        assert_eq!(plan.parent_dir, "/repo");
        assert_eq!(plan.rel_entries, vec![".gitignore"]);
        assert_eq!(plan.base_name, ".gitignore");
    }

    #[test]
    fn plan_single_directory_keeps_dots_in_folder_name() {
        let plan = build_archive_plan(&["E:/work/releases/v1.2.0".into()], true).unwrap();
        assert_eq!(plan.parent_dir, "E:/work/releases");
        assert_eq!(plan.rel_entries, vec!["v1.2.0"]);
        assert_eq!(plan.base_name, "v1.2.0");
    }

    #[test]
    fn plan_multi_selection_same_dir_names_after_parent() {
        let plan = build_archive_plan(
            &[
                "E:/work/assets/a.png".into(),
                "E:/work/assets/b.png".into(),
                "E:/work/assets/icons".into(),
            ],
            false,
        )
        .unwrap();
        assert_eq!(plan.parent_dir, "E:/work/assets");
        assert_eq!(plan.rel_entries, vec!["a.png", "b.png", "icons"]);
        assert_eq!(plan.base_name, "assets");
    }

    #[test]
    fn plan_multi_selection_nested_uses_lca_and_relative_paths() {
        let plan = build_archive_plan(
            &[
                "E:/work/src/ui/button.tsx".into(),
                "E:/work/src/core/zip.rs".into(),
            ],
            false,
        )
        .unwrap();
        assert_eq!(plan.parent_dir, "E:/work/src");
        assert_eq!(plan.rel_entries, vec!["ui/button.tsx", "core/zip.rs"]);
        assert_eq!(plan.base_name, "src");
    }

    #[test]
    fn dedupe_prunes_descendants_and_normalizes_backslashes() {
        let items = dedupe_and_prune_descendants(&[
            r"E:\work\dir\sub\a.txt".into(),
            r"E:\work\dir\".into(),
            r"e:/work/dir".into(),
            r"E:\work\other.txt".into(),
        ]);
        assert_eq!(items, vec!["E:/work/dir", "E:/work/other.txt"]);
    }

    #[test]
    fn parse_json_arg_extracts_paths() {
        let arg = r#"{"path":"E:/demo/测试.txt","paths":["E:/demo/测试.txt","E:/demo/dir"]}"#;
        assert_eq!(
            parse_paths_from_arg(arg),
            vec!["E:/demo/测试.txt", "E:/demo/dir"]
        );
    }

    #[test]
    fn command_compresses_single_file_via_tar_and_avoids_collision() {
        let host = MockHost::install().with_capabilities(&["project.read", "process:tar"]);
        host.set_project_root(Some("/proj"));
        host.add_file("/proj/docs/hello.txt", "hello world");
        host.add_file("/proj/docs/hello.zip", "existing");
        host.select_paths(&["/proj/docs/hello.txt"]);

        host.on_process("tar", |args, _stdin| {
            // args: --format zip --options hdrcharset=UTF-8 -cf <zip> -C <dir> -- <entries...>
            assert_eq!(args[0], "--format");
            assert_eq!(args[1], "zip");
            assert_eq!(args[2], "--options");
            assert_eq!(args[3], "hdrcharset=UTF-8");
            assert_eq!(args[4], "-cf");
            assert_eq!(args[5], "/proj/docs/hello (1).zip");
            assert_eq!(args[6], "-C");
            assert_eq!(args[7], "/proj/docs");
            assert_eq!(args[8], "--");
            assert_eq!(args[9], "hello.txt");
            Ok(ProcessOutput {
                status: Some(0),
                stdout: String::new(),
                stderr: String::new(),
            })
        });

        let mut plugin = UniversalViewerPlugin::default();
        let inv = host.invocation();
        let res = plugin.run_command(CMD_COMPRESS_TO_ZIP, &inv, None).unwrap();
        assert_eq!(res, None);

        assert_eq!(host.process_runs().len(), 1);
        assert_eq!(host.process_runs()[0].program, "tar");

        let notes = host.notifications();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].level, NotificationLevel::Info);
        assert!(notes[0].body.contains("hello (1).zip"));
    }

    #[test]
    fn command_compresses_directory_and_formats_zh_notification() {
        let host = MockHost::install().with_capabilities(&["project.read", "process:tar"]);
        host.set_locale("zh-CN");
        host.set_project_root(Some("/proj"));
        host.add_dir("/proj/releases/v1.2.0");
        host.select_paths(&["/proj/releases/v1.2.0"]);

        host.on_process("tar", |args, _stdin| {
            assert_eq!(args[5], "/proj/releases/v1.2.0.zip");
            assert_eq!(args[7], "/proj/releases");
            assert_eq!(args[9], "v1.2.0");
            Ok(ProcessOutput {
                status: Some(0),
                stdout: String::new(),
                stderr: String::new(),
            })
        });

        let mut plugin = UniversalViewerPlugin::default();
        let inv = host.invocation();
        plugin.run_command(CMD_COMPRESS_TO_ZIP, &inv, None).unwrap();

        let notes = host.notifications();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].level, NotificationLevel::Info);
        assert_eq!(notes[0].title, "打包完成");
        assert!(notes[0].body.contains("v1.2.0.zip"));
    }

    #[test]
    fn command_falls_back_to_python3_when_gnu_tar_rejects_zip_format() {
        let host = MockHost::install()
            .with_capabilities(&["project.read", "process:tar", "process:python3"]);
        host.set_project_root(Some("/proj"));
        host.add_file("/proj/src/测试.txt", "你好");
        host.select_paths(&["/proj/src/测试.txt"]);

        host.on_process("tar", |_args, _stdin| {
            Ok(ProcessOutput {
                status: Some(64),
                stdout: String::new(),
                stderr: "tar: zip: Invalid archive format\n".into(),
            })
        });

        host.on_process("python3", |args, _stdin| {
            assert_eq!(args[0], "-c");
            assert_eq!(args[2], "/proj/src/测试.zip");
            assert_eq!(args[3], "/proj/src");
            assert_eq!(args[4], "测试.txt");
            Ok(ProcessOutput {
                status: Some(0),
                stdout: String::new(),
                stderr: String::new(),
            })
        });

        let mut plugin = UniversalViewerPlugin::default();
        let inv = host.invocation();
        plugin.run_command(CMD_COMPRESS_TO_ZIP, &inv, None).unwrap();

        assert_eq!(host.process_runs().len(), 2);
        assert_eq!(host.process_runs()[0].program, "tar");
        assert_eq!(host.process_runs()[1].program, "python3");

        let notes = host.notifications();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].level, NotificationLevel::Info);
        assert!(notes[0].body.contains("测试.zip"));
    }

    #[test]
    fn command_warns_clearly_when_optional_process_capabilities_not_granted() {
        let host = MockHost::install().with_capabilities(&["project.read"]);
        host.set_project_root(Some("/proj"));
        host.add_file("/proj/a.txt", "abc");
        host.select_paths(&["/proj/a.txt"]);

        let mut plugin = UniversalViewerPlugin::default();
        let inv = host.invocation();
        plugin.run_command(CMD_COMPRESS_TO_ZIP, &inv, None).unwrap();

        let notes = host.notifications();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].level, NotificationLevel::Warning);
        assert!(notes[0].body.contains("process:tar"));
        assert!(notes[0].body.contains("process:python3"));
    }

    #[test]
    fn command_refuses_project_root_selection_cleanly() {
        let host = MockHost::install().with_capabilities(&["project.read", "process:tar"]);
        host.set_project_root(Some("/proj"));
        host.select_paths(&["/proj"]);

        let mut plugin = UniversalViewerPlugin::default();
        let inv = host.invocation();
        plugin.run_command(CMD_COMPRESS_TO_ZIP, &inv, None).unwrap();

        let notes = host.notifications();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].level, NotificationLevel::Warning);
    }
}
