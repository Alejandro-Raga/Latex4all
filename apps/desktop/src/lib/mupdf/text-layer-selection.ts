/**
 * Text selection over the PDF text layer (an SVG of transparent <text> lines,
 * one per line of the page), done by hand.
 *
 * WebKit anchors a selection at the start of the whole SVG when a drag
 * begins anywhere but exactly on a glyph (in the margin, between lines,
 * between words), so a drag that starts just left of a paragraph selects
 * from the top of the page. Here the nearest letter to the pointer is found
 * instead, as a PDF reader does.
 */

import { mergeLineRects, type PdfRect } from "@/lib/pdf-line-rects";

export interface TextPoint {
  node: Text;
  offset: number;
}

const LINES = ".mupdf-text-layer text";

function lineText(el: SVGTextElement): Text | null {
  const node = el.firstChild;
  return node && node.nodeType === Node.TEXT_NODE ? (node as Text) : null;
}

/**
 * Where character `i` of a line is drawn, in the layer's own units.
 *
 * Each line is squeezed or stretched to the printed line's width with
 * textLength, but WebKit reports letters where they'd be unstretched, so
 * that is applied here. Down the page, the line's box from the PDF is used:
 * the stand-in font's own height sits a little off the printed line.
 */
/** A line's printed character edges (data-chars), parsed once. */
const edgesCache = new WeakMap<SVGTextElement, [number, number][] | null>();
function printedEdges(el: SVGTextElement): [number, number][] | null {
  if (edgesCache.has(el)) return edgesCache.get(el) ?? null;
  const raw = el.dataset.chars;
  const edges = raw
    ? raw.split(",").map((pair) => {
        const [a, b] = pair.split(" ").map(Number);
        return [a, b] as [number, number];
      })
    : null;
  edgesCache.set(el, edges);
  return edges;
}

function charExtent(el: SVGTextElement, i: number): DOMRect {
  const b = el.getExtentOfChar(i);
  // Where the page itself prints the letter, when known: exact even where
  // a scan's words are spaced unevenly.
  const printed = printedEdges(el)?.[i];
  if (printed) {
    b.x = printed[0];
    b.width = Math.max(printed[1] - printed[0], 0);
    const top = Number(el.dataset.top);
    const height = Number(el.dataset.height);
    if (Number.isFinite(top) && height > 0) {
      b.y = top;
      b.height = height;
    }
    return b;
  }
  const length = Number(el.getAttribute("textLength"));
  const natural = el.getComputedTextLength();
  if (length > 0 && natural > 0 && Math.abs(length - natural) > 0.5) {
    const x0 = Number(el.getAttribute("x")) || 0;
    const f = length / natural;
    b.x = x0 + (b.x - x0) * f;
    b.width *= f;
  }
  const top = Number(el.dataset.top);
  const height = Number(el.dataset.height);
  if (Number.isFinite(top) && height > 0) {
    b.y = top;
    b.height = height;
  }
  return b;
}

/** Client-space box of characters [from, to) of a line. */
function charsBox(
  el: SVGTextElement,
  from: number,
  to: number,
): DOMRect | null {
  const m = el.getScreenCTM();
  if (!m || to <= from) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const i of [from, to - 1]) {
    const b = charExtent(el, i);
    for (const [x, y] of [
      [b.x, b.y],
      [b.x + b.width, b.y + b.height],
    ]) {
      const p = new DOMPoint(x, y).matrixTransform(m);
      x1 = Math.min(x1, p.x);
      y1 = Math.min(y1, p.y);
      x2 = Math.max(x2, p.x);
      y2 = Math.max(y2, p.y);
    }
  }
  return new DOMRect(x1, y1, x2 - x1, y2 - y1);
}

/** The page under a point, or failing that the one nearest to it vertically. */
function pageAt(container: HTMLElement, x: number, y: number): Element | null {
  const pages = container.querySelectorAll(".mupdf-page");
  let best: Element | null = null;
  let bestDist = Infinity;
  for (const page of pages) {
    const r = page.getBoundingClientRect();
    if (y >= r.top && y <= r.bottom && x >= r.left - 200 && x <= r.right + 200)
      return page;
    const d = y < r.top ? r.top - y : y - r.bottom;
    if (d < bestDist) {
      bestDist = d;
      best = page;
    }
  }
  return best;
}

