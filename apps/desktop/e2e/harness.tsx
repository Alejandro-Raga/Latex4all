import * as React from "react";
/**
 * Pages for the WebKit end-to-end tests: one piece of the app at a time,
 * picked by ?scenario=, with Tauri stubbed out (no native side here).
 */
import { useIPadPanels, useReaderFull } from "@/stores/reader-full-store";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
} from "@codemirror/view";
import { latex } from "codemirror-lang-latex";
import { ThemeProvider } from "next-themes";
import "../src/styles/globals.css";
import { ThemeBridge } from "@/components/theme-bridge";
import {
  CommandPalette,
  useCommandPalette,
} from "@/components/workspace/command-palette";
import {
  RightDock,
  WideDockPanel,
} from "@/components/workspace/dock/right-dock";
import { PdfViewer } from "@/components/workspace/preview/pdf-viewer";
import { VaultGraph } from "@/components/workspace/vault-graph";
import { themedEditor } from "@/components/workspace/editor/editor-theme";
import { THEME_IDS } from "@/lib/app-themes";
import { useCitationCheck } from "@/components/workspace/citation-check";
import { parseNote } from "@/lib/vault/parse";
import { buildVaultIndex } from "@/lib/vault/vault-index";
import { useDockStore } from "@/stores/dock-store";
import { useVaultStore } from "@/stores/vault-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { useZoteroLibrary } from "@/lib/zotero-library";
import { useDocumentStore } from "@/stores/document-store";
import { installFullTextOnHover } from "@/lib/full-text-on-hover";
import { installWheelSideways } from "@/lib/wheel-sideways";
import { ChatComposer } from "@/components/claude-chat/chat-composer";
import { LibraryView } from "@/components/library-view";
import { HelpDialog, useHelp } from "@/components/help-view";
import { BugReportDialog, useBugReport } from "@/components/bug-report-dialog";
import { useAiUsage } from "@/lib/ai-usage";
import { useClaudeSetupStore } from "@/stores/claude-setup-store";
import { DeckSurface } from "@/components/deck-surface";
import { AppRail } from "@/components/app-rail";
import { Toaster } from "@/components/ui/sonner";
import { ProjectPicker } from "@/components/project-picker";
import { useProjectStore } from "@/stores/project-store";

// As the app does at startup.
installWheelSideways();
installFullTextOnHover();
const params = new URLSearchParams(location.search);
const scenario = params.get("scenario");
// ?ipad: the iPad app's look and touch styles, as main.tsx sets them.
if (params.has("ipad")) document.documentElement.classList.add("ipad");
const root = createRoot(document.getElementById("root") as HTMLElement);
const chrome = {
  "--titlebar-height": "30px",
  "--workspace-topbar-height": "40px",
} as React.CSSProperties;

/** As the app lays itself out: the bar on top, the menu on the left. */
function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen flex-col" style={chrome}>
      <div className="app-titlebar h-[var(--titlebar-height)] shrink-0 bg-frame" />
      <div
        className="flex min-h-0 flex-1"
        style={{ "--titlebar-height": "0px" } as React.CSSProperties}
      >
        <AppRail />
        <div className="h-full min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

if (scenario === "dock") {
  (window as any).dock = useDockStore;
  useDockStore.setState({
    collapsed: { reference: false, vault: false, notes: false },
  });
  useDockStore.getState().setOpen("reference", true);
  function Dock() {
    const wide = useDockStore((s) => s.wide);
    return (
      <div className="flex h-full" style={chrome}>
        <div className="min-w-0 flex-1" data-testid="pane">
          {wide ? <WideDockPanel /> : "pane"}
        </div>
        <div style={{ width: 380 }}>
          <RightDock />
        </div>
      </div>
    );
  }
  root.render(<Dock />);
}

if (scenario === "reader") {
  if (params.get("zoteroPaper")) {
    useZoteroStore.setState({
      apiKey: "k",
      userID: "1",
      isAuthenticated: true,
    } as never);
  }
  // The Library's reader on a project's draft (highlights kept here).
  fetch(`/examples/${params.get("pdf") ?? "letter-formal"}/main.pdf`)
    .then((r) => r.arrayBuffer())
    .then(async (buf) => {
      const { PaperReader } = await import(
        "@/components/workspace/preview/paper-reader"
      );
      root.render(
        <ThemeProvider attribute="class" defaultTheme="light">
          <div style={{ height: "100vh", ...chrome }}>
            <PaperReader
              paper={
                // ?zoteroPaper=1: a Zotero paper (its drawings saved there).
                params.get("zoteroPaper")
                  ? {
                      id: "zotero:PAPER001",
                      label: "Paper",
                      data: new Uint8Array(buf),
                      zotero: {
                        itemKey: "PAPER001",
                        attachmentKey: "PDF00001",
                      },
                    }
                  : {
                      id: "/drafts/Draft.pdf",
                      label: "Draft",
                      data: new Uint8Array(buf),
                      filePath: "/drafts/Draft.pdf",
                    }
              }
              visible
              inline
            />
          </div>
        </ThemeProvider>,
      );
    });
}

