# interaction の処理

ボタンやセレクトメニューの操作は、部品の props に渡した handler で受け取ります。handler の中で state を変えると、disact はメッセージを描画し直し、その内容で応答します。

## handler

`Button` の `onClick` と、セレクトメニューの `onSelect` が handler です。handler に渡される `ComponentEvent` には、操作の情報が入っています。

| フィールド    | 内容                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| `user`        | 操作したユーザー                                                          |
| `member`      | サーバーでのメンバー情報（ロールなど）。DM では `undefined`               |
| `guildId`     | サーバーの ID。DM では `undefined`                                        |
| `channelId`   | チャンネルの ID                                                           |
| `locale`      | 操作したユーザーのクライアントの言語                                      |
| `interaction` | Discord から届いた interaction の JSON                                    |
| `flush`       | その時点の state で先に応答する（[応答と時間制限](04-response.md#flush)） |

次の view は、誰でも投票できるボタンです。`e.user` で投票したユーザーを区別しています。

```tsx
/** 誰でも操作できる投票 */
export const Poll = defineView(
  { name: "poll", access: "anyone" },
  (props: { question: string }) => {
    const [voters, setVoters] = useState<string[]>([]);
    return (
      <>
        <TextDisplay>
          {props.question}（{voters.length} 票）
        </TextDisplay>
        <ActionRow>
          <Button
            style="primary"
            onClick={(e) => {
              // e.user は操作したユーザー
              if (!voters.includes(e.user.id)) setVoters([...voters, e.user.id]);
            }}
          >
            投票する
          </Button>
        </ActionRow>
      </>
    );
  },
);
```

handler は async 関数にできます。handler で例外が起きると、disact は state を保存せずに、本人にだけ「処理中にエラーが発生しました。」と返し、例外を `createDisact` の `onError` に渡します。

handler は保存されません。disact は押された部品の位置を custom_id に入れておき、interaction が届いたら、保存した props と state で描画し直してその位置の handler を探します。そのため、handler の中では描画時の props・state・変数をそのまま参照できます。

## 誰が操作できるか

view の `access` で、誰がメッセージを操作できるかを決めます。

- `"invoker"`（既定）: メッセージを作ったスラッシュコマンドを実行した本人だけ。コマンドへの応答でないメッセージは誰でも操作できる
- `"anyone"`: 誰でも
- 関数: `ComponentEvent` を受け取り、`true` を返したユーザーだけ。文字列を返すと、その文字列を拒否のメッセージにする

```tsx
/** ADMIN_ROLE_ID のロールを持つメンバーだけが操作できる。文字列を返すと、それを拒否のメッセージにする */
const ADMIN_ROLE_ID = "200000000000000001";

export const AdminPanel = defineView(
  {
    name: "admin-panel",
    access: (e) => e.member?.roles.includes(ADMIN_ROLE_ID) === true || "管理者だけが操作できます。",
  },
  () => {
    const [locked, setLocked] = useState(false);
    return (
      <>
        <TextDisplay>{locked ? "🔒 ロック中" : "🔓 解除中"}</TextDisplay>
        <ActionRow>
          <Button onClick={() => setLocked(!locked)}>{locked ? "解除する" : "ロックする"}</Button>
        </ActionRow>
      </>
    );
  },
);
```

許可されていないユーザーが操作すると、handler を実行せず、本人にだけ拒否のメッセージを返します。拒否のメッセージは、`"invoker"` なら「このメッセージを操作できるのは、コマンドを実行した人だけです。」（`createDisact` の `messages.forbidden` で変えられる）、関数が `false` を返したなら「このメッセージを操作する権限がありません。」（`messages.denied`）です。関数が文字列を返したときは、その文字列を使います。`messages` では、ほかに期限切れ（`expired`）・エラー（`error`）・競合（`conflict`）の文言も変えられます。

## セレクトメニュー

セレクトメニューは、選択中の値を `value` に渡し、`onSelect` で受け取った値で state を変える、制御されたコンポーネントとして書けます。

```tsx
/** 選んだ値を state に持ち、value に渡す */
export const ColorPicker = defineView("color-picker", () => {
  const [color, setColor] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>選択中: {COLORS.find((c) => c.value === color)?.label ?? "なし"}</TextDisplay>
      <ActionRow>
        <StringSelect
          placeholder="色を選ぶ"
          value={color === null ? [] : [color]}
          onSelect={([value]) => setColor(value ?? null)}
        >
          {COLORS.map((c) => (
            <Option key={c.value} value={c.value}>
              {c.label}
            </Option>
          ))}
        </StringSelect>
      </ActionRow>
    </>
  );
});
```

`value` を省略すると、ライブラリが内部の state で直前の選択を保持し、描画し直した後も選択を表示します。選んだ値を表示や処理に使わず、選択だけを残したいときは `value` を省略できます。選んだ値で表示を変えたり、選択を外したりするときは、上の例のように state に持って `value` に渡してください。`value` を渡している間は、内部の state は使われません。

`UserSelect`・`RoleSelect`・`MentionableSelect`・`ChannelSelect` の `onSelect` には、ID ではなく解決済みの情報が渡されます。`UserSelect` なら `{ user, member }` の配列です。`value` には ID を渡します（`MentionableSelect` は `{ id, type }`）。

```tsx
/** UserSelect の onSelect には、解決済みのユーザーの情報が渡される */
export const Assignee = defineView("assignee", () => {
  const [assignee, setAssignee] = useState<{ id: string; name: string } | null>(null);
  const { locale } = useInteraction();
  return (
    <>
      <TextDisplay>
        担当: {assignee?.name ?? "未定"}（言語: {locale ?? "不明"}）
      </TextDisplay>
      <ActionRow>
        <UserSelect
          placeholder="担当者を選ぶ"
          value={assignee === null ? [] : [assignee.id]}
          onSelect={([selected]) =>
            setAssignee(
              selected === undefined
                ? null
                : {
                    id: selected.user.id,
                    name: selected.user.global_name ?? selected.user.username,
                  },
            )
          }
        />
      </ActionRow>
    </>
  );
});
```

選択肢が 25 件を超える場合は、[UI 部品](08-ui.md)の `PagedSelect` を使います。

## `useInteraction`

描画中のコンポーネントでは、`useInteraction()` で描画のきっかけになった interaction の情報（`interaction`・`user`・`guildId`・`channelId`・`locale`）を読めます。上の `Assignee` では、操作したユーザーの言語を表示しています。

最初の描画（コマンドへの返信）ではコマンドの interaction の情報、ボタンなどの操作の後の描画では、その操作の interaction の情報が入ります。同じメッセージでも、誰が操作したかによって値が変わるので、`useState` の初期値には使わないでください（[初期値の制約](02-state.md#初期値の制約)）。interaction を伴わない描画（`createDisact` の `renderMessage` を interaction なしで呼んだ場合）では、どの値も `undefined` です。

## コマンド

スラッシュコマンドは、`createInteractionHandler`（Gateway では `createGatewayHandler`）の `commands` にコマンド名ごとの handler を書きます。handler は interaction と、view で返信する `reply`・オプションを読む `options` などを受け取り、最初の応答を返します。

```ts
export const commands: InteractionHandlerOptions["commands"] = {
  // コマンドのオプション（引数）は options から型ごとの関数で読む。指定されなければ undefined
  counter: (_, { reply, options }) => reply(Counter, { initial: options.integer("initial") ?? 0 }),
  // 処理が遅れて defer したときも本人にだけ見せるよう、ephemeral を定義にも書く
  secret: {
    handle: (_, { reply }) => reply(Counter, { initial: 0 }, { ephemeral: true }),
    ephemeral: true,
  },
};
```

- `reply(view, props, { ephemeral: true })` で、返信を本人にだけ見せます
- コマンドのオプション（引数）は `options` の型ごとの関数（`string`・`integer`・`number`・`boolean`・`user`・`role`・`channel`・`mentionable`・`attachment`）で名前を指定して読みます。指定されなかったオプションは `undefined`、型が違うオプションは例外です。`user` などは、解決済みの情報（`user` なら `{ user, member }`）を返します
- サブコマンドのあるコマンドでは、`options.subcommand()`（グループは `options.subcommandGroup()`）で実行されたサブコマンドの名前を読み、その中のオプションも同じ関数で読みます
- handler は `reply` を使わずに、discord-api-types の形の応答（`APIInteractionResponse`）を返すこともできます
- コマンドへの応答で modal を開くには `defineCommand` を使います（[modal](06-modal.md#コマンドから開く)）
- handler の処理が遅い場合は自動で defer します。defer した返信を本人にだけ見せるには、`{ handle, ephemeral: true }` の形で書きます（[応答と時間制限](04-response.md#コマンドの-defer)）

ボタンやセレクトメニューのうち、disact が作ったものでない custom_id の interaction や、`commands` に無いコマンド、オートコンプリートなどは `fallback` に渡します。`fallback` が `undefined` を返すと、HTTP の handler は 400 を返し、Gateway の handler は `"unhandled"` を返します。
