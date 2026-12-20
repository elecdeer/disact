import type {
  APIComponentInLabel,
  ChannelType,
  FileUploadType,
  APILabelComponent,
  APIModalInteractionResponseCallbackComponent,
  APITextDisplayComponent,
} from "discord-api-types/v10";
import type { DisactNode } from "../element.ts";
import { createHost, type HostNode, type SerializeContext } from "../host.ts";
import { TextDisplay } from "./content.ts";
import { Option } from "./interactive.ts";
import { checkIntegerRange, checkMaxLength } from "./validate.ts";

const MAX_TITLE = 45;
const MAX_LABEL = 45;
const MAX_LABEL_DESCRIPTION = 100;
const MAX_MODAL_COMPONENTS = 5;
const MAX_TEXT_LENGTH = 4000;
const MAX_TEXT_PLACEHOLDER = 100;
const MAX_SELECT_PLACEHOLDER = 150;
const MAX_OPTIONS = 25;
const MAX_GROUP_OPTIONS = 10;
const MAX_FILES = 10;
const MAX_CUSTOM_ID = 100;
const MAX_COLOR = 0xffffff;

/** modal の中身。custom_id は呼び出し側で付ける */
export interface SerializedModal {
  readonly title: string;
  readonly components: APIModalInteractionResponseCallbackComponent[];
}

export interface ModalProps {
  /** modal のタイトル（最大 45 文字） */
  readonly title: string;
  /** 入力欄と TextDisplay（合わせて 1〜5 個） */
  readonly children?: DisactNode;
}

// ---------------------------------------------------------------- fields

/** 入力欄の host に共通の props。name が送信された値のキー（custom_id）になる */
export interface FieldBaseHostProps {
  readonly name: string;
  /** 入力欄の見出し（最大 45 文字） */
  readonly label: string;
  /** 見出しの補足（最大 100 文字） */
  readonly description?: string;
}

export interface TextInputFieldHostProps extends FieldBaseHostProps {
  /** 省略時は "short"（1 行） */
  readonly style?: "short" | "paragraph";
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  /** 省略時は true */
  readonly required?: boolean;
}

interface SelectFieldBaseProps extends FieldBaseHostProps {
  readonly placeholder?: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  /** 省略時は true */
  readonly required?: boolean;
}

export interface StringSelectFieldHostProps extends SelectFieldBaseProps {
  readonly defaultValue?: readonly string[];
  /** Option 要素 */
  readonly children?: DisactNode;
}

/** UserSelect と RoleSelect の props */
export interface AutoSelectFieldHostProps extends SelectFieldBaseProps {
  /** 選択済みにしておく ID */
  readonly defaultValue?: readonly string[];
}

export interface MentionableSelectFieldHostProps extends SelectFieldBaseProps {
  /** 選択済みにしておくユーザーまたはロール。ID だけではどちらか分からないため、種類も指定する */
  readonly defaultValue?: readonly { readonly id: string; readonly type: "user" | "role" }[];
}

export interface ChannelSelectFieldHostProps extends SelectFieldBaseProps {
  /** 選択済みにしておくチャンネル ID */
  readonly defaultValue?: readonly string[];
  /** 選択肢に含めるチャンネルの種類 */
  readonly channelTypes?: readonly ChannelType[];
}

export interface FileUploadFieldHostProps extends FieldBaseHostProps {
  readonly minValues?: number;
  readonly maxValues?: number;
  /** 省略時は true */
  readonly required?: boolean;
  /** 受け付けるファイルの種類（"image" / "video" / "audio" / ".pdf" など、最大 10 個） */
  readonly fileTypes?: readonly FileUploadType[];
}

export interface RadioGroupFieldHostProps extends FieldBaseHostProps {
  readonly defaultValue?: string;
  /** 省略時は true */
  readonly required?: boolean;
  /** Option 要素（2〜10 個） */
  readonly children?: DisactNode;
}

export interface CheckboxGroupFieldHostProps extends FieldBaseHostProps {
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly defaultValue?: readonly string[];
  /** 省略時は true */
  readonly required?: boolean;
  /** Option 要素（1〜10 個） */
  readonly children?: DisactNode;
}

export interface CheckboxFieldHostProps extends FieldBaseHostProps {
  readonly defaultValue?: boolean;
}

export interface ColorPickerFieldHostProps extends FieldBaseHostProps {
  /** 最初に選ばれている色。RGB の整数（0x000000〜0xFFFFFF） */
  readonly defaultValue?: number;
  /** 省略時は true */
  readonly required?: boolean;
}

/**
 * 入力欄を Label で包んだ JSON にする。
 */
