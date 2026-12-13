import {
  ActionRow,
  Button,
  defineCommand,
  CheckboxField,
  defineModal,
  defineView,
  type FieldRef,
  type FieldRefs,
  Modal,
  Option,
  RadioGroupField,
  TextDisplay,
  TextInputField,
  useModal,
  useState,
} from "disact";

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

/** submit された感想を表示する */
export const FeedbackReceipt = defineView("feedback-receipt", (props: { text: string }) => (
  <TextDisplay>{props.text}</TextDisplay>
));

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
