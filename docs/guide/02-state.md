# hooks と state

disact はコンポーネントのツリーをメモリに残しません。interaction が届くたびに、保存しておいた props と state から view を描画し直し、押された部品の handler を実行して、変わった state でもう一度描画します。そのため state は interaction をまたいで保存され、保存先の選び方と、初期値の書き方に制約があります。

## view

`defineView` で定義したものが、state を保存する単位（view）です。第 1 引数は custom_id に入れる名前（英数字・`_`・`-` の 1〜32 文字）か、オプションのオブジェクトです。

| オプション | 内容                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------ |
| `name`     | view の名前。`createDisact` に登録する view の間で重複できない                                   |
| `version`  | 描画の互換性のバージョン（既定は `"0"`）。違うバージョンで送ったメッセージの操作は期限切れになる |
| `access`   | 誰が操作できるか（[interaction の処理](03-interaction.md#誰が操作できるか)）                     |
| `storage`  | props と state の保存先（`"inline"` か `"store"`、後述）                                         |

view の props と state は、JSON として保存できる値（文字列・数値・真偽値・null・配列・オブジェクト）に限ります。関数や `Date` を渡すと型エラーになります。

ツリーの構造や state の形を変えたら `version` を上げてください。state はツリー上の位置と hook の順番で保存するので、構造が変わった後に古いメッセージを操作すると、別の state を読んでしまうおそれがあります。`version` が違うメッセージを操作すると、disact は handler を実行せず「期限切れ」を本人にだけ返します。

## `useState`

```tsx
/** state は interaction をまたいで保存される */
export const Stepper = defineView("stepper", (props: { step: number }) => {
  // 初期値は props から決まる値にする
  const [value, setValue] = useState(0);
  const label = useMemo(() => `${value} 回目`, [value]);
  return (
    <>
      <TextDisplay>{label}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setValue((v) => v + props.step)}>進む</Button>
      </ActionRow>
    </>
  );
});
```

handler の中の `setState` はまとめて適用し、handler が終わってから（async の handler なら Promise が解決してから）描画し直します。`useMemo` は計算結果を同じ描画の中で使い回すだけで、保存はしません。

hook は React と同じく、コンポーネントの中で、条件分岐やループの外で呼びます。呼び出しの順番が前回の描画と変わるとエラーになります。async コンポーネントでは、hook を最初の `await` より前に呼んでください。

## 初期値の制約

`useState` の初期値は、props だけから決まる値にしてください。時刻・乱数・`useInteraction()` の情報（操作したユーザーなど）に依存させてはいけません。

disact は custom_id に収まる量を増やすため、初期値と同じ値の state を保存しません。復元するときに保存されていない state があれば、初期値を計算し直してその値を使います。初期値が描画のたびに変わると、保存しなかった state が別の値に変わってしまいます。たとえば初期値を操作したユーザーの名前にすると、別のユーザーがボタンを押したときに、そのユーザーの名前に変わります。

interaction の情報に依存する値は、state を `null` にしておき、描画するときに補います。

```tsx
/** 操作したユーザーに依存する値は、初期値にせず描画するときに補う */
export const Greeting = defineView("greeting", () => {
  const { user } = useInteraction();
  // useState(user?.username) と書くと、別のユーザーが操作したときに初期値が変わり、保存しなかった state が変わってしまう
  const [name, setName] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>こんにちは、{name ?? user?.username ?? "名無し"} さん</TextDisplay>
      <ActionRow>
        <Button onClick={() => setName("ねこ")}>名前を「ねこ」にする</Button>
      </ActionRow>
    </>
  );
});
```

`createDisact({ dev: true })` にすると、初期化関数（`useState(() => ...)`）を 2 回呼び、結果が違えば警告します。`useInteraction()` への依存は検出できません。

## `storage: "inline"` と `"store"`

props と state の保存先は view ごとに `storage` で選びます。

- `"inline"`（既定）: custom_id に埋め込みます。外部のストレージは要りません。メッセージ自体が state を持つので、`version` を変えない限り、古いメッセージもいつまでも操作できます
- `"store"`: `createDisact` の `store` に保存し、custom_id には参照だけを入れます。state の量の制限はストアしだいです

custom_id は 100 文字までです。disact は props と state を CBOR にし、1 文字に 15 ビットを詰める形式で custom_id に入れるので、数値や短い文字列の state なら十分に収まります。収まらなければ、描画したときにエラーになります（暗黙のうちに store へ移すことはしません）。長い文字列や、増え続ける配列を state に持つ view は `"store"` にしてください。

```tsx
/** 大きな state は store に保存する */
export const Notepad = defineView({ name: "notepad", storage: "store" }, () => {
  const [lines, setLines] = useState<string[]>([]);
  return (
    <>
      <TextDisplay>{lines.length === 0 ? "（空）" : lines.join("\n")}</TextDisplay>
      <ActionRow>
        <Button onClick={() => setLines((prev) => [...prev, `${prev.length + 1} 行目のメモ`])}>
          追加
        </Button>
      </ActionRow>
    </>
  );
});
```

`"store"` の view を登録するときに `createDisact` の `store` が無ければ、`createDisact` がエラーを投げます。

同じメッセージへの操作が同時に届いた場合、`"store"` の view では、ストアの compare-and-set で片方の保存だけを成功させ、もう片方には「ほかの操作と重なったため、反映できませんでした」と返します。`"inline"` の view では操作ごとに独立して state を作るので、後から応答した方の表示が残ります。

## `StateStore`

ストアは次の 2 つのメソッドを持つオブジェクトです。

- `load(instanceId)`: 保存した state と revision を返す
- `save(instanceId, snapshot, expectedRevision)`: 保存されている revision が `expectedRevision`（未保存なら `null`）と一致するときだけ保存し、保存できたら `true` を返す

disact には 2 つのストアがあります。

- `createMemoryStateStore()`: メモリ上に保存します。Node.js の常駐サーバーやテスト向けで、プロセスが終わると消えます
- `createDurableObjectStateStore()`（`disact/cloudflare`）: メッセージごとに 1 つの Durable Object に保存します

KV やデータベースに保存したい場合は、このインターフェースを実装します。revision の比較と保存は不可分に行ってください。

## Durable Object に保存する

Cloudflare Workers では、`disact/cloudflare` の `DisactStateObject` を Worker のエントリから export し、`createDurableObjectStateStore` に binding を渡します。binding は env からしか取れないので、`createWorkerHandler` には app の代わりに env から app を作る関数を渡します。作った app は env ごとに覚えて使い回すので、リクエストごとには作り直しません。サンプル Bot の Worker では次のように書いています。

```ts
import {
  createDurableObjectStateStore,
  createWorkerHandler,
  type DisactStateObject,
} from "disact/cloudflare";
import { commands, createBotApp } from "./app.tsx";

export { DisactStateObject } from "disact/cloudflare";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
  /** シミュレータを使うときに、その Discord API の URL を設定する */
  readonly DISCORD_API_BASE_URL?: string;
  readonly STATE: DurableObjectNamespace<DisactStateObject>;
}

// store は env の binding から作るので、app を作る関数を渡す（env ごとに 1 回だけ呼ばれる）
export default createWorkerHandler<Env>(
  (env) =>
    createBotApp({
      store: createDurableObjectStateStore(env.STATE, { ttlMs: 24 * 60 * 60 * 1000 }),
      apiBaseUrl: env.DISCORD_API_BASE_URL,
    }),
  {
    publicKey: (env) => env.DISCORD_PUBLIC_KEY,
    commands,
    onError: (error) => console.error(error),
  },
) satisfies ExportedHandler<Env>;
```

`createBotApp` は、`store` を `createDisact` に渡して app を作る関数です（[サンプル Bot](../../examples/bot/src/app.tsx)）。

wrangler の設定には、binding と SQLite の migration を書きます。

```jsonc
{
  "durable_objects": {
    "bindings": [{ "name": "STATE", "class_name": "DisactStateObject" }],
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["DisactStateObject"] }],
}
```

`ttlMs` を指定すると、最後に保存してから指定した時間が経った state を alarm で削除します。削除した後にそのメッセージを操作すると「期限切れ」になります。省略すると削除しません。

## Context

`createContext` と `useContext` で、子孫のコンポーネントに値を渡せます。

```tsx
const ThemeContext = createContext<"light" | "dark">("light");

/** Context で子孫のコンポーネントに値を渡す */
const ThemeLabel = () => {
  const theme = useContext(ThemeContext);
  return <TextDisplay>テーマ: {theme}</TextDisplay>;
};

export const Themed = defineView("themed", () => (
  <ThemeContext.Provider value="dark">
    <ThemeLabel />
  </ThemeContext.Provider>
));
```

Provider の値は保存しません。描画のたびに Provider に渡した値を使います。
