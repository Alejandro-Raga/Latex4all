//! Word lookup for the editor's dictionary/thesaurus popover.
//!
//! On macOS this uses the public `DCSCopyTextDefinition` API (CoreServices
//! framework), the same mechanism behind the system-wide "Look Up" feature in
//! Safari, Notes, TextEdit, etc., for the definition.
//! `DCSCopyTextDefinition(NULL, ...)` only returns the *first* matching
//! dictionary though, not a merge of everything active — so if the user's
//! Thesaurus is enabled it's never actually consulted that way. To get synonyms
//! we separately enumerate the installed dictionaries (via the undocumented but
//! stable `DCSCopyAvailableDictionaries`, still shipped in CoreServices) to find
//! the active Thesaurus and query it directly.
//!
//! Windows and Linux have no comparable system dictionary, so they are served
//! entirely by the bundled WordNet database (see `wordnet.rs`). macOS falls
//! back to WordNet too, per-field: plenty of Macs have a dictionary enabled but
//! no Thesaurus, which would otherwise leave the popover with no synonyms at
//! all.

use crate::wordnet::{self, WordNet};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager, WebviewWindow};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryLookupResult {
    /// Definition text, from the user's primary active dictionary on macOS or
    /// from WordNet elsewhere.
    definition: Option<String>,
    /// Raw entry text from the user's active macOS Thesaurus dictionary, if one
    /// is installed and has an entry for the term. The frontend parses this
    /// into synonym and antonym lists. `None` whenever the structured lists
    /// below are populated instead.
    synonyms: Option<String>,
    /// Synonyms as a structured list, from WordNet. When present the frontend
    /// uses these directly rather than parsing `synonyms` prose.
    synonym_list: Option<Vec<String>>,
    /// Antonyms as a structured list, from WordNet.
    antonym_list: Option<Vec<String>>,
    /// False when nothing could answer this language at all, so the popover
    /// can offer to install something instead of claiming the word has no
    /// entry. True on macOS, where the system dictionary answers regardless.
    database_available: bool,
    /// Set when the language is not English and has no installed thesaurus, so
    /// the popover can point at the language pack rather than at WordNet.
    missing_language_pack: Option<String>,
}

#[cfg(target_os = "macos")]
mod macos {
    use core_foundation::base::{CFRange, TCFType};
    use core_foundation::string::{CFString, CFStringRef};
    use std::os::raw::c_void;

    #[link(name = "CoreServices", kind = "framework")]
    extern "C" {
        // Public API.
        fn DCSCopyTextDefinition(
            dictionary: *const c_void,
            string: CFStringRef,
            range: CFRange,
        ) -> CFStringRef;

        // Undocumented but present in CoreServices across current macOS versions.
        // Returns an owned CFSetRef of opaque DCSDictionaryRef values.
        fn DCSCopyAvailableDictionaries() -> *const c_void;
        // Borrowed (not owned) CFStringRef; do not release.
        fn DCSDictionaryGetName(dictionary: *const c_void) -> CFStringRef;
        // Borrowed too: the language it covers, as System Settings lists it
        // ("English", "English Thesaurus", "Greek - English").
        fn DCSDictionaryGetShortName(dictionary: *const c_void) -> CFStringRef;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFSetGetCount(the_set: *const c_void) -> isize;
        fn CFSetGetValues(the_set: *const c_void, values: *mut *const c_void);
        fn CFRelease(cf: *const c_void);
    }

    fn define_with(dictionary: *const c_void, cf_term: &CFString) -> Option<String> {
        let range = CFRange::init(0, cf_term.char_len());
        unsafe {
            let def_ref = DCSCopyTextDefinition(dictionary, cf_term.as_concrete_TypeRef(), range);
            if def_ref.is_null() {
                None
            } else {
                Some(CFString::wrap_under_create_rule(def_ref).to_string())
            }
        }
    }

    /// A dictionary that translates between two languages names both of them,
    /// and its entries are glosses in the other language — no use for "what
    /// does this word mean" in the language being written.
    fn is_bilingual(name: &str) -> bool {
        let lower = name.to_lowercase();
        name.contains('\u{2022}')
            || name.contains('/')
            || name.contains(" - ")
            // "Stavropoulos Oxford Greek-English Learners Dictionary"
            || lower.contains("-english")
            || lower.contains("english-")
    }

