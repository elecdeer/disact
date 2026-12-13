import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: [
      "src/index.ts",
      "src/jsx-runtime.ts",
      "src/jsx-dev-runtime.ts",
      "src/testing/index.ts",
      "src/node/index.ts",
      "src/cloudflare/index.ts",
    ],
    deps: {
      // tsdown <0.23 compatibility: resolve external dependency subpaths.
      // Remove to preserve subpath imports as written (the new default).
      // https://tsdown.dev/options/dependencies#deps-resolvedepsubpath
      resolveDepSubpath: true,
      // Workers のランタイムが提供するモジュールはバンドルしない
      neverBundle: [/^cloudflare:/],
    },
    dts: {
      generator: "tsgo",
    },
    exports: true,
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/cloudflare/**"],
        },
      },
      {
        extends: true,
        // Durable Object などの Cloudflare 固有の部分は、Workers のランタイムでテストする
        plugins: [
          cloudflareTest({
            main: "./src/cloudflare/test-worker.ts",
            miniflare: {
              compatibilityDate: "2026-09-01",
              durableObjects: {
                STATE: { className: "DisactStateObject", useSQLite: true },
              },
            },
          }),
        ],
        test: {
          name: "workers",
          include: ["src/cloudflare/**/*.test.ts"],
        },
      },
      {
        extends: true,
        // サンプルの Bot のテスト。renderView で view をテストする例を兼ねる
        test: {
          name: "examples",
          include: ["examples/*/src/**/*.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        // ガイドのコード例。例が実際の API で動くことと、ガイドの本文が例と食い違っていないことを確かめる
        test: {
          name: "docs",
          include: ["docs/guide/examples/**/*.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        test: {
          name: "simulator",
          include: ["simulator/{src,ui}/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      // 関数は const とアロー関数で書く
      "func-style": ["error", "expression", { overrides: { namedExports: "expression" } }],
    },
  },
  fmt: {},
  run: {
    tasks: {
      build: {
        command: "vp pack",
      },
      // examples と simulator は workspace の disact を dist 経由で参照するので、先にビルドする
      check: {
        command: "vp check",
        dependsOn: ["build"],
      },
      test: {
        command: "vp test",
        dependsOn: ["build"],
      },
    },
  },
  staged: {
    "*": "vp check --fix",
  },
});