if (scenario === "pdf") {
  fetch(
    params.get("src") ??
      `/examples/${params.get("pdf") ?? "report-scientific"}/main.pdf`,
  )
    .then((r) => r.arrayBuffer())
    .then((buf) => {
      // ?focus=1: a highlight on page 3, and the viewer's way to it on
      // window.focusAnnotation, as a note's highlight link uses.
      const focus = { current: null as ((key: string) => boolean) | null };
      (window as any).focusAnnotation = (key: string) =>
        focus.current?.(key) ?? false;
      const annotations = params.get("focus")
        ? [
            {
              key: "FOCUS123",
              pageIndex: 2,
              rects: [[72, 300, 400, 312]] as [
                number,
                number,
                number,
                number,
              ][],
              color: "#ffd400",
              type: "highlight" as const,
            },
          ]
        : undefined;
      function Viewer() {
        const [scale, setScale] = useState(1);
        return (
          <div className="flex h-full flex-col">
            <PdfViewer
              data={new Uint8Array(buf)}
              annotations={annotations}
              focusAnnotationRef={focus}
              scale={scale}
              onScaleChange={setScale}
              theme={(params.get("ptheme") ?? "light") as never}
              onThemeChange={() => {}}
              onTextSelect={(s) => {
                (window as any).lastSelection = s?.text ?? null;
                (window as any).lastRects = s?.rects ?? null;
                (window as any).lastPageHeight = s?.pageHeight ?? null;
              }}
            />
          </div>
        );
      }
      root.render(<Viewer />);
    });
}

if (scenario === "graph") {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nodes = Array.from({ length: 60 }, (_, i) => ({
    id: `n${i}`,
    label: i === 0 ? "Centre" : `Note ${i}`,
    color: ["#3b82f6", "#f59e0b", "#10b981"][i % 3],
    centre: i === 0,
  }));
  const links: { source: string; target: string }[] = [];
  for (let i = 1; i < 60; i++) {
    links.push({ source: `n${i}`, target: `n${Math.floor(rnd() * i)}` });
  }
  // ?layout=radial: the centre's neighbourhood two steps out, by ring.
  const radial = params.get("layout") === "radial";
  let shown = nodes as ((typeof nodes)[number] & { ring?: number })[];
  if (radial) {
    const ring = new Map([["n0", 0]]);
    for (let step = 1; step <= 2; step++) {
      for (const l of links) {
        for (const [a, b] of [
          [l.source, l.target],
          [l.target, l.source],
        ]) {
          if (ring.get(a) === step - 1 && !ring.has(b)) ring.set(b, step);
        }
      }
    }
    shown = nodes
      .filter((n) => ring.has(n.id))
      .map((n) => ({ ...n, ring: ring.get(n.id) }));
  }
  const ids = new Set(shown.map((n) => n.id));
  root.render(
    <div style={{ width: 800, padding: 16 }}>
      <VaultGraph
        nodes={shown}
        links={links.filter((l) => ids.has(l.source) && ids.has(l.target))}
        layout={radial ? "radial" : "force"}
        height={500}
        onOpen={(id) => {
          (window as any).opened = id;
        }}
      />
    </div>,
  );
}

const SAMPLE = String.raw`\documentclass{article}
\begin{document}
\section{Introduction}
% A comment about the draft
Firms \emph{underinvest} in research \cite{nelson1959}, see
\ref{eq:1} and $x^2 + \alpha_1 = 42$.
\begin{equation}\label{eq:1}
  f(x) = \frac{1}{2} \sum_{i=0}^{n} x_i
\end{equation}
\verb|code| and 3.5 cm.
\end{document}
`;

function mountEditor(el: HTMLDivElement | null) {
  if (!el || el.childElementCount) return;
  new EditorView({
    parent: el,
    state: EditorState.create({
      doc: SAMPLE,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        latex({ enableLinting: false, enableAutocomplete: false }),
        themedEditor(document.documentElement.classList.contains("theme-dark")),
      ],
    }),
  });
}

if (scenario === "projects") {
  const now = Date.now();
  const projects = [
    ["Conference talk", "Presentation"],
    ["Paper on corporate science", "Article"],
    ["Old thesis", "Thesis"],
    ["Grant proposal", null],
    ["Reading notes", null],
  ] as const;
  useProjectStore.setState({
    recentProjects: projects.map(([name], i) => ({
      path: `/Users/me/Projects/${name}`,
      name,
      lastOpened: now - i * 3_600_000,
    })),
    projectTypes: Object.fromEntries(
      projects
        .filter(([, type]) => type)
        .map(([name, type]) => [`/Users/me/Projects/${name}`, type as string]),
    ),
    favorites: ["/Users/me/Projects/Paper on corporate science"],
    sharedProjects: { abc: "/Users/me/Projects/Conference talk" },
    projectView: (params.get("view") as "grid" | "list") ?? "grid",
    typeFilter: null,
  });
  root.render(
    <ThemeProvider
      attribute="class"
      themes={THEME_IDS}
      defaultTheme="light"
      forcedTheme={params.get("theme") ?? undefined}
    >
      <ThemeBridge />
      <AppFrame>
        <ProjectPicker />
      </AppFrame>
    </ThemeProvider>,
  );
} else if (scenario === "deck-cards") {
  // A slide of each shape, drawn here: what MuPDF would hand the card.
  const slide = (aspect: number, label: string) => {
    const canvas = document.createElement("canvas");
    canvas.width = 420;
    canvas.height = Math.round(420 / aspect);
    const g = canvas.getContext("2d") as CanvasRenderingContext2D;
    g.fillStyle = "#1e3a8a";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#fff";
    g.font = "bold 40px sans-serif";
    g.fillText(label, 30, canvas.height / 2);
    return canvas.toDataURL();
  };
  const decks = [
    { name: "16:9", aspectRatio: 16 / 9, pages: 14, two: true },
    { name: "16:10", aspectRatio: 1.6, pages: 9, two: true },
    { name: "4:3", aspectRatio: 4 / 3, pages: 22, two: true },
    { name: "one slide", aspectRatio: 16 / 9, pages: 1, two: false },
  ];
  root.render(
    <div className="flex gap-6 bg-background p-6" style={{ width: 1000 }}>
      {decks.map((d) => (
        <div
          key={d.name}
          data-card={d.name}
          className="relative aspect-[3/4] overflow-hidden rounded-lg border"
          style={{ width: 200 }}
        >
          <DeckSurface
            deck={{
              url: slide(d.aspectRatio, `${d.name} title`),
              nextUrl: d.two ? slide(d.aspectRatio, "Slide 2") : undefined,
              aspectRatio: d.aspectRatio,
              pages: d.pages,
            }}
            slides
            projectName={d.name}
          />
        </div>
      ))}
    </div>,
  );
} else if (scenario === "theme") {
  const theme = params.get("theme") ?? "light";
  root.render(
    <ThemeProvider attribute="class" themes={THEME_IDS} forcedTheme={theme}>
      <ThemeBridge />
      <div className="flex h-full bg-background text-foreground">
        <div className="w-40 border-r bg-sidebar p-3 text-sm">
          <div className="rounded-md bg-sidebar-accent px-2 py-1">themed</div>
          <div className="px-2 py-1 text-muted-foreground">main.tex</div>
          <button
            type="button"
            className="mt-2 rounded-md bg-primary px-2 py-1 text-primary-foreground"
          >
            Compile
          </button>
        </div>
        <div className="min-w-0 flex-1" ref={mountEditor} />
      </div>
    </ThemeProvider>,
  );
}

