import { describe, expect, it } from "vitest";
import { redact } from "./redact";

describe("redact", () => {
  it("takes keys out of share links, long and short", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(
      redact(
        `join https://relay.example.org/p/${id}#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd`,
      ),
    ).toBe(`join https://relay.example.org/p/${id}#…`);
    expect(redact("latex4all://join/AbCdEf0123456789@relay.example.org")).toBe(
      "latex4all://join/…@relay.example.org",
    );
  });

  it("takes out tokens, API keys and passwords", () => {
    expect(redact("Authorization: Bearer abc.def-123")).toBe(
      "Authorization: Bearer …",
    );
    expect(redact("used sk-ant-api03-AAAAbbbbCCCCdddd1234")).toBe("used sk-…");
    expect(redact("GET /items?key=Zx9secret&limit=5")).toBe(
      "GET /items?key=…&limit=5",
    );
    expect(redact('{"apiKey":"Zx9secret"}')).toBe('{"apiKey":"…"}');
    expect(redact("https://me:hunter2@cloud.example.org/seafdav")).toBe(
      "https://…@cloud.example.org/seafdav",
    );
    expect(
      redact(
        "hub 4b0dc2a1ca86781a1e24130509c3071bbc023142e7c24f8af811cffd7d599b4b.public",
      ),
    ).toBe("hub ….public");
  });

  it("takes out email addresses and the name in home folders", () => {
    expect(redact("from someone@example.org")).toBe("from …@…");
    expect(redact("read /Users/ana/Seafile/Vault/x.md")).toBe(
      "read /Users/…/Seafile/Vault/x.md",
    );
    expect(redact("C:\\Users\\ana\\Documents\\Latex4All")).toBe(
      "C:\\Users\\…\\Documents\\Latex4All",
    );
  });

  it("leaves ordinary messages alone", () => {
    const line = "Sync: project main.tex saved (12 KB) after 340 ms; error 507";
    expect(redact(line)).toBe(line);
  });
});