const labeled = (
  context: SerializeContext,
  node: HostNode<FieldBaseHostProps>,
  component: APIComponentInLabel,
): APILabelComponent => {
  const { props } = node;
  checkMaxLength(context, node, "label", props.label, MAX_LABEL);
  checkMaxLength(context, node, "description", props.description, MAX_LABEL_DESCRIPTION);
  if (props.name.length < 1 || props.name.length > MAX_CUSTOM_ID) {
    context.fail(node, `name は 1〜${MAX_CUSTOM_ID} 文字です`);
  }
  return { type: 18, label: props.label, description: props.description, component };
};

/**
 * 選択肢の数の範囲を検証する。
 */
const checkValueRange = (
  context: SerializeContext,
  node: HostNode,
  props: { readonly minValues?: number; readonly maxValues?: number },
  max: number,
): void => {
  checkIntegerRange(context, node, "minValues", props.minValues, 0, max);
  checkIntegerRange(context, node, "maxValues", props.maxValues, 1, max);
  if (
    props.minValues !== undefined &&
    props.maxValues !== undefined &&
    props.minValues > props.maxValues
  ) {
    context.fail(
      node,
      `minValues（${props.minValues}）が maxValues（${props.maxValues}）を超えています`,
    );
  }
};

/**
 * 1 行または複数行のテキスト入力欄。
 */
export const TextInputFieldHost = createHost<TextInputFieldHostProps, APILabelComponent>({
  name: "TextInputField",
  serialize(node, context) {
    const { props } = node;
    checkIntegerRange(context, node, "minLength", props.minLength, 0, MAX_TEXT_LENGTH);
    checkIntegerRange(context, node, "maxLength", props.maxLength, 1, MAX_TEXT_LENGTH);
    checkMaxLength(context, node, "placeholder", props.placeholder, MAX_TEXT_PLACEHOLDER);
    checkMaxLength(context, node, "defaultValue", props.defaultValue, MAX_TEXT_LENGTH);
    return labeled(context, node, {
      type: 4,
      custom_id: props.name,
      style: props.style === "paragraph" ? 2 : 1,
      min_length: props.minLength,
      max_length: props.maxLength,
      placeholder: props.placeholder,
      value: props.defaultValue,
      required: props.required,
    });
  },
});

/**
 * 選択肢から選ぶ入力欄。
 */
export const StringSelectFieldHost = createHost<StringSelectFieldHostProps, APILabelComponent>({
  name: "StringSelectField",
  serialize(node, context) {
    const { props } = node;
    checkMaxLength(context, node, "placeholder", props.placeholder, MAX_SELECT_PLACEHOLDER);
    checkValueRange(context, node, props, MAX_OPTIONS);
    const selected = new Set(props.defaultValue ?? []);
    const options = context
      .children(node, [Option], { min: 1, max: MAX_OPTIONS })
      .map((option) => (selected.has(option.value) ? { ...option, default: true } : option));
    return labeled(context, node, {
      type: 3,
      custom_id: props.name,
      options,
      placeholder: props.placeholder,
      min_values: props.minValues,
      max_values: props.maxValues,
      required: props.required,
    });
  },
});

/** default_values の 1 件。type は string enum だが、実体を import しないよう同じ文字列を使う */
interface DefaultValue {
  readonly id: string;
  readonly type: "user" | "role" | "channel";
}

/**
 * ユーザー・ロール・メンション対象・チャンネルを選ぶ入力欄を作る。
 * defaults で props の defaultValue を default_values に、extra で種類ごとの項目を作る。
 */
const createAutoSelectField = <Props extends SelectFieldBaseProps>(
  name: string,
  type: 5 | 6 | 7 | 8,
  defaults: (props: Props) => readonly DefaultValue[] | undefined,
  extra: (props: Props) => Record<string, unknown> = () => ({}),
) =>
  createHost<Props, APILabelComponent>({
    name,
    serialize(node, context) {
      const { props } = node;
      checkMaxLength(context, node, "placeholder", props.placeholder, MAX_SELECT_PLACEHOLDER);
      checkValueRange(context, node, props, MAX_OPTIONS);
      const defaultValues = defaults(props);
      // default_values の type は string enum だが、Discord はこの JSON をそのまま受け取るので、
      // 文字列の値が一致していれば問題ない。type ごとの項目の組み合わせは呼び出し側で決めている
      return labeled(context, node, {
        type,
        custom_id: props.name,
        placeholder: props.placeholder,
        min_values: props.minValues,
        max_values: props.maxValues,
        required: props.required,
        default_values: defaultValues === undefined ? undefined : [...defaultValues],
        ...extra(props),
      } as APIComponentInLabel);
    },
  });

/**
 * ID の配列を、指定した種類の default_values にする。
 */
const idsAs =
  (type: DefaultValue["type"]) =>
  (props: { readonly defaultValue?: readonly string[] }): readonly DefaultValue[] | undefined =>
    props.defaultValue?.map((id) => ({ id, type }));