if (scenario === "palette") {
  (window as any).dock = useDockStore;
  useDockStore.setState({ open: { reference: false, vault: false } });
  useDocumentStore.setState({
    projectRoot: "/p/demo",
    files: [
      {
        id: "main.tex",
        relativePath: "main.tex",
        name: "main.tex",
        type: "tex",
        content: "",
      },
      {
        id: "refs.bib",
        relativePath: "refs.bib",
        name: "refs.bib",
        type: "bib",
        content: "",
      },
    ],
  } as never);
  useCommandPalette.getState().setOpen(true);
  root.render(
    <ThemeProvider attribute="class" themes={THEME_IDS}>
      <CommandPalette />
    </ThemeProvider>,
  );
}

if (scenario === "workspace") {
  const theme = params.get("theme") ?? "light";
  const tex = (name: string, content: string) => ({
    id: name,
    relativePath: name,
    name: name.split("/").pop(),
    type: name.endsWith(".bib")
      ? "bib"
      : name.endsWith(".png")
        ? "image"
        : "tex",
    content,
  });
  useDocumentStore.setState({
    projectRoot: "/p/Science Policy Paper",
    initialized: true,
    activeFileId: "main.tex",
    files: [
      tex("main.tex", SAMPLE),
      tex("chapters/intro.tex", "\\section{Intro}"),
      tex("chapters/methods.tex", "\\section{Methods}"),
      tex("refs.bib", "@article{a, title={A}}"),
      tex("figures/plot.png", ""),
    ],
  } as never);
  useDockStore.setState({
    collapsed: { reference: false, vault: false, notes: false },
  });
  useDockStore.getState().setOpen("notes", true);
  if (params.get("copies")) {
    // Copies a sync made: one the same as its original, one of Git's
    // pointer file, one that differs.
    const rootPath = "/p/Science Policy Paper";
    const disk = new Map<string, string>([
      [`${rootPath}/main.tex`, SAMPLE],
      [`${rootPath}/refs.bib`, "@article{a, title={A}}"],
      [`${rootPath}/refs (conflicted copy).bib`, "@article{a, title={A}}"],
      [`${rootPath}/.git (conflicted copy)`, "gitdir: elsewhere"],
      [
        `${rootPath}/main (conflicted copy).tex`,
        SAMPLE.replace("Introduction", "Overview"),
      ],
    ]);
    (window as any).__copiesDisk = disk;
    const { files } = useDocumentStore.getState();
    const extra = [...disk.keys()]
      .map((k) => k.slice(rootPath.length + 1))
      .filter((r) => !files.some((f) => f.relativePath === r))
      .map((r) => ({
        ...tex(r, disk.get(`${rootPath}/${r}`) ?? ""),
        type: "other",
      }));
    useDocumentStore.setState({
      files: [...files, ...extra],
      refreshFiles: async () => {
        useDocumentStore.setState((st) => ({
          files: st.files.filter(
            (f) =>
              !disk.size ||
              disk.has(`${rootPath}/${f.relativePath}`) ||
              !/conflicted copy/.test(f.relativePath),
          ),
        }));
      },
      saveAllFiles: async () => {},
    } as never);
  }
  if (params.get("dialog") === "cite") {
    // A project citing papers: some in the bibliography, some in the vault.
    const many = Number(params.get("many") ?? 0);
    const cites = [
      ...Array.from(
        { length: many },
        (_, i) => `author${i}_a_rather_long_title_word_${2000 + (i % 25)}`,
      ),
      "nelson_simple_1959",
      "arrow1962",
      "cohen_absorptive_1990",
      "zahra_absorptive_2002",
      "todorova_absorptive_2007",
      "lane_reflexive_2006",
      "volberda_perspective_2010",
      "unknown2020",
      "missing_key_2021",
    ];
    const tex = `\\section{Intro}\n${cites.map((c) => `\\cite{${c}}`).join(" ")}`;
    const bib = cites
      .slice(0, 7)
      .concat(["never_cited_2019", "also_unused_2018"])
      .map((k) => `@article{${k},\n  title = {A paper called ${k}},\n}`)
      .join("\n\n");
    const { files } = useDocumentStore.getState();
    useDocumentStore.setState({
      files: files.map((f) =>
        f.id === "main.tex"
          ? { ...f, content: tex }
          : f.id === "refs.bib"
            ? { ...f, content: bib }
            : f,
      ),
    } as never);
    const notes = [
      parseNote(
        "Papers/Nelson1959.md",
        "---\ncitekey: nelson_simple_1959\n---\n",
      ),
      parseNote("Papers/Arrow1962.md", "---\ncitekey: arrow1962\n---\n"),
    ];
    const source = {
      kind: "local",
      label: "Commonplace",
      load: async () => ({
        notes,
        attachments: new Map(),
        versions: new Map(),
        templates: [],
        newNoteFolder: null,
      }),
    };
    useVaultStore.setState({ source, index: buildVaultIndex(notes) } as never);
    useZoteroStore.setState({
      isAuthenticated: true,
      apiKey: "k",
      userID: "1",
    });
    setTimeout(() => useCitationCheck.getState().show(), 500);
  }
  if (params.get("dialog") === "zotero-target") {
    useZoteroLibrary.setState({
      mirror: {
        format: 2,
        userID: "1",
        version: 1,
        items: {},
        attachments: {},
        collections: [
          { key: "POL", name: "Policy", parentKey: false, itemCount: 0 },
          { key: "EU", name: "EU programmes", parentKey: "POL", itemCount: 0 },
        ],
      },
    });
    import("@/components/workspace/zotero-target-dialog").then((m) => {
      (window as any).chooseZoteroTarget = m.chooseZoteroTarget;
    });
  }
  import("@/components/workspace/workspace-layout").then(
    ({ WorkspaceLayout }) =>
      root.render(
        <ThemeProvider attribute="class" themes={THEME_IDS} forcedTheme={theme}>
          <ThemeBridge />
          <AppFrame>
            <WorkspaceLayout />
          </AppFrame>
        </ThemeProvider>,
      ),
  );
}