/** The text position nearest to a point, on the page under it. */
export function caretNear(
  container: HTMLElement,
  x: number,
  y: number,
): TextPoint | null {
  const page = pageAt(container, x, y);
  if (!page) return null;
  let best: SVGTextElement | null = null;
  let bestScore = Infinity;
  for (const el of page.querySelectorAll<SVGTextElement>(LINES)) {
    if (!lineText(el) || el.getNumberOfChars() === 0) continue;
    const r = el.getBoundingClientRect();
    // Lines level with the pointer win; among them, the nearest sideways.
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const score = dy * 1000 + dx;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (!best) return null;
  const node = lineText(best) as Text;
  const m = best.getScreenCTM();
  if (!m) return { node, offset: 0 };
  const local = new DOMPoint(x, y).matrixTransform(m.inverse());
  const n = best.getNumberOfChars();
  for (let i = 0; i < n; i++) {
    const b = charExtent(best, i);
    if (local.x < b.x + b.width) {
      // Left or right half of the letter: before it or after it.
      return {
        node,
        offset: Math.min(node.length, local.x < b.x + b.width / 2 ? i : i + 1),
      };
    }
  }
  return { node, offset: node.length };
}

/**
 * `caretNear` for a drag: the pages' and lines' boxes are measured once
 * (in the container's scrolled content, so a scroll meanwhile is allowed
 * for), not at every move. Measuring every line at every move made
 * dragging a selection lag on the iPad.
 */
export function caretFinder(container: HTMLElement) {
  type Line = {
    el: SVGTextElement;
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  const pages = new Map<Element, Line[]>();
  const pageBoxes = [...container.querySelectorAll(".mupdf-page")].map(
    (page) => {
      const r = page.getBoundingClientRect();
      return {
        page,
        top: r.top + container.scrollTop,
        bottom: r.bottom + container.scrollTop,
        left: r.left,
        right: r.right,
      };
    },
  );
  const linesOf = (page: Element): Line[] => {
    let lines = pages.get(page);
    if (lines) return lines;
    lines = [];
    for (const el of page.querySelectorAll<SVGTextElement>(LINES)) {
      if (!lineText(el) || el.getNumberOfChars() === 0) continue;
      const r = el.getBoundingClientRect();
      lines.push({
        el,
        top: r.top + container.scrollTop,
        bottom: r.bottom + container.scrollTop,
        left: r.left,
        right: r.right,
      });
    }
    pages.set(page, lines);
    return lines;
  };
  return (x: number, clientY: number): TextPoint | null => {
    // In content coordinates: the same however far it has scrolled since.
    const y = clientY + container.scrollTop;
    let page: Element | null = null;
    let bestDist = Infinity;
    for (const b of pageBoxes) {
      if (
        y >= b.top &&
        y <= b.bottom &&
        x >= b.left - 200 &&
        x <= b.right + 200
      ) {
        page = b.page;
        break;
      }
      const d = y < b.top ? b.top - y : y - b.bottom;
      if (d < bestDist) {
        bestDist = d;
        page = b.page;
      }
    }
    if (!page) return null;
    let best: SVGTextElement | null = null;
    let bestScore = Infinity;
    for (const l of linesOf(page)) {
      const dy = y < l.top ? l.top - y : y > l.bottom ? y - l.bottom : 0;
      const dx = x < l.left ? l.left - x : x > l.right ? x - l.right : 0;
      const score = dy * 1000 + dx;
      if (score < bestScore) {
        bestScore = score;
        best = l.el;
      }
    }
    if (!best) return null;
    const node = lineText(best) as Text;
    const m = best.getScreenCTM();
    if (!m) return { node, offset: 0 };
    const local = new DOMPoint(x, clientY).matrixTransform(m.inverse());
    const n = best.getNumberOfChars();
    for (let i = 0; i < n; i++) {
      const b = charExtent(best, i);
      if (local.x < b.x + b.width) {
        return {
          node,
          offset: Math.min(
            node.length,
            local.x < b.x + b.width / 2 ? i : i + 1,
          ),
        };
      }
    }
    return { node, offset: node.length };
  };
}

/**
 * One client-space rectangle per selected line, covering just the selected
 * letters (not the whole line, as the browser reports for SVG text).
 */
export function selectionLineRects(range: Range): DOMRect[] {
  const root =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const scope =
    root?.closest(".mupdf-text-layer") ??
    root?.closest("[data-local-zoom-shortcuts]") ??
    root;
  if (!scope) return [];
  const rects: DOMRect[] = [];
  const lines = scope.matches?.("text")
    ? [scope as SVGTextElement]
    : [...scope.querySelectorAll<SVGTextElement>(LINES)];
  for (const el of lines) {
    const node = lineText(el);
    if (!node || !range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    // Blank stretches (empty lines in the layer) aren't drawn as slivers.
    if (!node.data.slice(from, to).trim()) continue;
    const n = Math.min(to, el.getNumberOfChars());
    const box = charsBox(el, Math.min(from, n), n);
    if (box && box.width > 0.5) rects.push(box);
  }
  // One band per line, as highlights are drawn: a scanned page's text comes
  // a word at a time, and its gaps would show.
  return mergeLineRects(
    rects.map((r) => [r.left, r.top, r.right, r.bottom] as PdfRect),
  )
    .map(([x1, y1, x2, y2]) => new DOMRect(x1, y1, x2 - x1, y2 - y1))
    .sort((a, b) => a.top - b.top || a.left - b.left);
}

/** A place in the text, as the touch selection works with it. */
export interface TextPos {
  node: Text;
  offset: number;
  /** Which page (in document order) and which line on it. */
  page: number;
  line: number;
}

interface LineGeo {
  node: Text;
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Each letter's left and right edge, in page points. */
  edges: [number, number][];
}

interface PageGeo {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Screen pixels a page point. */
  scale: number;
  el: Element;
  lines: LineGeo[] | null;
}

/** A line's letters' edges from its own attributes: no layout asked for. */
function lineGeo(el: SVGTextElement): LineGeo | null {
  const node = lineText(el);
  if (!node || !node.length) return null;
  const top = Number(el.dataset.top);
  const height = Number(el.dataset.height);
  if (!Number.isFinite(top) || !Number.isFinite(height)) return null;
  let edges: [number, number][] = [];
  const printed = el.dataset.chars;
  if (printed) {
    edges = printed.split(",").map((pair) => {
      const [a, b] = pair.split(" ").map(Number);
      return [a, b] as [number, number];
    });
  } else {
    const left = Number(el.getAttribute("x"));
    const width = Number(el.getAttribute("textLength"));
    if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0)
      return null;
    const step = width / node.length;
    edges = Array.from(
      { length: node.length },
      (_, i) => [left + i * step, left + (i + 1) * step] as [number, number],
    );
  }
  if (!edges.length) return null;
  return {
    node,
    top,
    bottom: top + height,
    left: edges[0][0],
    right: edges[edges.length - 1][1],
    edges,
  };
}

/**
 * Selecting by touch, fast: every page's box is measured once and each
 * line's letters are read from the numbers the text layer keeps (where
 * mupdf says each letter is printed), so finding the letter under a finger
 * and drawing the selection are arithmetic, not layout. The page's own
 * selection is set once, at the end.
 */
export function textSelector(container: HTMLElement) {
  const pages: PageGeo[] = [
    ...container.querySelectorAll(".mupdf-page"),
  ].flatMap((el) => {
    const svg = el.querySelector<SVGSVGElement>(".mupdf-text-layer");
    const r = el.getBoundingClientRect();
    const width = svg?.viewBox.baseVal.width || 0;
    if (!svg || !width) return [];
    return [
      {
        el,
        top: r.top + container.scrollTop,
        bottom: r.bottom + container.scrollTop,
        left: r.left,
        right: r.right,
        scale: svg.getBoundingClientRect().width / width,
        lines: null,
      },
    ];
  });
  const linesOf = (p: PageGeo) => {
    p.lines ??= [...p.el.querySelectorAll<SVGTextElement>(LINES)].flatMap(
      (el) => {
        const g = lineGeo(el);
        return g ? [g] : [];
      },
    );
    return p.lines;
  };

  /** The place nearest a point on screen. */
  const at = (x: number, clientY: number): TextPos | null => {
    const y = clientY + container.scrollTop;
    let page = -1;
    let bestDist = Infinity;
    pages.forEach((p, i) => {
      if (bestDist === 0) return;
      const d = y < p.top ? p.top - y : y > p.bottom ? y - p.bottom : 0;
      if (d < bestDist) {
        bestDist = d;
        page = i;
      }
    });
    if (page < 0) return null;
    const p = pages[page];
    const px = (x - p.left) / p.scale;
    const py = (y - p.top) / p.scale;
    const lines = linesOf(p);
    let line = -1;
    let bestScore = Infinity;
    lines.forEach((l, i) => {
      const dy = py < l.top ? l.top - py : py > l.bottom ? py - l.bottom : 0;
      const dx = px < l.left ? l.left - px : px > l.right ? px - l.right : 0;
      const score = dy * 1000 + dx;
      if (score < bestScore) {
        bestScore = score;
        line = i;
      }
    });
    if (line < 0) return null;
    const l = lines[line];
    let offset = l.edges.length;
    for (let i = 0; i < l.edges.length; i++) {
      const [a, b] = l.edges[i];
      if (px < b) {
        offset = px < (a + b) / 2 ? i : i + 1;
        break;
      }
    }
    return {
      node: l.node,
      offset: Math.min(offset, l.node.length),
      page,
      line,
    };
  };

  /** The place of a text node and offset (the page's selection's ends). */
  const locate = (node: Node, offset: number): TextPos | null => {
    for (let page = 0; page < pages.length; page++) {
      if (!pages[page].el.contains(node)) continue;
      const line = linesOf(pages[page]).findIndex((l) => l.node === node);
      if (line >= 0) return { node: node as Text, offset, page, line };
    }
    return null;
  };

  const before = (a: TextPos, b: TextPos) =>
    a.page !== b.page
      ? a.page < b.page
      : a.line !== b.line
        ? a.line < b.line
        : a.offset <= b.offset;

  /** The selection between two places, one box a line, on screen. */
  const boxes = (a: TextPos, b: TextPos): DOMRect[] => {
    const [from, to] = before(a, b) ? [a, b] : [b, a];
    const out: DOMRect[] = [];
    for (let page = from.page; page <= to.page; page++) {
      const p = pages[page];
      const lines = linesOf(p);
      const first = page === from.page ? from.line : 0;
      const last = page === to.page ? to.line : lines.length - 1;
      for (let i = first; i <= last; i++) {
        const l = lines[i];
        const start = page === from.page && i === from.line ? from.offset : 0;
        const end =
          page === to.page && i === to.line ? to.offset : l.edges.length;
        if (end <= start || !l.node.data.slice(start, end).trim()) continue;
        const x1 = l.edges[start][0];
        const x2 = l.edges[end - 1][1];
        out.push(
          new DOMRect(
            p.left + x1 * p.scale,
            p.top - container.scrollTop + l.top * p.scale,
            (x2 - x1) * p.scale,
            (l.bottom - l.top) * p.scale,
          ),
        );
      }
    }
    return out;
  };

  /** A place's whole line, on screen. */
  const lineBox = (pos: TextPos): DOMRect | null => {
    const p = pages[pos.page];
    const l = p ? linesOf(p)[pos.line] : undefined;
    if (!p || !l) return null;
    return new DOMRect(
      p.left + l.left * p.scale,
      p.top - container.scrollTop + l.top * p.scale,
      (l.right - l.left) * p.scale,
      (l.bottom - l.top) * p.scale,
    );
  };

  return { at, locate, boxes, before, lineBox };
}
