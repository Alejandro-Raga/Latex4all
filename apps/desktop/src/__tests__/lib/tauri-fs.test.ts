import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { fakeScan } from "../mocks/tauri";
import {
  getProjectFileType,
  scanProjectFolder,
  shouldSkipProjectDirectory,
} from "@/lib/tauri/fs";

describe("tauri fs helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getProjectFileType", () => {
    it("classifies editable project files", () => {
      expect(getProjectFileType("main.tex")).toBe("tex");
      expect(getProjectFileType("chapter.TEX")).toBe("tex");
      expect(getProjectFileType("refs.bib")).toBe("bib");
      expect(getProjectFileType("output.pdf")).toBe("pdf");
      expect(getProjectFileType("figure.png")).toBe("image");
      expect(getProjectFileType("custom.sty")).toBe("style");
      expect(getProjectFileType("notes.md")).toBe("other");
      expect(getProjectFileType("script.py")).toBe("other");
    });

    it("ignores LaTeX and compiled build artifacts", () => {
      expect(getProjectFileType("main.aux")).toBeNull();
      expect(getProjectFileType("main.synctex.gz")).toBeNull();
      expect(getProjectFileType("module.pyc")).toBeNull();
      expect(getProjectFileType("native.pyd")).toBeNull();
      expect(getProjectFileType("libnative.so")).toBeNull();
    });

    it("keeps imported files with arbitrary extensions visible", () => {
      expect(getProjectFileType("archive.zip")).toBe("other");
      expect(getProjectFileType("paper.docx")).toBe("other");
      expect(getProjectFileType("data.xlsx")).toBe("other");
      expect(getProjectFileType("movie.mp4")).toBe("other");
    });
  });

  describe("shouldSkipProjectDirectory", () => {
    it("skips hidden and generated dependency directories", () => {
      expect(shouldSkipProjectDirectory(".git")).toBe(true);
      expect(shouldSkipProjectDirectory(".venv")).toBe(true);
      expect(shouldSkipProjectDirectory("node_modules")).toBe(true);
      expect(shouldSkipProjectDirectory("__pycache__")).toBe(true);
      expect(shouldSkipProjectDirectory("venv")).toBe(true);
      expect(shouldSkipProjectDirectory("ENV")).toBe(true);
    });

    it("keeps normal project folders visible", () => {
      expect(shouldSkipProjectDirectory("chapters")).toBe(false);
      expect(shouldSkipProjectDirectory("figures")).toBe(false);
      expect(shouldSkipProjectDirectory("attachments")).toBe(false);
    });
  });

  describe("scanProjectFolder", () => {
    it("lists the folder in one call, deciding here which files count", async () => {
      await fakeScan([
        "main.tex",
        "chapters/intro.tex",
        "main.aux",
        "main.tex.ab12cd.saving",
      ]);

      const result = await scanProjectFolder("/project");

      expect(
        vi
          .mocked(invoke)
          .mock.calls.filter(([cmd]) => cmd === "scan_project_folder"),
      ).toHaveLength(1);
      expect(result.folders).toEqual(["chapters"]);
      expect(result.files.map((file) => file.relativePath)).toEqual([
        "main.tex",
        "chapters/intro.tex",
      ]);
    });

    it("keeps arbitrary file formats visible as other files", async () => {
      await fakeScan([
        { path: "worker.py", size: 128 },
        { path: "notes.txt", size: 128 },
      ]);

      const result = await scanProjectFolder("/project");

      expect(result.files.map((file) => file.relativePath)).toEqual([
        "worker.py",
        "notes.txt",
      ]);
      expect(result.files.every((file) => file.type === "other")).toBe(true);
      expect(result.files.every((file) => file.fileSize === 128)).toBe(true);
    });

    it("knows a PDF's size, so a shared one isn't taken as changed", async () => {
      await fakeScan([{ path: "paper.pdf", size: 1935820 }]);

      const result = await scanProjectFolder("/project");

      expect(result.files[0]).toMatchObject({
        relativePath: "paper.pdf",
        type: "pdf",
        fileSize: 1935820,
      });
    });
  });
});