    /// Whether a dictionary's name says it covers `language`. Matching on the
    /// name is crude, but Dictionary Services exposes no language metadata,
    /// and the alternative — letting macOS choose — is what put Spanish
    /// definitions in English documents: `DCSCopyTextDefinition(NULL, ...)`
    /// answers from whichever of the user's dictionaries matches first, and
    /// someone writing Spanish has Spanish dictionaries enabled.
    fn covers_language(name: &str, language: &str) -> bool {
        let lower = name.to_lowercase();
        let markers: &[&str] = if language.to_lowercase().starts_with("es") {
            &["español", "española", "espanol", "castellano"]
        } else {
            &["english"]
        };
        markers.iter().any(|marker| lower.contains(marker))
    }

    /// How well a dictionary answers `language` (higher is better; `None`
    /// when it doesn't). The short name names the language exactly —
    /// "English", "English Thesaurus", "Spanish" — where a bilingual one
    /// reads "Greek - English"; the full name is the fallback when a
    /// dictionary has no short name. Among English ones, the variety being
    /// written comes first (American for en-US, British otherwise).
    fn rank(name: &str, short: Option<&str>, language: &str, thesaurus: bool) -> Option<u8> {
        let lower = name.to_lowercase();
        if lower.contains("wikipedia") {
            // It answers nearly anything with an article stub.
            return None;
        }
        let spanish = language.to_lowercase().starts_with("es");
        match short.map(str::trim).filter(|s| !s.is_empty()) {
            Some(short) => {
                let want = if spanish { "Spanish" } else { "English" };
                let wanted = if thesaurus {
                    format!("{want} Thesaurus")
                } else {
                    want.to_string()
                };
                if !short.eq_ignore_ascii_case(&wanted) {
                    return None;
                }
            }
            None => {
                if lower.contains("thesaurus") != thesaurus
                    || is_bilingual(name)
                    || !covers_language(name, language)
                {
                    return None;
                }
            }
        }
        if spanish {
            return Some(1);
        }
        let american = lower.contains("american");
        let us = language.to_lowercase().replace('_', "-") == "en-us";
        Some(if american == us { 2 } else { 1 })
    }

    /// The best installed dictionary for `language` — a thesaurus when
    /// `thesaurus` is set, a defining dictionary otherwise.
    ///
    /// Returns `None` rather than settling for something unattributable: the
    /// caller has our own data to fall back on, and a definition in the wrong
    /// language is worse than none.
    fn find_dictionary(language: &str, thesaurus: bool) -> Option<*const c_void> {
        unsafe {
            let dicts = DCSCopyAvailableDictionaries();
            if dicts.is_null() {
                return None;
            }
            let count = CFSetGetCount(dicts);
            let mut values: Vec<*const c_void> = vec![std::ptr::null(); count.max(0) as usize];
            CFSetGetValues(dicts, values.as_mut_ptr());

            let mut best: Option<(u8, *const c_void)> = None;
            for &d in &values {
                if d.is_null() {
                    continue;
                }
                let name_ref = DCSDictionaryGetName(d);
                if name_ref.is_null() {
                    continue;
                }
                let name = CFString::wrap_under_get_rule(name_ref).to_string();
                let short_ref = DCSDictionaryGetShortName(d);
                let short = (!short_ref.is_null())
                    .then(|| CFString::wrap_under_get_rule(short_ref).to_string());
                if let Some(score) = rank(&name, short.as_deref(), language, thesaurus) {
                    if best.map_or(true, |(b, _)| score > b) {
                        best = Some((score, d));
                    }
                }
            }

            CFRelease(dicts);
            best.map(|(_, d)| d)
        }
    }

