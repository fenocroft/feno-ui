import { constants } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { compression } from "vite-plugin-compression2";
import { defineConfig } from "vitest/config";
import { embeddedDiffs } from "./scripts/embedded-diffs";

export default defineConfig({
  plugins: [
    embeddedDiffs(),
    react({ babel: { plugins: ["babel-plugin-react-compiler"] } }),
    tailwindcss(),
    compression({
      threshold: 0,
      algorithms: [
        ["brotliCompress", { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }],
        ["gzip", { level: 9 }],
      ],
    }),
  ],
  server: {
    proxy: process.env.FENO_UI_DEV_ORIGIN
      ? { "/v1": { target: process.env.FENO_UI_DEV_ORIGIN } }
      : undefined,
  },
  build: {
    manifest: true,
    target: "es2022",
    reportCompressedSize: false,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    clearMocks: true,
    server: { deps: { inline: [/@pierre\/diffs/] } },
  },
});