export const UserSelectFieldHost = createAutoSelectField<AutoSelectFieldHostProps>(
  "UserSelectField",
  5,
  idsAs("user"),
);
export const RoleSelectFieldHost = createAutoSelectField<AutoSelectFieldHostProps>(
  "RoleSelectField",
  6,
  idsAs("role"),
);
export const MentionableSelectFieldHost = createAutoSelectField<MentionableSelectFieldHostProps>(
  "MentionableSelectField",
  7,
  (props) => props.defaultValue,
);
export const ChannelSelectFieldHost = createAutoSelectField<ChannelSelectFieldHostProps>(
  "ChannelSelectField",
  8,
  idsAs("channel"),
  (props) => ({
    channel_types: props.channelTypes === undefined ? undefined : [...props.channelTypes],
  }),
);

/**
 * ファイルのアップロード欄。
 */
export const FileUploadFieldHost = createHost<FileUploadFieldHostProps, APILabelComponent>({
  name: "FileUploadField",
  serialize(node, context) {
    const { props } = node;
    checkValueRange(context, node, props, MAX_FILES);
    return labeled(context, node, {
      type: 19,
      custom_id: props.name,
      min_values: props.minValues,
      max_values: props.maxValues,
      required: props.required,
      file_types: props.fileTypes === undefined ? undefined : [...props.fileTypes],
    });
  },
});

/**
 * 選択肢から 1 つ選ぶラジオボタン。
 */
export const RadioGroupFieldHost = createHost<RadioGroupFieldHostProps, APILabelComponent>({
  name: "RadioGroupField",
  serialize(node, context) {
    const { props } = node;
    const options = context
      .children(node, [Option], { min: 2, max: MAX_GROUP_OPTIONS })
      .map(({ label, value, description }) => ({
        label,
        value,
        description,
        default: value === props.defaultValue ? true : undefined,
      }));
    return labeled(context, node, {
      type: 21,
      custom_id: props.name,
      options,
      required: props.required,
    });
  },
});

/**
 * 選択肢から複数選ぶチェックボックス。
 */
export const CheckboxGroupFieldHost = createHost<CheckboxGroupFieldHostProps, APILabelComponent>({
  name: "CheckboxGroupField",
  serialize(node, context) {
    const { props } = node;
    checkValueRange(context, node, props, MAX_GROUP_OPTIONS);
    const selected = new Set(props.defaultValue ?? []);
    const options = context
      .children(node, [Option], { min: 1, max: MAX_GROUP_OPTIONS })
      .map(({ label, value, description }) => ({
        label,
        value,
        description,
        default: selected.has(value) ? true : undefined,
      }));
    return labeled(context, node, {
      type: 22,
      custom_id: props.name,
      options,
      min_values: props.minValues,
      max_values: props.maxValues,
      required: props.required,
    });
  },
});

/**
 * はい・いいえで答えるチェックボックス。
 */
export const CheckboxFieldHost = createHost<CheckboxFieldHostProps, APILabelComponent>({
  name: "CheckboxField",
  serialize(node, context) {
    return labeled(context, node, {
      type: 23,
      custom_id: node.props.name,
      default: node.props.defaultValue,
    });
  },
});

/**
 * 色を選ぶ入力欄。
 */
export const ColorPickerFieldHost = createHost<ColorPickerFieldHostProps, APILabelComponent>({
  name: "ColorPickerField",
  serialize(node, context) {
    const { props } = node;
    checkIntegerRange(context, node, "defaultValue", props.defaultValue, 0, MAX_COLOR);
    return labeled(context, node, {
      type: 28,
      custom_id: props.name,
      required: props.required,
      default: props.defaultValue,
    });
  },
});

/**
 * modal 全体。defineModal の描画関数のルートに置く。
 */
export const Modal = createHost<ModalProps, SerializedModal>({
  name: "Modal",
  serialize(node, context) {
    checkMaxLength(context, node, "title", node.props.title, MAX_TITLE);
    const components: (APILabelComponent | APITextDisplayComponent)[] = context.children(
      node,
      [
        TextDisplay,
        TextInputFieldHost,
        StringSelectFieldHost,
        UserSelectFieldHost,
        RoleSelectFieldHost,
        MentionableSelectFieldHost,
        ChannelSelectFieldHost,
        FileUploadFieldHost,
        RadioGroupFieldHost,
        CheckboxGroupFieldHost,
        CheckboxFieldHost,
        ColorPickerFieldHost,
      ],
      { min: 1, max: MAX_MODAL_COMPONENTS },
    );
    const names = new Set<string>();
    for (const component of components) {
      if (component.type !== 18) continue;
      const name = component.component.custom_id;
      if (names.has(name)) context.fail(node, `入力欄の name が重複しています: ${name}`);
      names.add(name);
    }
    return { title: node.props.title, components };
  },
});