    /// `(definition, raw thesaurus entry)` for `language`, either of which may
    /// be absent depending on which dictionaries the user has enabled.
    pub fn lookup(term: &str, language: &str) -> (Option<String>, Option<String>) {
        let cf_term = CFString::new(term);
        let definition =
            find_dictionary(language, false).and_then(|dict| define_with(dict, &cf_term));
        let synonyms = find_dictionary(language, true).and_then(|dict| define_with(dict, &cf_term));
        (definition, synonyms)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        // Real names from a Mac with 87 dictionaries installed.
        #[test]
        fn bilingual_dictionaries_are_rejected() {
            assert!(is_bilingual(
                "Gran Diccionario Oxford - Español-Inglés • Inglés-Español"
            ));
            assert!(is_bilingual(
                "NE Nationalencyklopedin AB Professional English-Swedish / Svensk-Engelska"
            ));
            assert!(!is_bilingual("Oxford Dictionary of English"));
            assert!(!is_bilingual(
                "Larousse Editorial Diccionario General de la Lengua Española"
            ));
        }

        #[test]
        fn a_dictionary_is_matched_to_the_language_it_names() {
            assert!(covers_language("Oxford Dictionary of English", "en-US"));
            assert!(!covers_language("Oxford Dictionary of English", "es"));
            assert!(covers_language(
                "Larousse Editorial Diccionario General de la Lengua Española",
                "es"
            ));
            assert!(!covers_language(
                "Larousse Editorial Diccionario General de la Lengua Española",
                "en-US"
            ));
            assert!(!covers_language("Оксфорд Қазақ Cөздігі", "en-US"));
        }

        #[test]
        fn a_bilingual_dictionary_never_defines_english() {
            let greek = "Stavropoulos Oxford Greek-English Learners Dictionary";
            assert!(is_bilingual(greek));
            assert_eq!(rank(greek, Some("Greek - English"), "en-US", false), None);
            assert_eq!(rank(greek, None, "en-US", false), None);
            assert_eq!(
                rank("Oxford German Dictionary", Some("German - English"), "en-GB", false),
                None
            );
        }

        #[test]
        fn the_variety_written_comes_first() {
            let noad = "New Oxford American Dictionary";
            let ode = "Oxford Dictionary of English";
            let us = |n| rank(n, Some("English"), "en-US", false);
            let gb = |n| rank(n, Some("English"), "en-GB", false);
            assert!(us(noad) > us(ode));
            assert!(gb(ode) > gb(noad));
            assert!(rank("Oxford Thesaurus of English", Some("English Thesaurus"), "en-GB", true).is_some());
            assert_eq!(rank(ode, Some("English"), "en-GB", true), None);
            assert!(rank(
                "Larousse Editorial Diccionario General de la Lengua Española",
                Some("Spanish"),
                "es",
                false
            )
            .is_some());
            assert_eq!(rank("Wikipedia", Some("Wikipedia"), "en-US", false), None);
        }
    }
}

// ── Database location ──

/// Princeton's WordNet 3.1 database archive — the same one
/// `scripts/fetch-wordnet.mjs` bakes into a build, re-fetched here when a
/// build shipped without it. Pinned by checksum so a silent upstream change
/// can't swap the database under the user.
const ARCHIVE_URL: &str = "https://wordnetcode.princeton.edu/wn3.1.dict.tar.gz";
const ARCHIVE_SHA256: &str = "3f7d8be8ef6ecc7167d39b10d66954ec734280b5bdcd57f7d9eafe429d11c22a";
const WORDNET_VERSION: &str = "3.1";

/// Match WordNet's own ceilings, so the popover reads the same either way.
const MAX_THESAURUS_SYNONYMS: usize = 60;
const MAX_THESAURUS_ANTONYMS: usize = 30;

const POS: [&str; 4] = ["noun", "verb", "adj", "adv"];

/// The twelve files lookups actually read; the rest of the distribution
/// (sentence frames, corpus counts, source `dbfiles/`) is discarded.
fn required_files() -> Vec<String> {
    POS.iter()
        .map(|p| format!("index.{p}"))
        .chain(POS.iter().map(|p| format!("data.{p}")))
        .chain(POS.iter().map(|p| format!("{p}.exc")))
        .collect()
}

/// Where a user-installed copy lives, e.g. `%LOCALAPPDATA%\Latex4All\wordnet`
/// on Windows. Mirrors LanguageTool's per-user install: no admin rights, and
/// nothing to clean up outside it.
fn user_dictionary_dir() -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|dir| dir.join("Latex4All").join("wordnet"))
        .ok_or_else(|| "Could not determine the local application data directory".to_string())
}

/// Location of the WordNet database bundled with the app. Resolved through
/// Tauri so it works both from a packaged bundle and from `tauri dev`, where
/// resources are read straight out of the source tree.
fn bundled_dictionary_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .resolve("resources/wordnet", tauri::path::BaseDirectory::Resource)
        .ok()
}

fn looks_like_database(dir: &Path) -> bool {
    dir.join("index.noun").is_file()
}

