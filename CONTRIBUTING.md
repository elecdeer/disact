# disact の開発

## 準備

[Vite+](https://viteplus.dev/)（`vp`）と pnpm を使います。

```bash
pnpm install
```

## コマンド

```bash
vp run check
vp run test
vp run build
```

- `check` は lint（型チェックを含む）とフォーマットを確かめます
- `test` は、ライブラリ本体（Node.js と Workers のランタイム）、サンプル Bot、ガイドのコード例、シミュレータのテストを実行します
- `examples/` と `simulator/` は workspace の disact を `dist` 経由で参照するので、`check` と `test` は先に `build` を実行します

## git hook

コミットするときに、ステージしたファイルに `vp check --fix` を実行する git hook を使います。clone した後に一度だけ、次のコマンドで有効にします。

```bash
vp hooks enable
```

worktree では `vp hooks` が使えないため、worktree ごとに次のように設定します。

```bash
git config extensions.worktreeConfig true
```

```bash
git config --worktree core.hooksPath .vite-hooks
```

## ドキュメント

- 利用者向けのガイドは [docs/guide](docs/guide/README.md) にあります。ガイドと README の TypeScript のコードブロックは、[docs/guide/examples](docs/guide/examples) か [examples/bot/src](examples/bot/src) のファイルからの抜粋にします。API を変えたときにガイドだけが古いまま残らないよう、抜粋になっているかを `docs/guide/examples/snippets.test.ts` で確かめています（書き方はそのファイルの先頭のコメントにあります）
- 設計の判断は [docs/design.md](docs/design.md) に記録します。実装で方針を変えたら、このファイルも更新します

## 動作の確認

- [サンプル Bot](examples/bot/README.md) を本物の Discord につないで確かめられます
- Discord につながずにブラウザで操作するときは[シミュレータ](simulator/README.md)を使います
