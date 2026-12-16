//! Channel-aware update checking.
//!
//! The JS `@tauri-apps/plugin-updater` `check()` takes no endpoint override —
//! its `CheckOptions` only carries headers/timeout/proxy/target — so the
//! release/test split has to happen here, where `updater_builder()` lets us
//! swap the endpoint per call.
//!
//! Both channels are served by the same GitHub repo and verified against the
//! same pubkey in `tauri.conf.json`; only the manifest they read differs. Each
//! reads a rolling tag that CI rewrites in place — `release-latest` and
//! `testing-latest` — so both endpoints are URLs that never change and neither
//! depends on GitHub's notion of which release is "latest".

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// Rolling tag holding nothing but the release manifest, mirroring how
/// `testing-latest` works for the test channel.
///
/// This deliberately does *not* use `releases/latest`. GitHub resolves that to
/// whichever non-prerelease was published most recently, which is not the same
/// thing as the newest app release: publishing `dictionary-data-v1` on
/// 2026-09-08 made a data-only release "latest", and because it carries no
/// `latest.json` the entire release channel answered 404 until the next app
/// release displaced it. Nothing surfaced the breakage — update checks simply
/// failed. A fixed tag cannot be hijacked by publishing something else.
const RELEASE_ENDPOINT: &str =
    "https://github.com/Alejandro-Raga/Latex4all/releases/download/release-latest/latest.json";

/// Rolling prerelease tag that testing-branch builds overwrite in place, so the
/// URL stays constant while the artifacts behind it change. The tag is
/// `testing-latest`, not `testing`, so it cannot collide with the branch of
/// that name — a tag and branch sharing a name makes bare refs ambiguous.
const TEST_ENDPOINT: &str =
    "https://github.com/Alejandro-Raga/Latex4all/releases/download/testing-latest/latest-test.json";

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    Release,
    Test,
}

impl Channel {
    fn endpoint(self) -> &'static str {
        match self {
            Channel::Release => RELEASE_ENDPOINT,
            Channel::Test => TEST_ENDPOINT,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: Option<String>,
    pub date: Option<String>,
    /// True when the offered build is older than the installed one, so the UI
    /// can present a rollback as a rollback rather than dressing it up as an
    /// update.
    pub is_downgrade: bool,
}

/// Unparseable versions should not happen, but if one appears the safe answer
/// is "not a downgrade": mislabelling an ordinary update as a rollback is
/// worse than the reverse, which the user has explicitly asked for anyway.
fn is_downgrade(current: &str, remote: &str) -> bool {
    match (Version::parse(current), Version::parse(remote)) {
        (Ok(current), Ok(remote)) => remote < current,
        _ => false,
    }
}

#[derive(Debug, Clone, Serialize)]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
}

/// Every release keeps its own manifest, so any of them can be installed
/// again (going back from a version that broke something).
const RELEASES_API: &str =
    "https://api.github.com/repos/Alejandro-Raga/Latex4all/releases?per_page=40";

fn tag_endpoint(tag: &str) -> Result<String, String> {
    let ok = tag
        .strip_prefix('v')
        .and_then(|v| Version::parse(v).ok())
        .is_some_and(|v| v.pre.is_empty() && v.build.is_empty());
    if !ok {
        return Err(format!("{tag} isn't a release."));
    }
    Ok(format!(
        "https://github.com/Alejandro-Raga/Latex4all/releases/download/{tag}/latest.json"
    ))
}

#[derive(Debug, Serialize)]
pub struct Release {
    pub tag: String,
    pub version: String,
    pub date: Option<String>,
}

/// The releases that can be installed, newest first.
#[tauri::command]
pub async fn updater_releases() -> Result<Vec<Release>, String> {
    #[derive(Deserialize)]
    struct Gh {
        tag_name: String,
        draft: bool,
        published_at: Option<String>,
        assets: Vec<GhAsset>,
    }
    #[derive(Deserialize)]
    struct GhAsset {
        name: String,
    }
    let text = reqwest::Client::new()
        .get(RELEASES_API)
        .header("User-Agent", "Latex4All")
        .header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "Couldn't reach GitHub. Check your connection.".to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let list: Vec<Gh> =
        serde_json::from_str(&text).map_err(|_| "GitHub didn't answer as expected.".to_string())?;
    let mut out: Vec<Release> = list
        .into_iter()
        .filter(|r| !r.draft && tag_endpoint(&r.tag_name).is_ok())
        .filter(|r| r.assets.iter().any(|a| a.name == "latest.json"))
        .map(|r| Release {
            version: r.tag_name.trim_start_matches('v').to_string(),
            tag: r.tag_name,
            date: r.published_at,
        })
        .collect();
    out.sort_by(|a, b| {
        Version::parse(&b.version)
            .ok()
            .cmp(&Version::parse(&a.version).ok())
    });
    Ok(out)
}

