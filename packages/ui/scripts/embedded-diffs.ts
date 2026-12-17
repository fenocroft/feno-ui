import type { Plugin } from "vite";

// The embedded app uses Pierre's default Shiki JS renderer with two themes.
// Keep parser and diff rendering intact while excluding the unused engine and
// full grammar/theme registries from the daemon's embedded payload.
export function embeddedDiffs(): Plugin {
  const prefix = "\0feno-embedded-diffs:";
  const modules: Record<string, string> = {
    "shiki": `
      export {
        codeToHtml, createCssVariablesTheme, createHighlighterCore as createHighlighter,
        getTokenStyleObject, stringifyTokenStyle,
      } from "shiki/core";
      export { createJavaScriptRegexEngine } from "shiki/engine/javascript";
      export function createOnigurumaEngine() {
        throw new Error("The embedded diff renderer uses Shiki JS.");
      }
      async function ecmascript() {
        const { default: grammars } = await import("@shikijs/langs/typescript");
        return { default: grammars.map((grammar) => grammar.name === "typescript"
          ? { ...grammar, aliases: [...new Set([
              ...(grammar.aliases ?? []), "javascript", "js", "jsx", "tsx",
            ])] }
          : grammar) };
      }
      const catalog = Object.assign(Object.create(null), {
        javascript: ecmascript,
        js: ecmascript,
        jsx: ecmascript,
        typescript: ecmascript,
        ts: ecmascript,
        tsx: ecmascript,
        json: () => import("@shikijs/langs/json"),
        rust: () => import("@shikijs/langs/rust"),
        shellscript: () => import("@shikijs/langs/shellscript"),
        toml: () => import("@shikijs/langs/toml"),
      });
      // Languages outside the embedded catalog still render all diff hunks.
      export const bundledLanguages = new Proxy(catalog, {
        getOwnPropertyDescriptor(target, name) {
          if (typeof name === "string" && !Object.hasOwn(target, name)) {
            target[name] = async () => ({
              default: [{ name, scopeName: "text.feno." + name, patterns: [], repository: {} }],
            });
          }
          return Object.getOwnPropertyDescriptor(target, name);
        },
      });
    `,
    "@pierre/theming/themes": `
      function palette(name, type) {
        const scopes = ["comment", "keyword, storage", "string", "constant.numeric", "entity.name", "variable"];
        const vars = [
          "var(--syntax-comment)",
          "var(--syntax-keyword)",
          "var(--syntax-string)",
          "var(--syntax-number)",
          "var(--syntax-entity)",
          "var(--syntax-variable)",
        ];
        return {
          name, type,
          colors: {
            "editor.foreground": "var(--text)",
            "editor.background": "var(--surface)",
            "gitDecoration.addedResourceForeground": "var(--diff-add)",
            "gitDecoration.deletedResourceForeground": "var(--diff-del)",
            "gitDecoration.modifiedResourceForeground": "var(--diff-mod)",
          },
          tokenColors: scopes.map((scope, index) => ({ scope, settings: { foreground: vars[index] } })),
        };
      }
      const catalog = {
        "pierre-light": async () => palette("pierre-light", "light"),
        "pierre-dark": async () => palette("pierre-dark", "dark"),
      };
      export const createTheme = (descriptor) => descriptor;
      export const pierreThemes = {
        getThemes: () => Object.entries(catalog).map(([name, load]) => ({ name, load })),
        getTheme: (name) => Object.hasOwn(catalog, name) ? { name, load: catalog[name] } : undefined,
      };
      export const shikiThemes = pierreThemes;
    `,
    "shiki/engine/oniguruma": `
      export function createOnigurumaEngine() {
        throw new Error("The embedded diff renderer uses Shiki JS.");
      }
    `,
    "shiki/wasm": "export default null;",
  };

  return {
    name: "feno-embedded-diffs",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer?.includes("/@pierre/diffs/") && Object.hasOwn(modules, source)) {
        return `${prefix}${source}`;
      }
    },
    load(id) {
      if (id.startsWith(prefix)) return modules[id.slice(prefix.length)];
    },
  };
}
