//! Moving a project folder somewhere else on disk, and duplicating one.

use std::path::Path;

/// Copies a folder and everything in it, for a move to another drive.
fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let target = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Moves `old` to `new`. A rename is enough on the same drive; across drives
/// nothing can be renamed, so everything is copied first and the original is
/// only removed once it has all arrived.
pub fn move_project_folder(old: &Path, new: &Path) -> Result<(), String> {
    if !old.is_dir() {
        return Err("That project folder no longer exists.".into());
    }
    if !new.is_absolute() {
        return Err("Choose a folder to move the project into.".into());
    }
    if new.exists() {
        return Err("There is already a folder with that name there.".into());
    }
    if new.starts_with(old) {
        return Err("A project can't be moved inside itself.".into());
    }
    if let Some(parent) = new.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Couldn't reach that folder: {}", e))?;
    }
    if std::fs::rename(old, new).is_ok() {
        return Ok(());
    }
    if let Err(err) = copy_dir_all(old, new) {
        let _ = std::fs::remove_dir_all(new);
        return Err(format!("Couldn't copy the project: {}", err));
    }
    std::fs::remove_dir_all(old).map_err(|e| {
        format!(
            "The project was copied to its new place, but the old folder couldn't be removed: {}",
            e
        )
    })
}

/// A file in a project folder, as `scan_project_folder` lists it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    relative_path: String,
    absolute_path: String,
    size: Option<u64>,
    /// Last modified, in milliseconds since 1970.
    mtime: Option<u64>,
}

#[derive(serde::Serialize)]
pub struct ScannedFolder {
    files: Vec<ScannedFile>,
    folders: Vec<String>,
}

/// Folders a project scan never goes into (as lib/tauri/fs.ts says).
fn skipped_folder(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_lowercase().as_str(),
            "node_modules" | "__pycache__" | "venv" | "env"
        )
}

fn scan_into(
    dir: &Path,
    prefix: &str,
    out: &mut ScannedFolder,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        let relative = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        // Followed through links, as the page's own listing did.
        let meta = std::fs::metadata(&path).ok();
        if meta.as_ref().map(|m| m.is_dir()).unwrap_or(false) {
            if skipped_folder(&name) {
                continue;
            }
            out.folders.push(relative.clone());
            scan_into(&path, &relative, out)?;
        } else {
            out.files.push(ScannedFile {
                relative_path: relative,
                absolute_path: path.to_string_lossy().into_owned(),
                size: meta.as_ref().map(|m| m.len()),
                mtime: meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64),
            });
        }
    }
    Ok(())
}