/// Built per call rather than cached: the endpoint depends on the channel, and
/// the user can switch channels without restarting.
async fn check_with(
    app: &AppHandle,
    channel: Channel,
    allow_downgrade: bool,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    check_at(app, channel.endpoint(), matches!(channel, Channel::Test) || allow_downgrade).await
}

async fn check_at(
    app: &AppHandle,
    endpoint: &str,
    any_difference: bool,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let endpoint = endpoint
        .parse()
        .map_err(|e| format!("Invalid updater endpoint: {e}"))?;

    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| format!("Failed to set updater endpoint: {e}"))?;

    // The test channel always accepts any difference. Its builds are stamped
    // `<major>.<minor>.<ci-run-number>`, so they climb monotonically and the
    // default "remote > current" rule would usually work — but `!=` also keeps
    // the channel tracking the tip when a run is re-published under the same
    // number, and lets a stale test build move onto a fresh one.
    //
    // The release channel keeps the strict rule unless the user has explicitly
    // asked to roll back. That asymmetry is the point: a downgrade must never
    // be able to install itself behind the user's back, but a user who wants
    // off the test channel must not be stranded on it either.
    if any_difference {
        builder = builder.version_comparator(|current, remote| remote.version != current);
    }

    builder
        .build()
        .map_err(|e| format!("Failed to build updater: {e}"))?
        .check()
        .await
        .map_err(|e| format!("Update check failed: {e}"))
}

/// Ask the given channel whether a newer build exists. `Ok(None)` means the
/// app is current — that is the common case and is not an error.
#[tauri::command]
pub async fn updater_check(
    app: AppHandle,
    channel: Channel,
    allow_downgrade: bool,
) -> Result<Option<UpdateInfo>, String> {
    let Some(update) = check_with(&app, channel, allow_downgrade).await? else {
        return Ok(None);
    };

    Ok(Some(UpdateInfo {
        is_downgrade: is_downgrade(&update.current_version, &update.version),
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone(),
        date: update.date.map(|d| d.to_string()),
    }))
}

/// Download and install the pending update, emitting `updater://progress` as
/// bytes arrive and `updater://finished` once the installer has been staged.
///
/// Re-checks rather than holding the `Update` from `updater_check` in managed
/// state: `Update` is not `Clone`, and keeping one alive across commands would
/// mean guarding it behind a mutex whose contents can silently go stale when
/// the user switches channels. One extra manifest fetch is cheaper than that.
#[tauri::command]
pub async fn updater_install(
    app: AppHandle,
    channel: Channel,
    tag: Option<String>,
) -> Result<(), String> {
    // Always permissive, unlike the check. The check decides what to *offer*,
    // and is strict on the release channel so a downgrade is never proposed by
    // itself. By the time this runs the user has read what will be installed
    // and asked for it, so the only question left is what the channel is
    // serving — not whether it outranks what is installed. Deciding that twice,
    // from two different places, is what made an accepted rollback fail at the
    // last step with "no update available".
    // A release picked by its tag (Settings → Updates → Earlier versions).
    let update = match &tag {
        Some(tag) => check_at(&app, &tag_endpoint(tag)?, true).await?,
        None => check_with(&app, channel, true).await?,
    };
    let Some(update) = update else {
        // Only reachable if the channel stopped serving anything between the
        // offer and the click. The dialog shows this verbatim.
        return Err("This channel has nothing to install right now.".to_string());
    };

    let progress_app = app.clone();
    let mut downloaded: u64 = 0;

    let finish_app = app.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                let _ = progress_app.emit(
                    "updater://progress",
                    DownloadProgress {
                        downloaded,
                        total: content_length,
                    },
                );
            },
            move || {
                let _ = finish_app.emit("updater://finished", ());
            },
        )
        .await
        .map_err(|e| format!("Update install failed: {e}"))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_downgrade, tag_endpoint};

    #[test]
    fn only_release_tags_are_installed() {
        assert!(tag_endpoint("v3.1.0").unwrap().ends_with("/download/v3.1.0/latest.json"));
        assert!(tag_endpoint("testing-latest").is_err());
        assert!(tag_endpoint("v3.1.0/../../x").is_err());
        assert!(tag_endpoint("dictionary-data-v1").is_err());
        assert!(tag_endpoint("v3.1.0-beta").is_err());
    }

    #[test]
    fn older_remote_is_a_downgrade() {
        // The case this exists for: a test build rolling back to the release.
        assert!(is_downgrade("1.0.20", "1.0.0"));
    }

    #[test]
    fn newer_remote_is_not() {
        assert!(!is_downgrade("1.0.0", "1.0.20"));
    }

    #[test]
    fn the_same_version_is_not() {
        assert!(!is_downgrade("1.0.0", "1.0.0"));
    }

    #[test]
    fn unparseable_versions_are_not_downgrades() {
        assert!(!is_downgrade("not-a-version", "1.0.0"));
        assert!(!is_downgrade("1.0.0", "not-a-version"));
    }
}