if (scenario === "grammar") {
  const theme = params.get("theme") ?? "light";
  import("@/components/workspace/editor/grammar-issue-popover").then(
    ({ GrammarIssuePopover }) =>
      root.render(
        <ThemeProvider attribute="class" themes={THEME_IDS} forcedTheme={theme}>
          <ThemeBridge />
          <div className="h-full bg-background p-4 text-foreground">
            <GrammarIssuePopover
              issue={{
                from: 0,
                to: 5,
                message: "Possible spelling mistake found.",
                shortMessage: "Spelling mistake",
                replacements: ["research", "researcher", "researched"],
                category: "Possible Typo",
                isSpelling: true,
              }}
              flaggedText="reserch"
              anchor={{ x: 20, y: 20 }}
              onReplace={() => {}}
              onIgnore={() => {}}
              onDismiss={() => {}}
            />
          </div>
        </ThemeProvider>,
      ),
  );
}

if (scenario === "vault") {
  // A vault held in memory, so notes can be written and then checked.
  const files = new Map<string, string>([
    [
      "Papers/Cohen1990.md",
      "---\ntitle: 'Absorptive capacity: a new perspective on learning and innovation'\ncitekey: cohen_absorptive_1990\nauthors:\n- Wesley M. Cohen\nyear: 1990\n---\n%% begin zotero %%\n# Absorptive capacity\n%% end zotero %%\n\n## My notes\n\n",
    ],
    [
      "Lecturas/A human capability approach.md",
      "---\nTitle: A human capability approach to transformative innovation policy\nYear: 2025\nAuthors: Alejandra Boni\n---\n",
    ],
    ["Ideas/My idea.md", "Something to link."],
    // A paper note as the Zotero sync writes it, and an idea quoting it.
    [
      "Papers/Arora2018.md",
      '---\ntitle: The decline of science in corporate R&D\ncitekey: Arora2018\nzotero_key: ARORA001\nyear: 2018\ntags:\n- paper\n---\n%% begin zotero %%\n# The decline of science in corporate R&D\n\n## Highlights\n\n> Large firms have withdrawn from research.\n> — [p. 3](zotero://open-pdf/library/items/PDF00001?page=3&annotation=ANN00001) #hl/blue\n\n^ann00001\n\n<em style="opacity: 0.6">Fits my argument on budgets</em>\n\n> Publications per firm fell.\n> — [p. 5](zotero://open-pdf/library/items/PDF00001?page=5&annotation=ANN00002) #hl/yellow\n\n^ann00002\n%% end zotero %%\n\n## My notes\n\n',
    ],
    [
      "Ideas/Firms retreat from research.md",
      "---\ntags:\n- idea\n---\n## The idea\n\n%% begin zotero %%\n## Passages\n\n### [[Arora2018]] The decline of science in corporate R&D\n\n> Large firms have withdrawn from research.\n> — [[Arora2018#^ann00001|Arora2018, p. 3]] · [PDF](zotero://open-pdf/library/items/PDF00001?page=3&annotation=ANN00001)\n%% end zotero %%\n",
    ],
  ]);
  (window as any).vaultFiles = files;
  if (params.get("zotero")) {
    // Zotero answering for Arora2018: its PDF and two highlights; the tags
    // put on (or taken off) highlights kept to check.
    files.set(
      "Topics/Corporate science.md",
      "---\ntags:\n- topic\n---\n## Definition\n\n%% begin zotero %%\n## Literature\n\n%% end zotero %%\n",
    );
    const tagged: Record<string, { tag: string }[]> = {};
    (window as any).zoteroTags = tagged;
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200 });
    window.fetch = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      const key = /\/items\/([A-Z0-9]{8})/.exec(u)?.[1] ?? "";
      if (init?.method === "PATCH") {
        tagged[key] = JSON.parse(String(init.body)).tags;
        return new Response(null, { status: 204 });
      }
      if (u.includes("/ARORA001/children"))
        return json([
          {
            key: "PDF00001",
            data: {
              itemType: "attachment",
              contentType: "application/pdf",
              linkMode: "imported_file",
            },
          },
        ]);
      if (u.includes("/PDF00001/children"))
        return json(
          [
            [
              "ANN00001",
              "Large firms have withdrawn from research.",
              2,
              "#2ea8e5",
            ],
            ["ANN00002", "Publications per firm fell.", 4, "#ffd400"],
          ].map(([k, text, page, color]) => ({
            key: k,
            data: {
              itemType: "annotation",
              annotationType: "highlight",
              annotationText: text,
              annotationColor: color,
              annotationPageLabel: String(Number(page) + 1),
              annotationPosition: JSON.stringify({ pageIndex: page }),
              annotationSortIndex: `0000${page}|000100|00010`,
            },
          })),
        );
      if (key === "ARORA001")
        return json({
          version: 1,
          data: {
            itemType: "journalArticle",
            title: "The decline of science in corporate R&D",
            date: "2018",
            creators: [{ creatorType: "author", lastName: "Arora" }],
            tags: [],
          },
        });
      if (key) return json({ version: 1, data: { tags: tagged[key] ?? [] } });
      return json([]);
    }) as typeof fetch;
    useZoteroStore.setState({
      isAuthenticated: true,
      apiKey: "k",
      userID: "1",
    } as never);
  }
  const source = {
    kind: "local",
    label: "Vault",
    load: async () => ({
      notes: [...files].map(([p, t]) => parseNote(p, t)),
      attachments: new Map(),
      versions: new Map(),
      templates: [],
      newNoteFolder: null,
    }),
    readAttachment: async () => new Uint8Array(),
    readNote: async (p: string) => ({
      text: files.get(p) ?? "",
      version: null,
    }),
    writeNote: async (p: string, t: string) => {
      files.set(p, t);
      return null;
    },
    createNote: async (p: string, t: string) => {
      if (files.has(p)) throw new Error(`exists: ${p}`);
      files.set(p, t);
    },
  };
  useVaultStore.setState({ source, index: null } as never);
  Promise.all([
    import("@/components/workspace/vault-panel"),
    import("@/components/workspace/topic-menu"),
    import("@/components/workspace/paper-highlights-dialog"),
  ]).then(([{ VaultPanel }, { NewNoteDialog }, { PaperHighlightsDialog }]) =>
    root.render(
      <ThemeProvider
        attribute="class"
        themes={THEME_IDS}
        forcedTheme={params.get("theme") ?? undefined}
      >
        <ThemeBridge />
        <div className="flex h-full" style={chrome}>
          <div style={{ width: 420 }} className="flex h-full flex-col">
            <VaultPanel onClose={() => {}} />
          </div>
        </div>
        <NewNoteDialog />
        <PaperHighlightsDialog />
        <Toaster />
      </ThemeProvider>,
    ),
  );
}

