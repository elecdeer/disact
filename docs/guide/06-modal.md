# modal

modal（入力フォームのダイアログ）は、`defineModal` で中身を定義し、view の中で `useModal` を使って開きます（スラッシュコマンドから開くときは `defineCommand` を使います）。submit された値は `useModal` の `onSubmit` で受け取り、view の state を更新できます。

## `defineModal`

`defineModal` の型引数は、`open` に渡す props の型と、submit された値の型です。描画関数の第 2 引数 `fields` は、値の型のキーごとの入力欄の参照です。入力欄のコンポーネント（`TextInputField` など）を import し、`field` に参照を渡します。

```tsx
/** submit された値の型。省略できる入力欄は undefined を含める */
interface FeedbackValues {
  readonly rating: string;
  readonly comment: string | undefined;
  readonly anonymous: boolean;
}

/** 値の型が string | undefined の欄なら、どの modal の欄でも受け取れる */
const CommentField = ({ field }: { readonly field: FieldRef<string | undefined> }) => (
  <TextInputField field={field} label="コメント" style="paragraph" required={false} />
);
// ...
/** open に渡す props の型が第 1 型引数、submit された値の型が第 2 型引数 */
const FeedbackModal = defineModal<{ topic: string }, FeedbackValues>(
  "feedback",
  (props, fields) => (
    <Modal title={`${props.topic} の感想`}>
      <RadioGroupField field={fields.rating} label="評価">
        <Option value="good">よかった</Option>
        <Option value="bad">いまひとつ</Option>
      </RadioGroupField>
      <CommentField field={fields.comment} />
      <CheckboxField field={fields.anonymous} label="匿名で送る" />
    </Modal>
  ),
);
```

`fields` から読めるのは値の型のキーだけで、値の型に合わない入力欄に参照を渡すと型エラーになります。値の型が `undefined` を含む欄に入力欄を置くときは `required={false}` が必要で、含まない欄では `false` にできません。入力欄の置き忘れは型で検出できないので、`createDisact({ dev: true })` にすると、置いていない入力欄の値を読んだときにエラーにします。

| 入力欄                                                                               | 値の型                                       |
| ------------------------------------------------------------------------------------ | -------------------------------------------- |
| `TextInputField`                                                                     | `string`                                     |
| `RadioGroupField`                                                                    | `string`（`Option` を 2〜10 個）             |
| `CheckboxField`                                                                      | `boolean`                                    |
| `CheckboxGroupField`                                                                 | `readonly string[]`（`Option` を 1〜10 個）  |
| `StringSelectField`                                                                  | `readonly string[]`（`Option` を置く）       |
| `UserSelectField`・`RoleSelectField`・`MentionableSelectField`・`ChannelSelectField` | 解決済みのユーザー・ロール・チャンネルの配列 |
| `FileUploadField`                                                                    | `readonly APIAttachment[]`                   |
| `ColorPickerField`                                                                   | `number`（RGB の整数。`0x5865f2` など）      |

入力欄の custom_id は、参照のキー（`fields.comment` なら `"comment"`）です。メッセージの `StringSelect` などとは別のコンポーネントで、選択中の値は `value` ではなく、開いたときの初期値の `defaultValue` で指定します。`MentionableSelectField` の初期値は `{ id, type: "user" | "role" }` の配列です。

入力欄は `label` と `description` を持ち、Discord の Label で包んで出力します。`<Modal>` の子には、入力欄のほかに `TextDisplay` も置けます。

Discord の modal には、クライアントが「送信」と「キャンセル」を自動で付けます。キャンセルは Bot に通知されません。

### 入力欄を部品にする

入力欄の参照の型は `FieldRef<値の型>` です。部品は参照だけを受け取れば、値の型が合うどの modal の欄にも置けます。上の `CommentField` がその例です。`FieldRef<string>` を受け取る部品（必須の入力欄を置く部品）には、値の型が `string | undefined` の欄も渡せます。必須の入力欄が返す値は、`string | undefined` に収まるためです。逆に、`FieldRef<string | undefined>` を受け取る部品に、値の型が `string` の欄は渡せません。

複数の欄をまとめた部品は、`FieldRefs<値の型>` を受け取ります。modal の `fields` をそのまま渡せば、部品が必要とするキーと値の型が揃っているかを型で確かめます。

```tsx
/** 値の型に start と end があれば、どの modal の fields も受け取れる */
export const PeriodFields = ({
  fields,
}: {
  readonly fields: FieldRefs<{ start: string; end: string | undefined }>;
}) => (
  <>
    <TextInputField field={fields.start} label="開始日" placeholder="2026-01-01" />
    <TextInputField field={fields.end} label="終了日" required={false} />
  </>
);
// ...
/** 複数の欄をまとめた部品には、fields をそのまま渡す */
export const VacationModal = defineModal<
  Record<string, never>,
  { start: string; end: string | undefined; reason: string | undefined }
>("vacation", (_, fields) => (
  <Modal title="休暇の申請">
    <PeriodFields fields={fields} />
    <CommentField field={fields.reason} />
  </Modal>
));
```

