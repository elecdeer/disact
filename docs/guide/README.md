# disact ガイド

disact の機能ごとの使い方です。インストールと、Cloudflare Workers・Node.js・Gateway での始め方は [README](../../README.md) にあります。

1. [コンポーネントと JSX](01-components.md): 部品の種類、書式のタグ、`mdText` とエスケープ、`key`
2. [hooks と state](02-state.md): `useState` の初期値の制約、`storage: "inline" | "store"` の選び方、`StateStore` と Durable Object
3. [interaction の処理](03-interaction.md): handler、`access`、セレクトメニュー、`useInteraction`、コマンドとオプション
4. [応答と時間制限](04-response.md): 自動の defer、`flush`
5. [Suspense と ErrorBoundary](05-suspense.md): async コンポーネント、データの取得を待たずに応答する、描画の失敗を扱う
6. [modal](06-modal.md): `defineModal` と `useModal`、コマンドから開く `defineCommand`
7. [ファイル添付](07-files.md): `<Message files>` と `attachment://`
8. [UI 部品](08-ui.md): `ConfirmButton`、`PagedSelect` など
9. [テスト](09-testing.md): `disact/testing` の `renderView`
10. [シミュレータ](10-simulator.md): ブラウザで Bot を操作する

ガイドのコード例は [examples](examples) にあり、すべて型チェックとテストを通しています。