if (scenario === "zotero-sync") {
  // Settings → Zotero sync, with Zotero's tags answered here.
  const tags = [
    { tag: "obsidian", meta: { type: 0, numItems: 40 } },
    { tag: "idea", meta: { type: 0, numItems: 6 } },
    { tag: "topic: Renewable energy", meta: { type: 0, numItems: 12 } },
    {
      tag: "idea: Remote work raises productivity",
      meta: { type: 0, numItems: 3 },
    },
    { tag: "survey data", meta: { type: 0, numItems: 8 } },
    { tag: "Economics", meta: { type: 1, numItems: 90 } },
  ];
  const tagged = [
    {
      key: "AAAA0001",
      version: 5,
      data: { tags: [{ tag: "obsidian" }, { tag: "read" }] },
    },
    { key: "AAAA0002", version: 6, data: { tags: [{ tag: "obsidian" }] } },
  ];
  const posted: unknown[] = [];
  (window as any).zoteroPosted = posted;
  window.fetch = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ successful: {}, failed: {} }), {
        status: 200,
      });
    }
    if (u.includes("/tags"))
      return new Response(JSON.stringify(tags), { status: 200 });
    if (u.includes("tag=obsidian"))
      return new Response(
        u.includes("format=keys")
          ? "AAAA0001\nAAAA0002\n"
          : JSON.stringify(tagged),
        { status: 200, headers: { "Total-Results": "2" } },
      );
    return new Response("[]", { status: 200 });
  }) as typeof fetch;
  useZoteroStore.setState({ apiKey: "k", userID: "1" } as never);
  const files = new Map<string, string>();
  const source = {
    kind: "local",
    label: "Vault",
    load: async () => ({
      notes: [],
      attachments: new Map(),
      versions: new Map(),
      templates: [],
      newNoteFolder: null,
    }),
    readAttachment: async () => new Uint8Array(),
    readNote: async (p: string) => {
      if (!files.has(p)) throw new Error("missing");
      return { text: files.get(p) ?? "", version: null };
    },
    writeNote: async (p: string, t: string) => {
      files.set(p, t);
      return null;
    },
    createNote: async (p: string, t: string) => {
      files.set(p, t);
    },
  };
  useVaultStore.setState({
    source,
    index: buildVaultIndex([]),
  } as never);
  import("@/components/settings/zotero-sync-settings").then(
    ({ ZoteroSyncSettings }) =>
      root.render(
        <ThemeProvider attribute="class" themes={THEME_IDS}>
          <ThemeBridge />
          <div
            style={{ ...chrome, width: 720 }}
            className="h-full overflow-y-auto"
          >
            <ZoteroSyncSettings />
          </div>
        </ThemeProvider>,
      ),
  );
}

if (scenario === "join") {
  import("@/components/collab/join-dialog").then(({ JoinDialog }) =>
    root.render(
      <ThemeProvider
        attribute="class"
        themes={THEME_IDS}
        forcedTheme={params.get("theme") ?? undefined}
      >
        <ThemeBridge />
        <div className="h-full bg-background" />
        <JoinDialog open onOpenChange={() => {}} />
      </ThemeProvider>,
    ),
  );
}

