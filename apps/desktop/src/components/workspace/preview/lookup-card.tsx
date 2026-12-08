/**
 * Define and Translate, for text selected in a paper: a card beside it.
 * Definitions come from the dictionary that ships with the app (WordNet,
 * English, on the device). Translations come from MyMemory, a free online
 * service: the selected text is sent there, into the system's language.
 */
import { invoke } from "@tauri-apps/api/core";
import { Loader2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";

export interface Lookup {
  kind: "define" | "translate";
  text: string;
  at: { left: number; top: number };
}

interface DictionaryResult {
  definition: string | null;
  synonymList: string[] | null;
}

/** The language translations go into: the system's (English if it is). */
export function targetLanguage(): string {
  const lang = (navigator.language || "en").slice(0, 2).toLowerCase();
  return lang;
}

/** What a selection can be defined as: a word or a short phrase. */
export function definable(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return words.length >= 1 && words.length <= 3 && text.trim().length <= 40;
}

async function translate(text: string): Promise<string> {
  const to = targetLanguage();
  // Into the system's language, from whatever the text is in (MyMemory
  // tells the source language itself).
  const pair = `autodetect|${to}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text.slice(0, 500),
  )}&langpair=${encodeURIComponent(pair)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The service answered ${response.status}`);
  const data = (await response.json()) as {
    responseData?: { translatedText?: string };
  };
  const out = data.responseData?.translatedText?.trim();
  if (!out) throw new Error("No translation came back");
  return out;
}

export function LookupCard({
  lookup,
  onClose,
}: {
  lookup: Lookup;
  onClose: () => void;
}) {
  const [result, setResult] = useState<{
    text?: string;
    synonyms?: string[];
    error?: string;
  } | null>(null);
  useEffect(() => {
    let live = true;
    setResult(null);
    const run =
      lookup.kind === "define"
        ? invoke<DictionaryResult>("lookup_dictionary_definition", {
            term: lookup.text.trim(),
            language: "en",
          }).then((r) => ({
            text: r.definition ?? undefined,
            synonyms: r.synonymList?.slice(0, 8),
            error: r.definition ? undefined : "No definition found.",
          }))
        : translate(lookup.text).then((text) => ({ text }));
    run
      .catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      }))
      .then((r) => {
        if (live) setResult(r);
      });
    return () => {
      live = false;
    };
  }, [lookup]);
  const width = IS_IPAD ? 380 : 320;
  return (
    <>
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-40 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={lookup.kind === "define" ? "Definition" : "Translation"}
        className="glass fixed z-50 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
        style={{
          width,
          left: Math.max(
            8,
            Math.min(lookup.at.left, window.innerWidth - width - 8),
          ),
          top: Math.min(lookup.at.top + 8, window.innerHeight - 260),
        }}
      >
        <div className="mb-1.5 flex items-start gap-2">
          <p
            className={cn(
              "min-w-0 flex-1 font-medium",
              IS_IPAD ? "text-[15px]" : "text-sm",
              lookup.kind === "translate" &&
                "line-clamp-2 text-muted-foreground",
            )}
          >
            {lookup.text}
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted"
          >
            <XIcon className="size-4" />
          </button>
        </div>
        {!result ? (
          <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
        ) : result.error ? (
          <p className="text-muted-foreground text-sm">{result.error}</p>
        ) : (
          <>
            <p
              className={cn(
                "max-h-60 overflow-y-auto whitespace-pre-wrap leading-snug",
                IS_IPAD ? "text-[15px]" : "text-sm",
              )}
            >
              {result.text}
            </p>
            {result.synonyms && result.synonyms.length > 0 && (
              <p className="mt-2 text-muted-foreground text-xs">
                Also: {result.synonyms.join(", ")}
              </p>
            )}
          </>
        )}
        {lookup.kind === "translate" && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            Translated online by MyMemory.
          </p>
        )}
      </div>
    </>
  );
}