`fields` は、読まれたキーの参照をその場で作るオブジェクトです。`Object.keys(fields)` や `{ ...fields }` では参照を列挙できないので、部品にはそのまま渡してください。

### 値を検証する

`defineModal` の第 3 引数の `schema` に、[Standard Schema](https://standardschema.dev/) に対応したスキーマ（zod・valibot など）を渡すと、submit された値を検証してから `onSubmit` に渡します。検証に失敗したら、エラーのメッセージを本人にだけ返します。値の型は、スキーマの出力の型になります。

<!-- unchecked -->

```tsx
const Rename = defineModal<{ itemId: string }, { name: string }>(
  "rename",
  (_, fields) => (
    <Modal title="名前を変更">
      <TextInputField field={fields.name} label="新しい名前" />
    </Modal>
  ),
  { schema: z.object({ name: z.string().trim().min(1, "名前を入力してください") }) },
);
```

## `useModal`

```tsx
export const Feedback = defineView("feedback-view", (props: { topic: string }) => {
  const [result, setResult] = useState<string | null>(null);
  const feedback = useModal(FeedbackModal, {
    onSubmit: (values, modalProps, { reject, user }) => {
      if (values.rating === "bad" && values.comment === undefined) {
        // 理由を本人にだけ表示し、state は変えない
        return reject("「いまひとつ」の場合はコメントを書いてください");
      }
      const name = values.anonymous ? "匿名" : user.username;
      setResult(`${name}: ${modalProps.topic} は ${values.rating}`);
    },
  });
  return (
    <>
      <TextDisplay>{result ?? "まだ感想はありません"}</TextDisplay>
      <ActionRow>
        {/* open は handler の中で、最初の応答より前に呼ぶ */}
        <Button onClick={() => feedback.open({ topic: props.topic })}>感想を送る</Button>
      </ActionRow>
    </>
  );
});
```

- `open(props)` は、ボタンなどの handler の中で、最初の応答より前に呼びます。`flush` の後や、処理が遅れて自動で defer した後に呼ぶとエラーになります。Discord は modal を最初の応答としてしか開けないためです
- `open` に渡した props は、submit まで view の state として保存し、`onSubmit` の第 2 引数で受け取れます。そのため props は JSON として保存できる値に限ります
- `onSubmit` の第 3 引数には、submit したユーザー（`user`）、interaction、`reject` が入っています。`reject(message)` は理由を本人にだけ返し、state を変えません
- `onSubmit` で state を変えると、メッセージを描画し直して更新します。`open` と同じ handler で変えた state も保存しますが、modal で応答するので、表示は submit まで変わりません

modal の custom_id には、view の state と同じ形（埋め込みか store の参照）で view の情報を入れます。そのため、submit が届いた時点の state で view を復元し、`onSubmit` を実行できます。

## コマンドから開く

スラッシュコマンドへの応答として modal を開くには、`defineCommand` でコマンドを定義します。`modal` に開く modal、`handle` にコマンドの handler、`onSubmit` に submit を受け取る処理を書き、`commands` に渡します。

```tsx
/** /feedback コマンドで modal を開き、submit されたら返信する */
export const feedbackCommand = defineCommand({
  modal: FeedbackModal,
  // modal の props は custom_id に入るので、小さな値にする
  handle: (_, { openModal, options }) => openModal({ topic: options.string("topic") ?? "全般" }),
  onSubmit: (values, props, { reply, reject, user }) => {
    if (values.rating === "bad" && values.comment === undefined) {
      return reject("「いまひとつ」の場合はコメントを書いてください");
    }
    const name = values.anonymous ? "匿名" : user.username;
    return reply(FeedbackReceipt, { text: `${name}: ${props.topic} は ${values.rating}` });
  },
});
```

- `handle` の第 2 引数の `openModal(props)` が、modal を開く応答を返します。コマンドの最初の応答でしか開けないので、処理が遅れて自動で defer した後に返すとエラーになります
- コマンドには view の state が無いので、`openModal` に渡した props は modal の custom_id に入れます。custom_id は 100 文字までなので、props は小さな値にしてください（収まらなければエラー）
- `onSubmit` は、submit された値と `openModal` に渡した props を受け取り、最初の応答を返します。第 3 引数の `reply` で view を描画して返信し、`reject(message)` で理由を本人にだけ返します。処理が遅ければ、コマンドと同じく自動で defer します
- 1 つのコマンドで開ける modal は 1 つです。`commands: { feedback: feedbackCommand }` のように、ほかのコマンドと同じく名前を付けて渡します
