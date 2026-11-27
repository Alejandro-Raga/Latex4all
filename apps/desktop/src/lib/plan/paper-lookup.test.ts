import { afterEach, describe, expect, it, vi } from "vitest";
import {
  foundByline,
  identify,
  openCopies,
  searchCrossref,
  titleMatches,
} from "./paper-lookup";

const REFERENCE =
  "Rossman, G. (1998). Hollywood and the bias of the market. American Journal of Sociology, 104(2), 455–480.";

function answer(byUrl: (url: string) => unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = byUrl(String(url));
      return body === undefined
        ? new Response("", { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("titleMatches", () => {
  it("takes a title whose words are in the reference", () => {
    expect(
      titleMatches("Hollywood and the Bias of the Market", REFERENCE),
    ).toBe(true);
  });
  it("refuses a near miss", () => {
    expect(
      titleMatches("Market bias in Bollywood film production", REFERENCE),
    ).toBe(false);
  });
});

describe("searchCrossref", () => {
  it("takes the result that is the reference, not the first one", async () => {
    answer(() => ({
      message: {
        items: [
          { title: ["Something unrelated about film"], DOI: "10.1/x" },
          {
            title: ["Hollywood and the Bias of the Market"],
            DOI: "10.1086/210043",
            author: [{ given: "Gabriel", family: "Rossman" }],
            "container-title": ["American Journal of Sociology"],
            issued: { "date-parts": [[1998]] },
            type: "journal-article",
          },
        ],
      },
    }));
    const found = await searchCrossref(REFERENCE, "1998");
    expect(found).toMatchObject({
      title: "Hollywood and the Bias of the Market",
      doi: "10.1086/210043",
      year: "1998",
      kind: "journalArticle",
    });
    expect(found && foundByline(found)).toBe("Rossman, 1998");
  });

  it("refuses a match from another year", async () => {
    answer(() => ({
      message: {
        items: [
          {
            title: ["Hollywood and the Bias of the Market"],
            issued: { "date-parts": [[2015]] },
          },
        ],
      },
    }));
    expect(await searchCrossref(REFERENCE, "1998")).toBeNull();
  });
});

describe("identify", () => {
  it("falls back on OpenAlex when Crossref has nothing", async () => {
    answer((url) =>
      url.includes("crossref")
        ? { message: { items: [] } }
        : {
            results: [
              {
                display_name: "Hollywood and the bias of the market",
                doi: "https://doi.org/10.1086/210043",
                publication_year: 1998,
                authorships: [{ author: { display_name: "Gabriel Rossman" } }],
                type: "article",
              },
            ],
          },
    );
    const found = await identify({
      text: REFERENCE,
      title: "Hollywood and the bias of the market",
      year: "1998",
    });
    expect(found).toMatchObject({
      doi: "10.1086/210043",
      authors: [{ firstName: "Gabriel", lastName: "Rossman" }],
    });
  });
});

describe("openCopies", () => {
  it("lists the free PDFs, best first, once each", async () => {
    answer((url) =>
      url.includes("/works/doi:")
        ? {
            best_oa_location: { pdf_url: "https://arxiv.org/pdf/1.pdf" },
            locations: [
              { pdf_url: "https://arxiv.org/pdf/1.pdf" },
              { pdf_url: null },
              { pdf_url: "https://repo.edu/2.pdf" },
            ],
            open_access: { oa_url: "https://repo.edu/landing" },
          }
        : undefined,
    );
    expect(await openCopies({ doi: "10.1/x", title: "T" })).toEqual([
      "https://arxiv.org/pdf/1.pdf",
      "https://repo.edu/2.pdf",
      "https://repo.edu/landing",
    ]);
  });

  it("is empty when the paper isn't known", async () => {
    answer(() => undefined);
    expect(await openCopies({ title: "Unknown" })).toEqual([]);
  });
});