if (scenario === "composer") {
  // The chat's message box at a given width, on Claude with its limits.
  const width = Number(params.get("width") ?? 600);
  const now = Date.now();
  useClaudeSetupStore.setState({ status: "ready" } as never);
  useAiUsage.setState({
    claudeLimits: {
      fiveHour: { utilization: 0.34, resetsAt: now + 130 * 60e3 },
      sevenDay: { utilization: 0.81, resetsAt: now + 3 * 864e5 },
      status: "allowed",
      limitedUntil: null,
      limitType: "five_hour",
      observedAt: now,
    },
  });
  root.render(
    <ThemeProvider attribute="class" themes={THEME_IDS}>
      <div data-testid="composer" style={{ width, padding: 8 }}>
        <ChatComposer isOpen />
      </div>
    </ThemeProvider>,
  );
}

if (scenario === "chat") {
  // A chat with a long reply to the last message, to scroll through.
  Promise.all([
    import("@/stores/claude-chat-store"),
    import("@/components/claude-chat/chat-messages"),
  ]).then(([{ useClaudeChatStore }, { ChatMessages }]) => {
    const user = (text: string) => ({
      type: "user",
      message: { role: "user", content: [{ type: "text", text }] },
    });
    const reply = (text: string) => ({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
    const long = Array.from(
      { length: 40 },
      (_, i) => `Paragraph ${i + 1} of the answer, long enough to scroll.`,
    ).join("\n\n");
    useClaudeChatStore.setState({
      messages: [
        user("First question"),
        reply("A short answer."),
        user("Explain absorptive capacity in detail"),
        reply(long),
      ],
    } as never);
    root.render(
      <ThemeProvider attribute="class" themes={THEME_IDS}>
        <div
          data-testid="chat"
          style={{ position: "relative", width: 480, height: 600 }}
        >
          <ChatMessages />
        </div>
      </ThemeProvider>,
    );
  });
}

if (scenario === "chat-drawer") {
  // The whole chat under a stand-in editor: two chats, the first with a
  // long message of yours and a long reply.
  Promise.all([
    import("@/stores/claude-chat-store"),
    import("@/components/claude-chat/claude-chat-drawer"),
  ]).then(([{ useClaudeChatStore }, { ClaudeChatDrawer }]) => {
    const user = (text: string) => ({
      type: "user",
      message: { role: "user", content: [{ type: "text", text }] },
    });
    const reply = (text: string) => ({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
    const long = Array.from(
      { length: 40 },
      (_, i) => `Paragraph ${i + 1} of the answer, long enough to scroll.`,
    ).join("\n\n");
    const prompt = `[Selected text in main.tex:3-9]\n${Array.from(
      { length: 12 },
      (_, i) => `Line ${i + 1} of a long message, with pasted text in it.`,
    ).join("\n")}`;
    const chat = useClaudeChatStore.getState();
    const first = chat.activeTabId;
    chat.createTab();
    const second = useClaudeChatStore.getState().activeTabId;
    useClaudeChatStore.setState(
      (s) =>
        ({
          tabs: s.tabs.map((t) =>
            t.id === first
              ? {
                  ...t,
                  title: "Long one",
                  messages: [user(prompt), reply(long)],
                }
              : t.id === second
                ? {
                    ...t,
                    title: "Short one",
                    messages: [user("Hi"), reply("Hello")],
                  }
                : t,
          ),
          activeTabId: first,
          messages: [user(prompt), reply(long)],
        }) as never,
    );
    if (params.get("running")) {
      // Claude waiting on a long command, piped to tail.
      const ask = [
        user(prompt),
        {
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "toolu_run",
                name: "Bash",
                input: {
                  command:
                    "SAMPLE=_us20 analysis/run -u analysis/coverage_by_journal.py | tail -45",
                  description: "Coverage by journal",
                },
              },
            ],
          },
        },
      ];
      useClaudeChatStore.setState(
        (s) =>
          ({
            tabs: s.tabs.map((t) =>
              t.id === first
                ? {
                    ...t,
                    messages: ask,
                    isStreaming: true,
                    streamingStartedAt: Date.now(),
                  }
                : t,
            ),
            messages: ask,
            isStreaming: true,
            streamingStartedAt: Date.now(),
          }) as never,
      );
    }
    localStorage.setItem("latex4all-chat-open", "1");
    root.render(
      <ThemeProvider attribute="class" themes={THEME_IDS}>
        <div
          data-testid="pane"
          className="relative flex flex-col bg-background"
          style={{ width: 700, height: 800 }}
        >
          <div data-testid="code" className="min-h-0 flex-1">
            code
          </div>
          <ClaudeChatDrawer />
        </div>
      </ThemeProvider>,
    );
  });
}

if (scenario === "library") {
  // Zotero and the vault side by side, no project open; with ?vault=1, a
  // small linked vault (papers, topics, ideas) for the map.
  useDocumentStore.setState({ projectRoot: null } as never);
  // ?zotero=1: a Zotero library of one paper, whose PDF is a sample.
  if (params.get("zotero")) {
    (window as any).__zoteroPdf = "/examples/paper-ieee/main.pdf";
    useZoteroStore.setState({
      apiKey: "k",
      userID: "1",
      isAuthenticated: true,
    } as never);
    const oneZoteroPaper = () =>
      useZoteroLibrary.setState({
        mirror: {
          format: 2,
          userID: "1",
          version: 1,
          items: {},
          collections: [],
          attachments: {
            PDF00002: {
              key: "PDF00002",
              parent: "SECOND01",
              filename: "second.pdf",
              md5: null,
              downloadable: true,
            },
          },
        },
      } as never);
    (window as any).oneZoteroPaper = oneZoteroPaper;
    oneZoteroPaper();
  }
  // The reader's full screen and split view, for tests to switch.
  (window as any).readerFull = useReaderFull;
  (window as any).panels = useIPadPanels;
  if (params.get("vault")) {
    const files = new Map<string, string>();
    const papers = Array.from({ length: 14 }, (_, i) => `Paper${i + 1}`);
    papers.forEach((p, i) =>
      files.set(
        `Papers/${p}.md`,
        `---\ntitle: Paper ${i + 1}\ncitekey: ${p}\nyear: ${2000 + i}\ntags: [paper]\n---\nText.\n`,
      ),
    );
    const topics = ["Corporate Science", "Economics of Science", "Geography"];
    topics.forEach((t, i) =>
      files.set(
        `Topics/${t}.md`,
        `---\ntags: [topic]\n---\n${papers
          .filter((_, j) => j % 3 === i)
          .map((p) => `[[${p}]]`)
          .join(" ")} [[${topics[(i + 1) % 3]}]]\n`,
      ),
    );
    for (const idea of ["Science is getting harder", "Regional influence"]) {
      files.set(
        `Ideas/${idea}.md`,
        `---\ntags: [idea]\n---\n[[Paper1]] [[Corporate Science]]\n`,
      );
    }
    useVaultStore.setState({
      source: {
        kind: "local",
        label: "Commonplace",
        load: async () => ({
          notes: [...files].map(([p, t]) => parseNote(p, t)),
          attachments: new Map(),
          versions: new Map(),
          templates: [],
          newNoteFolder: null,
        }),
        readAttachment: async () => new Uint8Array(),
        readNote: async (p: string) => ({
          text: files.get(p) ?? "",
          version: null,
        }),
        writeNote: async (p: string, t: string) => {
          files.set(p, t);
          return null;
        },
        createNote: async () => {},
      },
      index: null,
    } as never);
  }
  root.render(
    <ThemeProvider
      attribute="class"
      themes={THEME_IDS}
      forcedTheme={params.get("theme") ?? undefined}
    >
      <ThemeBridge />
      <div className="h-full" style={chrome}>
        <LibraryView />
      </div>
    </ThemeProvider>,
  );
}

if (scenario === "bug") {
  useBugReport.getState().show();
  root.render(
    <ThemeProvider
      attribute="class"
      themes={THEME_IDS}
      forcedTheme={params.get("theme") ?? undefined}
    >
      <ThemeBridge />
      <BugReportDialog />
    </ThemeProvider>,
  );
}

if (scenario === "planner") {
  // The Planner: one project with a plan on disk, and the Inbox in a vault
  // held in memory.
  const disk = new Map<string, string>([
    [
      "/papers/Paper 2/Plan.md",
      "# Paper 2\n\n## To do\n\n- [ ] Draft the discussion ⏫ 📅 2020-01-01 #writing\n    - [ ] Compare with Cohen\n- [ ] Reply to reviewers\n\n## In progress\n\n## Waiting\n\n- [ ] Comments from María\n",
    ],
  ]);
  (window as any).__disk = disk;
  const files = new Map<string, string>(
    (window as any).__seedVault
      ? Object.entries((window as any).__seedVault)
      : params.get("notes")
        ? [
            [
              "Ideas/Absorptive capacity.md",
              "---\ntype: idea\n---\n# Absorptive capacity\n",
            ],
          ]
        : [],
  );
  (window as any).vaultFiles = files;
  // ?novault=1: no vault connected, and none to find.
  if (params.get("novault")) {
    useVaultStore.setState({
      source: null,
      index: null,
      ensureVault: async () => {},
    } as never);
  } else
    useVaultStore.setState({
      source: {
        kind: "local",
        label: "Vault",
        load: async () => ({
          notes: [...files].map(([p, t]) => parseNote(p, t)),
          attachments: new Map(),
          versions: new Map(),
          templates: [],
          newNoteFolder: null,
        }),
        readAttachment: async () => new Uint8Array(),
        readNote: async (p: string) => {
          if (!files.has(p)) throw new Error("not found");
          return { text: files.get(p) ?? "", version: null };
        },
        writeNote: async (p: string, t: string) => {
          files.set(p, t);
          return null;
        },
        createNote: async (p: string, t: string) => {
          if (files.has(p)) throw new Error(`exists: ${p}`);
          files.set(p, t);
        },
      },
      index: null,
    } as never);
  useProjectStore.setState({
    lastProjectFolder: "/papers",
    recentProjects: [
      { path: "/papers/Paper 2", name: "Paper 2", lastOpened: 1 },
      { path: "/papers/Thesis", name: "Thesis", lastOpened: 2 },
      ...(params.get("types")
        ? [
            { path: "/papers/Paper 3", name: "Paper 3", lastOpened: 3 },
            { path: "/papers/Talk", name: "Conference talk", lastOpened: 4 },
            { path: "/papers/Poster", name: "Poster", lastOpened: 5 },
            { path: "/papers/Chapter", name: "Book chapter", lastOpened: 6 },
            { path: "/papers/Grant", name: "Grant", lastOpened: 7 },
            { path: "/papers/Notes", name: "Loose notes", lastOpened: 8 },
          ]
        : []),
    ],
    projectTypes: params.get("types")
      ? {
          "/papers/Paper 2": "Article",
          "/papers/Paper 3": "Article",
          "/papers/Thesis": "Thesis",
          "/papers/Talk": "Presentation",
          "/papers/Poster": "Poster",
          "/papers/Chapter": "Book chapter",
          "/papers/Grant": "Grant proposal",
        }
      : {},
  } as never);
  // A Zotero library held in memory, for adding papers from it.
  useZoteroStore.setState({ apiKey: "key", userID: "1" } as never);
  Promise.all([import("@/lib/zotero-library")]).then(([{ useZoteroLibrary }]) =>
    useZoteroLibrary.setState({
      ensure: async () => {},
      loading: false,
      mirror: {
        format: 2,
        userID: "1",
        version: 1,
        items: Object.fromEntries(
          [
            [
              "COHEN001",
              "Absorptive capacity: a new perspective on learning and innovation",
              "Cohen, Levinthal",
              "1990",
            ],
            [
              "ARORA001",
              "The decline of science in corporate R&D",
              "Arora, Belenzon, Patacconi",
              "2018",
            ],
            [
              "NELSON01",
              "The simple economics of basic scientific research",
              "Nelson",
              "1959",
            ],
          ].map(([key, title, creators, year]) => [
            key,
            { key, title, creators, year, date: year, collections: [] },
          ]),
        ),
        attachments: {},
        collections: [],
      },
    } as never),
  );
  Promise.all([
    import("@/components/planner/planner-view"),
    import("@/components/planner/quick-task"),
  ]).then(([{ PlannerView }, { QuickTask }]) =>
    root.render(
      <ThemeProvider
        attribute="class"
        themes={THEME_IDS}
        forcedTheme={params.get("theme") ?? undefined}
      >
        <ThemeBridge />
        <div className="h-full" style={chrome}>
          <PlannerView />
          <QuickTask />
          <Toaster />
        </div>
      </ThemeProvider>,
    ),
  );
}

if (scenario === "settings") {
  // Settings, at the section asked for.
  import("@/components/settings/settings-view").then(({ SettingsView }) => {
    const Settings = () => {
      const [section, setSection] = React.useState(
        (params.get("section") ?? "appearance") as never,
      );
      return <SettingsView section={section} onSectionChange={setSection} />;
    };
    root.render(
      <ThemeProvider
        attribute="class"
        themes={THEME_IDS}
        forcedTheme={params.get("theme") ?? undefined}
      >
        <ThemeBridge />
        <div className="h-full bg-background text-foreground">
          <Settings />
        </div>
      </ThemeProvider>,
    );
  });
}

if (scenario === "appearance") {
  // Settings → Appearance: the themes and how glassy menus are.
  import("@/components/theme-picker").then(({ ThemeGrid }) =>
    root.render(
      <ThemeProvider
        attribute="class"
        themes={THEME_IDS}
        forcedTheme={params.get("theme") ?? undefined}
      >
        <ThemeBridge />
        <div className="h-full w-[720px] overflow-auto bg-background text-foreground">
          <ThemeGrid />
        </div>
      </ThemeProvider>,
    ),
  );
}

if (scenario === "help") {
  useHelp.getState().show();
  root.render(
    <ThemeProvider
      attribute="class"
      themes={THEME_IDS}
      forcedTheme={params.get("theme") ?? undefined}
    >
      <ThemeBridge />
      <HelpDialog />
    </ThemeProvider>,
  );
}

if (scenario === "notebook") {
  // A notebook as the iPad's pane shows it beside a paper (?paper=grid…).
  Promise.all([
    import("@/components/notebook/notebook-view"),
    import("@/lib/notebook/store"),
  ]).then(([{ NotebookView }, { useNotebooks }]) => {
    const now = Date.now();
    useNotebooks.setState({
      ready: true,
      metas: {
        "nb-e2e": {
          id: "nb-e2e",
          title: "Reading notes",
          paper: (params.get("paper") as "lined") ?? "lined",
          tone: (params.get("tone") as "white") ?? "white",
          pages: ["p1", "p2"],
          created: now,
          updated: now,
        },
      },
      pages: {
        "nb-e2e.p1": { strokes: [], texts: [] },
        "nb-e2e.p2": { strokes: [], texts: [] },
      },
    });
    (window as unknown as { notebooks: unknown }).notebooks = useNotebooks;
    root.render(
      <ThemeProvider
        attribute="class"
        defaultTheme={params.get("theme") ?? "light"}
      >
        <div className="flex h-screen justify-end bg-neutral-300">
          <div id="nb-pane" className="h-full w-[520px] border-l bg-background">
            <NotebookView id="nb-e2e" />
          </div>
        </div>
      </ThemeProvider>,
    );
  });
}

if (scenario === "notebooks") {
  // The iPad's Notebooks page: a notebook of one's own, a paper's.
  Promise.all([
    import("@/components/notebook/notebooks-view"),
    import("@/lib/notebook/store"),
  ]).then(([{ default: NotebooksView }, { useNotebooks }]) => {
    const now = Date.now();
    const stroke = {
      id: "s1",
      tool: "pen" as const,
      color: "#000000",
      width: 1.4,
      path: [100, 150, 200, 170, 300, 150, 400, 180],
      pressure: [0.5, 0.6, 0.6, 0.5],
    };
    useNotebooks.setState({
      ready: true,
      metas: {
        "nb-thesis": {
          id: "nb-thesis",
          title: "Thesis ideas",
          paper: "grid",
          tone: "cream",
          pages: ["a"],
          created: now,
          updated: now,
        },
        "paper-abc": {
          id: "paper-abc",
          title: "Attention is all you need",
          itemKey: "ABC",
          paper: "lined",
          tone: "white",
          pages: ["b", "c"],
          created: now - 1000,
          updated: now - 1000,
        },
      },
      pages: {
        "nb-thesis.a": { strokes: [stroke], texts: [] },
        "paper-abc.b": { strokes: [], texts: [] },
        "paper-abc.c": { strokes: [], texts: [] },
      },
    });
    localStorage.removeItem("notebooks-open");
    root.render(
      <ThemeProvider attribute="class" defaultTheme="light">
        <div className="h-screen bg-background">
          <NotebooksView />
        </div>
      </ThemeProvider>,
    );
  });
}
