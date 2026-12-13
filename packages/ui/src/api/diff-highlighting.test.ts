import { disposeHighlighter, getSharedHighlighter } from "@pierre/diffs";
import { afterEach, expect, it } from "vitest";

afterEach(() => disposeHighlighter());

it("highlights embedded languages and renders other languages with unstyled text", async () => {
  const highlighter = await getSharedHighlighter({
    themes: ["pierre-light", "pierre-dark"],
    langs: ["javascript", "typescript", "rust", "cobol"],
  });
  for (const lang of ["javascript", "typescript", "rust"] as const) {
    const code = lang === "rust" ? "let count: usize = 42;" : "const count = 42;";
    const [line] = highlighter.codeToTokens(code, { lang, theme: "pierre-dark" }).tokens;
    expect(line?.map((token) => token.content).join("")).toBe(code);
    expect(new Set(line?.map((token) => token.color)).size).toBeGreaterThan(1);
  }
  const fallback = "IDENTIFICATION DIVISION.";
  const [line] = highlighter.codeToTokens(fallback, { lang: "cobol", theme: "pierre-light" }).tokens;
  expect(line?.map((token) => token.content).join("")).toBe(fallback);
  expect(new Set(line?.map((token) => token.color)).size).toBe(1);
});
