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