/// The database to read, preferring a copy the user installed themselves —
/// that is the one that exists precisely because the bundled resource didn't.
fn wordnet_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = user_dictionary_dir() {
        if looks_like_database(&dir) {
            return Some(dir);
        }
    }
    bundled_dictionary_dir(app).filter(|dir| looks_like_database(dir))
}

// ── Status ──

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryStatus {
    /// True when a database is present and lookups can answer offline.
    installed: bool,
    /// "bundled" (shipped with the app), "user" (downloaded on this machine),
    /// or "none".
    source: &'static str,
    /// Where a download would go, so the UI can name it.
    install_dir: String,
    /// True on macOS, where Dictionary Services answers even with no WordNet.
    has_system_dictionary: bool,
    version: &'static str,
}

/// Whether the offline dictionary/thesaurus database is available, and from
/// where.
#[tauri::command]
pub fn dictionary_status(app: tauri::AppHandle) -> Result<DictionaryStatus, String> {
    let user_dir = user_dictionary_dir()?;
    let user_installed = looks_like_database(&user_dir);
    let bundled = bundled_dictionary_dir(&app)
        .map(|dir| looks_like_database(&dir))
        .unwrap_or(false);

    Ok(DictionaryStatus {
        installed: user_installed || bundled,
        source: if user_installed {
            "user"
        } else if bundled {
            "bundled"
        } else {
            "none"
        },
        install_dir: user_dir.to_string_lossy().into_owned(),
        has_system_dictionary: cfg!(target_os = "macos"),
        version: WORDNET_VERSION,
    })
}

// ── Install ──

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    /// One of "download", "extract", "done".
    phase: &'static str,
    message: String,
    /// 0-100, or `None` for steps with no measurable total.
    percent: Option<u8>,
}

fn emit(
    window: &WebviewWindow,
    phase: &'static str,
    message: impl Into<String>,
    percent: Option<u8>,
) {
    let _ = window.emit(
        "dictionary-progress",
        Progress {
            phase,
            message: message.into(),
            percent,
        },
    );
}

/// Downloads the WordNet database into the per-user directory. Used when a
/// build shipped without the bundled resource — without this the dictionary
/// popover on Windows and Linux has nothing to answer from and no way to say
/// so. Roughly 16 MB compressed, 27 MB unpacked; progress is reported through
/// `dictionary-progress`.
#[tauri::command]
pub async fn install_dictionary(window: WebviewWindow) -> Result<(), String> {
    let dest = user_dictionary_dir()?;
    emit(
        &window,
        "download",
        "Downloading the dictionary database…",
        Some(0),
    );

    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;
    let mut response = client
        .get(ARCHIVE_URL)
        .send()
        .await
        .map_err(|e| format!("Failed to download the dictionary database: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Failed to download the dictionary database: server returned HTTP {}",
            response.status()
        ));
    }

    let total = response.content_length();
    let mut archive: Vec<u8> = Vec::with_capacity(total.unwrap_or(16 * 1024 * 1024) as usize);
    let mut last_percent = 0u8;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Download of the dictionary database was interrupted: {e}"))?
    {
        archive.extend_from_slice(&chunk);
        if let Some(total) = total.filter(|t| *t > 0) {
            let percent = (((archive.len() as u64).saturating_mul(100)) / total).min(100) as u8;
            // Emitting on every chunk would flood the webview; 1% steps are plenty.
            if percent > last_percent {
                last_percent = percent;
                emit(
                    &window,
                    "download",
                    format!(
                        "Downloading the dictionary database… {} of {} MB",
                        archive.len() as u64 / 1_048_576,
                        total / 1_048_576
                    ),
                    Some(percent),
                );
            }
        }
    }

    let digest = format!("{:x}", Sha256::digest(&archive));
    if digest != ARCHIVE_SHA256 {
        return Err(format!(
            "The downloaded dictionary database does not match its expected checksum \
             (expected {ARCHIVE_SHA256}, got {digest}). Nothing was installed."
        ));
    }

    emit(
        &window,
        "extract",
        "Unpacking the dictionary database…",
        None,
    );
    tauri::async_runtime::spawn_blocking(move || extract_database(&archive, &dest))
        .await
        .map_err(|e| e.to_string())??;

    emit(&window, "done", "The dictionary is ready.", Some(100));
    Ok(())
}

