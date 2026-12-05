# disact

Discord のメッセージコンポーネント（Components V2）を、React 風の JSX と hooks で宣言的に書くためのライブラリです。

- 主なターゲットは Cloudflare Workers / Durable Objects（HTTP Interactions）です。Node.js でも動作します
- interaction ごとに state からツリーを再描画し、handler を特定する方式なので、常駐プロセスは不要です

> 現在、ゼロから作り直している途中です。

## 開発

```bash
pnpm install
pnpm run check
pnpm run test
pnpm run build
```

コミット時に、ステージしたファイルに `vp check --fix` を実行する git hook を使います。clone した後に一度だけ有効にしてください。

```bash
vp hooks enable
```

worktree では `vp hooks` が使えないため、worktree ごとに次のように設定します。

```bash
git config extensions.worktreeConfig true
git config --worktree core.hooksPath .vite-hooks
```