/// Every file of a project folder with its size and date, in one call: the
/// page used to ask for each file's on its own (thousands of calls a sync
/// round). Which files count is still decided by the page.
#[tauri::command]
pub async fn scan_project_folder(root: String) -> Result<ScannedFolder, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = ScannedFolder {
            files: Vec::new(),
            folders: Vec::new(),
        };
        scan_into(Path::new(&root), "", &mut out).map_err(|e| e.to_string())?;
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_project_scan_lists_files_with_sizes_and_skips_hidden_and_tool_folders() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path();
        std::fs::create_dir_all(root.join("chapters")).expect("chapters");
        std::fs::create_dir_all(root.join(".latex4all")).expect("hidden");
        std::fs::create_dir_all(root.join("Node_Modules/x")).expect("tools");
        std::fs::write(root.join("main.tex"), "abc").expect("main");
        std::fs::write(root.join("chapters/intro.tex"), "hello").expect("intro");
        std::fs::write(root.join(".latex4all/link"), "x").expect("link");
        std::fs::write(root.join("Node_Modules/x/a.js"), "x").expect("js");

        let mut out = ScannedFolder {
            files: Vec::new(),
            folders: Vec::new(),
        };
        scan_into(root, "", &mut out).expect("scan");
        let mut files: Vec<_> = out
            .files
            .iter()
            .map(|f| (f.relative_path.clone(), f.size))
            .collect();
        files.sort();
        assert_eq!(
            files,
            vec![
                ("chapters/intro.tex".to_string(), Some(5)),
                ("main.tex".to_string(), Some(3)),
            ]
        );
        assert_eq!(out.folders, vec!["chapters".to_string()]);
        assert!(out.files.iter().all(|f| f.mtime.is_some()));
    }

    use super::*;
    use std::path::PathBuf;

    fn project(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("move-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("figures")).unwrap();
        std::fs::create_dir_all(dir.join(".latex4all")).unwrap();
        std::fs::write(dir.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(dir.join("figures/plot.png"), [1u8, 2, 3]).unwrap();
        std::fs::write(dir.join(".latex4all/collab.json"), "{}").unwrap();
        dir
    }

    #[test]
    fn moves_everything_including_hidden_files() {
        let old = project("src");
        let new = std::env::temp_dir().join(format!("moved-{}", uuid::Uuid::new_v4()));
        move_project_folder(&old, &new).unwrap();
        assert!(!old.exists());
        assert_eq!(
            std::fs::read_to_string(new.join("main.tex")).unwrap(),
            "\\documentclass{article}"
        );
        assert_eq!(
            std::fs::read(new.join("figures/plot.png")).unwrap(),
            [1, 2, 3]
        );
        // The app's own folder travels with it, so a shared project stays shared.
        assert!(new.join(".latex4all/collab.json").exists());
        std::fs::remove_dir_all(new).unwrap();
    }

    #[test]
    fn copies_everything_before_removing_the_original() {
        // The path a move to another drive takes, where renaming isn't possible.
        let old = project("copy");
        let new = std::env::temp_dir().join(format!("copied-{}", uuid::Uuid::new_v4()));
        copy_dir_all(&old, &new).unwrap();
        assert!(old.join("main.tex").exists());
        assert!(new.join("figures/plot.png").exists());
        assert!(new.join(".latex4all/collab.json").exists());
        std::fs::remove_dir_all(old).unwrap();
        std::fs::remove_dir_all(new).unwrap();
    }

    #[test]
    fn refuses_moves_that_would_lose_the_project() {
        let old = project("guard");
        let taken = std::env::temp_dir().join(format!("taken-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&taken).unwrap();

        // Somewhere there's already a folder of that name.
        assert!(move_project_folder(&old, &taken).is_err());
        // Into itself.
        assert!(move_project_folder(&old, &old.join("inside")).is_err());
        // A relative destination, which would land wherever the app is running.
        assert!(move_project_folder(&old, Path::new("elsewhere")).is_err());
        // A project that isn't there any more.
        assert!(move_project_folder(&taken.join("gone"), &taken.join("x")).is_err());
        assert!(old.join("main.tex").exists());

        std::fs::remove_dir_all(old).unwrap();
        std::fs::remove_dir_all(taken).unwrap();
    }
}

/// What a duplicate leaves behind: the original's sharing (its link and sync
/// state, or the copy would join the same shared project), its history, its
/// AI log, and copies a sync service made of a clash.
fn skip_in_duplicate(rel: &Path) -> bool {
    let name = rel
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if name.contains("SFConflict") || name.contains("conflicted copy") {
        return true;
    }
    let mut parts = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string());
    match (parts.next().as_deref(), parts.next().as_deref()) {
        (Some(".prism"), _) => true,
        (Some(".latex4all"), Some(inner)) => {
            inner == "history.git" || inner == "ai-log.jsonl" || inner.starts_with("collab")
        }
        _ => false,
    }
}

fn copy_for_duplicate(root: &Path, src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let rel = path.strip_prefix(root).unwrap_or(&path);
        if skip_in_duplicate(rel) {
            continue;
        }
        let target = dst.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            copy_link_for_duplicate(root, &path, &target)?;
        } else if kind.is_dir() {
            copy_for_duplicate(root, &path, &target)?;
        } else {
            std::fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

/// A link in the project (`styles -> ~/latex/styles`) is a link in the copy
/// too. Where one can't be made (Windows without the right to), what it
/// points to is copied instead, unless that's the project or a folder
/// holding it, which would copy forever. A broken link is left out.
fn copy_link_for_duplicate(root: &Path, path: &Path, target: &Path) -> std::io::Result<()> {
    let link = std::fs::read_link(path)?;
    let points_to_dir = path.is_dir();
    if make_link(&link, target, points_to_dir).is_ok() {
        return Ok(());
    }
    let Ok(resolved) = path.canonicalize() else {
        return Ok(());
    };
    if points_to_dir {
        let root = root.canonicalize()?;
        if root.starts_with(&resolved) || resolved.starts_with(&root) {
            return Ok(());
        }
        copy_for_duplicate(&resolved, &resolved, target)
    } else {
        std::fs::copy(&resolved, target).map(|_| ())
    }
}

#[cfg(unix)]
fn make_link(link: &Path, target: &Path, _dir: bool) -> std::io::Result<()> {
    std::os::unix::fs::symlink(link, target)
}

#[cfg(windows)]
fn make_link(link: &Path, target: &Path, dir: bool) -> std::io::Result<()> {
    if dir {
        std::os::windows::fs::symlink_dir(link, target)
    } else {
        std::os::windows::fs::symlink_file(link, target)
    }
}

/// Copies the project at `src` to `dst`, a new folder, as a project of its
/// own (see skip_in_duplicate). Nothing is copied if `dst` exists.
pub fn duplicate_project_folder(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Err("That project folder no longer exists.".into());
    }
    if dst.exists() {
        return Err("There is already a folder with that name there.".into());
    }
    if dst.starts_with(src) {
        return Err("A project can't be copied inside itself.".into());
    }
    copy_for_duplicate(src, src, dst).map_err(|e| {
        let _ = std::fs::remove_dir_all(dst);
        format!("Couldn't copy the project: {}", e)
    })
}

/// Moves a project folder to the Trash (the Recycle Bin on Windows), from
/// where it can be put back. Refuses anything that isn't a project-sized
/// folder: the disk's root, the home folder or a path with no parent.
pub fn trash_project_folder(path: &Path) -> Result<(), String> {
    if !path.is_absolute() || !path.is_dir() {
        return Err("That project folder no longer exists.".into());
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from);
    if path.parent().is_none() || home.as_deref() == Some(path) {
        return Err("That folder can't be deleted from here.".into());
    }
    to_trash(path)
}

/// Moves a file or folder to the Trash, so it can be got back.
#[cfg(desktop)]
pub fn to_trash(path: &Path) -> Result<(), String> {
    trash::delete(path).map_err(|e| format!("Couldn't move it to the Trash: {}", e))
}

/// The iPad has no Trash an app can use: what's deleted goes to the app's
/// own (Latex4All/Trash in its data), named by when, so it can be got back.
#[cfg(mobile)]
pub fn to_trash(path: &Path) -> Result<(), String> {
    let base = dirs::data_local_dir()
        .ok_or("Couldn't find the app's data folder.")?
        .join("Latex4All")
        .join("Trash");
    std::fs::create_dir_all(&base).map_err(|e| format!("Couldn't move it to the Trash: {}", e))?;
    let when = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "item".into());
    let target = base.join(format!("{when}-{name}"));
    std::fs::rename(path, &target).map_err(|e| format!("Couldn't move it to the Trash: {}", e))
}

#[cfg(test)]
mod duplicate_tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn keeps_a_linked_folder_as_a_link() {
        let dir = tempfile::tempdir().expect("temp dir");
        let styles = dir.path().join("styles");
        std::fs::create_dir_all(&styles).expect("mkdir");
        std::fs::write(styles.join("my.sty"), "sty").expect("write");
        let src = dir.path().join("Paper");
        std::fs::create_dir_all(&src).expect("mkdir");
        std::fs::write(src.join("main.tex"), "x").expect("write");
        std::os::unix::fs::symlink(&styles, src.join("styles")).expect("link");
        let dst = dir.path().join("Paper (copy)");
        duplicate_project_folder(&src, &dst).expect("duplicate");
        let copied = dst.join("styles");
        assert!(std::fs::symlink_metadata(&copied)
            .expect("there")
            .file_type()
            .is_symlink());
        assert_eq!(
            std::fs::read_to_string(copied.join("my.sty")).expect("read"),
            "sty"
        );
        assert_eq!(
            std::fs::read_to_string(dst.join("main.tex")).expect("read"),
            "x"
        );
    }

    #[test]
    fn copies_the_project_but_not_its_sharing_or_history() {
        let dir = tempfile::tempdir().expect("temp dir");
        let src = dir.path().join("Paper");
        std::fs::create_dir_all(src.join(".latex4all/history.git")).expect("mkdir");
        std::fs::create_dir_all(src.join("figures")).expect("mkdir");
        for (path, text) in [
            ("main.tex", "x"),
            ("refs.bib", "y"),
            ("refs (SFConflict me 2026).bib", "z"),
            ("figures/a.png", "png"),
            (".latex4all/project.json", "{}"),
            (".latex4all/annotations.json", "[]"),
            (".latex4all/collab.json", "{}"),
            (".latex4all/collab-doc.bin", "doc"),
            (".latex4all/ai-log.jsonl", ""),
            (".latex4all/history.git/HEAD", "ref"),
        ] {
            std::fs::write(src.join(path), text).expect("write");
        }
        let dst = dir.path().join("Paper (copy)");
        duplicate_project_folder(&src, &dst).expect("duplicate");
        for kept in [
            "main.tex",
            "refs.bib",
            "figures/a.png",
            ".latex4all/project.json",
            ".latex4all/annotations.json",
        ] {
            assert!(dst.join(kept).exists(), "{kept} should be copied");
        }
        for left in [
            "refs (SFConflict me 2026).bib",
            ".latex4all/collab.json",
            ".latex4all/collab-doc.bin",
            ".latex4all/ai-log.jsonl",
            ".latex4all/history.git",
        ] {
            assert!(!dst.join(left).exists(), "{left} should be left behind");
        }
        assert!(
            duplicate_project_folder(&src, &dst).is_err(),
            "won't overwrite"
        );
    }
}