/// Unpacks just the twelve files lookups need out of the WordNet tarball,
/// which stores them under a single `dict/` directory.
fn extract_database(archive: &[u8], dest: &Path) -> Result<(), String> {
    let wanted = required_files();
    let staging = dest.with_extension("incoming");
    // Replace any half-finished previous attempt rather than merging into it.
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging)
        .map_err(|e| format!("Failed to create {}: {e}", staging.display()))?;

    let decoder = flate2::read::GzDecoder::new(archive);
    let mut tar = tar::Archive::new(decoder);
    for entry in tar
        .entries()
        .map_err(|e| format!("Failed to read the dictionary archive: {e}"))?
    {
        let mut entry = entry.map_err(|e| format!("Corrupt dictionary archive entry: {e}"))?;
        let path = entry
            .path()
            .map_err(|e| format!("Corrupt dictionary archive entry: {e}"))?
            .into_owned();
        // Match on the file name alone, so nothing in the archive can steer
        // the write outside `staging` via `..` or an absolute path.
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !wanted.iter().any(|w| w == name) {
            continue;
        }
        let target = staging.join(name);
        let mut out = std::fs::File::create(&target)
            .map_err(|e| format!("Failed to create {}: {e}", target.display()))?;
        std::io::copy(&mut entry, &mut out)
            .map_err(|e| format!("Failed to extract {}: {e}", target.display()))?;
    }

    let missing: Vec<&String> = wanted
        .iter()
        .filter(|f| !staging.join(f).is_file())
        .collect();
    if !missing.is_empty() {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!(
            "The dictionary archive was missing {} of the files lookups need ({}).",
            missing.len(),
            missing
                .iter()
                .map(|f| f.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }

    // Swap into place only once every file is on disk, so a failed install
    // never leaves a half-populated directory that `looks_like_database`
    // would happily accept.
    let _ = std::fs::remove_dir_all(dest);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create {}: {e}", parent.display()))?;
    }
    std::fs::rename(&staging, dest)
        .map_err(|e| format!("Failed to move the dictionary into {}: {e}", dest.display()))?;
    Ok(())
}

// ── Lookup ──

/// Look up `term` for a document in `language`, filling in whatever is
/// available.
///
/// English is served by the bundled WordNet (and, on macOS, by Dictionary
/// Services). Other languages have no glossed database to draw definitions
/// from, so they get synonyms out of the language pack's thesaurus — which is
/// the half a writer reaches for anyway — and an honest "no definition".
#[tauri::command]
pub fn lookup_dictionary_definition(
    app: tauri::AppHandle,
    term: String,
    language: Option<String>,
) -> DictionaryLookupResult {
    let language = language.unwrap_or_default();
    let is_english = language.is_empty()
        || language.eq_ignore_ascii_case("auto")
        || language.to_lowercase().starts_with("en");

    let trimmed = term.trim();
    if trimmed.is_empty() {
        return DictionaryLookupResult {
            database_available: true,
            ..Default::default()
        };
    }

    // Whatever the system has for *this* language, and nothing else. Asking
    // macOS to choose is what put Spanish definitions in English documents.
    #[cfg(target_os = "macos")]
    let (definition, thesaurus_entry) = macos::lookup(trimmed, &language);
    #[cfg(not(target_os = "macos"))]
    let (definition, thesaurus_entry): (Option<String>, Option<String>) = (None, None);

    if !is_english {
        return lookup_non_english(trimmed, &language, definition);
    }

    let dir = wordnet_dir(&app);
    // On macOS a language-matched system dictionary answers on its own, so a
    // missing WordNet database is not necessarily why a word came back empty.
    let database_available = dir.is_some() || definition.is_some();

    // WordNet covers whatever the system dictionary didn't. On Windows and
    // Linux that's everything; on macOS it's typically just the thesaurus half.
    let needs_wordnet = definition.is_none() || thesaurus_entry.is_none();
    let wordnet_entry = if needs_wordnet {
        dir.and_then(|dir| WordNet::shared(&dir).ok())
            .map(|wn| wn.lookup(trimmed))
            .filter(|entry| !entry.is_empty())
    } else {
        None
    };

    let wordnet_definition = wordnet_entry.as_ref().and_then(wordnet::format_definition);

    // Only surface the structured lists when the system thesaurus came up
    // empty — otherwise the frontend would show two competing synonym sets.
    let (synonym_list, antonym_list) = match (&thesaurus_entry, &wordnet_entry) {
        (None, Some(entry)) => (
            Some(entry.synonyms.clone()).filter(|s| !s.is_empty()),
            Some(entry.antonyms.clone()).filter(|a| !a.is_empty()),
        ),
        _ => (None, None),
    };

    DictionaryLookupResult {
        definition: definition.or(wordnet_definition),
        synonyms: thesaurus_entry,
        synonym_list,
        antonym_list,
        database_available,
        missing_language_pack: None,
    }
}

/// Definitions, synonyms and antonyms from the installed language pack.
///
/// Definitions come from the prepared Wiktionary database, looked up under
/// every headword the word resolves to — running text is mostly inflected
/// forms, which have no entry of their own ("sugieren" is answered by
/// *sugerir*). Synonyms are the
/// union of Wiktionary's and the MyThes thesaurus's, since the two disagree
/// about coverage and neither is a superset. Antonyms exist only in the
/// Wiktionary half — MyThes records none at all.
fn lookup_non_english(
    term: &str,
    language: &str,
    system_definition: Option<String>,
) -> DictionaryLookupResult {
    let definitions = crate::language_packs::definitions(language);
    let thesaurus = crate::language_packs::thesaurus(language);
    if definitions.is_none() && thesaurus.is_none() {
        // Still hand back whatever the system dictionary had, so a Mac with a
        // Spanish dictionary enabled is not left with a blank popover.
        return DictionaryLookupResult {
            definition: system_definition,
            database_available: false,
            missing_language_pack: Some(language.to_string()),
            ..Default::default()
        };
    }

    let entries: Vec<(String, Vec<crate::language_packs::DefinitionSense>)> = definitions
        .map(|source| {
            crate::language_packs::headwords(language, term)
                .into_iter()
                .map(|headword| {
                    let senses = source.lookup(&headword);
                    (headword, senses)
                })
                .collect()
        })
        .unwrap_or_default();

    let mut synonyms: Vec<String> = Vec::new();
    let mut antonyms: Vec<String> = Vec::new();
    let push = |list: &mut Vec<String>, word: &str, limit: usize| {
        if list.len() < limit
            && !word.eq_ignore_ascii_case(term)
            && !list
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(word))
        {
            list.push(word.to_string());
        }
    };

    for sense in entries.iter().flat_map(|(_, senses)| senses) {
        for word in &sense.synonyms {
            push(&mut synonyms, word, MAX_THESAURUS_SYNONYMS);
        }
        for word in &sense.antonyms {
            push(&mut antonyms, word, MAX_THESAURUS_ANTONYMS);
        }
    }
    if let Some(thesaurus) = thesaurus {
        let words =
            std::iter::once(term).chain(entries.iter().map(|(headword, _)| headword.as_str()));
        for word in words {
            for sense in thesaurus.lookup(word) {
                for synonym in sense.synonyms {
                    push(&mut synonyms, &synonym, MAX_THESAURUS_SYNONYMS);
                }
            }
        }
    }

    let pack_definition = entries
        .iter()
        .filter_map(|(headword, senses)| format_pack_definition(headword, senses))
        .collect::<Vec<_>>()
        .join("\n\n");

    DictionaryLookupResult {
        // A dictionary the user installed themselves beats ours, exactly as it
        // does for English.
        definition: system_definition.or_else(|| Some(pack_definition).filter(|d| !d.is_empty())),
        synonyms: None,
        synonym_list: Some(synonyms).filter(|s| !s.is_empty()),
        antonym_list: Some(antonyms).filter(|a| !a.is_empty()),
        database_available: true,
        missing_language_pack: None,
    }
}

/// Renders senses the way `wordnet::format_definition` renders English ones,
/// so the popover reads the same in either language: the headword and its part
/// of speech, then numbered senses.
fn format_pack_definition(
    term: &str,
    senses: &[crate::language_packs::DefinitionSense],
) -> Option<String> {
    if senses.is_empty() {
        return None;
    }

    let mut out = String::new();
    let mut current_pos: Option<&str> = None;
    let mut index = 0usize;

    for sense in senses {
        let pos = sense.part_of_speech.as_deref();
        if current_pos != pos {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(term);
            if let Some(pos) = pos {
                out.push(' ');
                out.push_str(pos);
            }
            out.push('\n');
            current_pos = pos;
            index = 0;
        }
        index += 1;
        out.push_str(&format!("{index}. {}\n", sense.text));
    }

    Some(out.trim_end().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// One raw ustar record. Written by hand rather than with `tar::Builder`
    /// because the builder refuses to *write* a traversal path — and a
    /// traversal path is exactly what the extractor has to survive reading.
    fn tar_record(name: &str, contents: &str) -> Vec<u8> {
        let mut header = [0u8; 512];
        let write = |header: &mut [u8; 512], at: usize, value: &[u8]| {
            header[at..at + value.len()].copy_from_slice(value);
        };
        write(&mut header, 0, name.as_bytes());
        write(&mut header, 100, b"0000644\0"); // mode
        write(&mut header, 108, b"0000000\0"); // uid
        write(&mut header, 116, b"0000000\0"); // gid
        write(
            &mut header,
            124,
            format!("{:011o}\0", contents.len()).as_bytes(),
        );
        write(&mut header, 136, b"00000000000\0"); // mtime
        write(&mut header, 148, b"        "); // checksum field, spaces while summing
        write(&mut header, 156, b"0"); // typeflag: regular file
        write(&mut header, 257, b"ustar\000");
        let checksum: u32 = header.iter().map(|b| u32::from(*b)).sum();
        write(&mut header, 148, format!("{checksum:06o}\0 ").as_bytes());

        let mut record = header.to_vec();
        record.extend_from_slice(contents.as_bytes());
        record.resize(record.len().div_ceil(512) * 512, 0);
        record
    }

    /// A gzipped tarball shaped like Princeton's: everything under `dict/`.
    fn fake_archive(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut tar_bytes = Vec::new();
        for (name, contents) in entries {
            tar_bytes.extend_from_slice(&tar_record(name, contents));
        }
        tar_bytes.extend_from_slice(&[0u8; 1024]); // end-of-archive marker

        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(&tar_bytes).unwrap();
        encoder.finish().unwrap()
    }

    fn complete_entries() -> Vec<(String, String)> {
        required_files()
            .into_iter()
            .map(|f| (format!("dict/{f}"), format!("contents of {f}")))
            .collect()
    }

    fn as_refs(entries: &[(String, String)]) -> Vec<(&str, &str)> {
        entries
            .iter()
            .map(|(a, b)| (a.as_str(), b.as_str()))
            .collect()
    }

    #[test]
    fn extract_keeps_the_files_lookups_need() {
        let entries = complete_entries();
        let archive = fake_archive(&as_refs(&entries));
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("wordnet");

        extract_database(&archive, &dest).unwrap();

        assert!(looks_like_database(&dest));
        for file in required_files() {
            assert!(dest.join(&file).is_file(), "missing {file}");
        }
    }

    #[test]
    fn extract_ignores_everything_else_in_the_archive() {
        let mut entries = complete_entries();
        entries.push(("dict/cntlist.rev".into(), "not needed".into()));
        entries.push(("dict/dbfiles/noun.animal".into(), "not needed".into()));
        let archive = fake_archive(&as_refs(&entries));
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("wordnet");

        extract_database(&archive, &dest).unwrap();

        assert!(!dest.join("cntlist.rev").exists());
        assert!(!dest.join("dbfiles").exists());
    }

    #[test]
    fn extract_cannot_be_steered_outside_the_destination() {
        let mut entries = complete_entries();
        entries.push(("../../escaped.txt".into(), "pwned".into()));
        let archive = fake_archive(&as_refs(&entries));
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("nested").join("wordnet");

        extract_database(&archive, &dest).unwrap();

        assert!(!tmp.path().join("escaped.txt").exists());
        assert!(!dest.join("escaped.txt").exists());
    }

    #[test]
    fn an_incomplete_archive_installs_nothing() {
        let mut entries = complete_entries();
        entries.pop(); // one file short
        let archive = fake_archive(&as_refs(&entries));
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("wordnet");

        let error = extract_database(&archive, &dest).expect_err("should refuse");
        assert!(error.contains("missing"), "unexpected error: {error}");
        // A half-populated directory would look installed to `wordnet_dir`.
        assert!(!dest.exists());
        assert!(!dest.with_extension("incoming").exists());
    }

    #[test]
    fn extract_replaces_a_previous_install() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("wordnet");
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join("stale.txt"), "old").unwrap();

        let entries = complete_entries();
        let archive = fake_archive(&as_refs(&entries));
        extract_database(&archive, &dest).unwrap();

        assert!(!dest.join("stale.txt").exists());
        assert!(looks_like_database(&dest));
    }
}
