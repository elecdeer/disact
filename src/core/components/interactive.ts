import type {
  APIButtonComponent,
  APIMenuActionItemComponent,
  APIOverflowMenuComponent,
  APIOverflowMenuGroup,
  APIChannelSelectComponent,
  APIMentionableSelectComponent,
  APIRoleSelectComponent,
  APISelectMenuDefaultValue,
  APISelectMenuOption,
  APIStringSelectComponent,
  APIUserSelectComponent,
  ChannelType,
  SelectMenuDefaultValueType,
} from "discord-api-types/v10";
import { createElement, type DisactElement, type DisactNode } from "../element.ts";
import {
  type ComponentEvent,
  type SelectedChannel,
  type SelectedMentionable,
  type SelectedRole,
  type SelectedUser,
  selectedChannels,
  selectedMentionables,
  selectedRoles,
  selectedUsers,
  selectedValues,
} from "../event.ts";
import { createHost, type HostComponent, type HostNode, type SerializeContext } from "../host.ts";
import { useState } from "../hooks.ts";
import type { Emoji, HandlerResult, TextChildren } from "./types.ts";
import { checkIntegerRange, checkMaxLength } from "./validate.ts";

const MAX_BUTTON_LABEL = 80;
const MAX_URL = 512;
const MAX_PLACEHOLDER = 150;
const MAX_OPTIONS = 25;
const MAX_OPTION_TEXT = 100;
const MAX_SELECT_VALUES = 25;
const MAX_MENU_ITEM_LABEL = 80;
const MAX_MENU_ITEM_DESCRIPTION = 100;
const MAX_MENU_GROUP_LABEL = 80;
const MAX_MENU_GROUPS = 8;
const MAX_MENU_ITEMS = 8;

// ---------------------------------------------------------------- Button

/** custom_id で interaction を受け取るボタンのスタイル */
export type ButtonStyleName = "primary" | "secondary" | "success" | "danger";

const BUTTON_STYLES = { primary: 1, secondary: 2, success: 3, danger: 4 } as const;

interface InteractiveButtonProps {
  /** 省略時は "secondary" */
  readonly style?: ButtonStyleName;
  readonly onClick?: (event: ComponentEvent) => HandlerResult;
  readonly emoji?: Emoji;
  readonly disabled?: boolean;
  readonly children?: TextChildren;
}

interface LinkButtonProps {
  readonly style: "link";
  readonly url: string;
  readonly emoji?: Emoji;
  readonly disabled?: boolean;
  readonly children?: TextChildren;
}

interface PremiumButtonProps {
  readonly style: "premium";
  readonly skuId: string;
  readonly disabled?: boolean;
}

export type ButtonProps = InteractiveButtonProps | LinkButtonProps | PremiumButtonProps;

/**
 * ボタン。ActionRow の子か、Section の accessory に置く。
 * ラベルは children に書く。
 */
export const Button = createHost<ButtonProps, APIButtonComponent>({
  name: "Button",
  events: { click: { prop: "onClick", args: (event) => [event] } },
  serialize(node, context) {
    const { props } = node;
    if (props.style === "premium") {
      return { type: 2, style: 6, sku_id: props.skuId, disabled: props.disabled };
    }

    const label = context.text(node);
    checkMaxLength(context, node, "ラベル", label, MAX_BUTTON_LABEL);
    if (label === "" && props.emoji === undefined) {
      context.fail(node, "ラベルか emoji のどちらかが必要です");
    }
    const common = {
      type: 2,
      label: label === "" ? undefined : label,
      emoji: props.emoji,
      disabled: props.disabled,
    } as const;

    if (props.style === "link") {
      checkMaxLength(context, node, "url", props.url, MAX_URL);
      return { ...common, style: 5, url: props.url };
    }
    return {
      ...common,
      style: BUTTON_STYLES[props.style ?? "secondary"],
      custom_id: context.customId(node, "click"),
    };
  },
});

// ---------------------------------------------------------------- Overflow Menu

/** custom_id で interaction を受け取るメニュー項目のスタイル */
export type MenuItemStyleName = "default" | "danger";

const MENU_ITEM_STYLES = { default: 1, danger: 2 } as const;

interface InteractiveMenuItemProps {
  /** 省略時は "default" */
  readonly style?: MenuItemStyleName;
  readonly onClick?: (event: ComponentEvent) => HandlerResult;
  /** ラベルの下に出す説明（最大 100 文字） */
  readonly description?: string;
  readonly emoji?: Emoji;
  readonly disabled?: boolean;
  /** ラベル（最大 80 文字） */
  readonly children?: TextChildren;
}

interface LinkMenuItemProps {
  readonly style: "link";
  readonly url: string;
  /** ラベルの下に出す説明（最大 100 文字） */
  readonly description?: string;
  readonly emoji?: Emoji;
  readonly disabled?: boolean;
  /** ラベル（最大 80 文字） */
  readonly children?: TextChildren;
}

export type MenuItemProps = InteractiveMenuItemProps | LinkMenuItemProps;

/**
 * OverflowMenu の項目。押すと Button と同じように onClick が呼ばれる（link は URL を開く）。
 * ラベルは children に書く。
 */
export const MenuItem = createHost<MenuItemProps, APIMenuActionItemComponent>({
  name: "MenuItem",
  events: { click: { prop: "onClick", args: (event) => [event] } },
  serialize(node, context) {
    const { props } = node;
    const label = context.text(node);
    if (label === "") context.fail(node, "ラベルが必要です");
    checkMaxLength(context, node, "ラベル", label, MAX_MENU_ITEM_LABEL);
    checkMaxLength(context, node, "description", props.description, MAX_MENU_ITEM_DESCRIPTION);
    const common = {
      type: 26,
      label,
      description: props.description,
      emoji: props.emoji,
      disabled: props.disabled,
    } as const;
    if (props.style === "link") {
      checkMaxLength(context, node, "url", props.url, MAX_URL);
      return { ...common, style: 3, url: props.url };
    }
    return {
      ...common,
      style: MENU_ITEM_STYLES[props.style ?? "default"],
      custom_id: context.customId(node, "click"),
    };
  },
});

export interface MenuGroupProps {
  /** グループの上に出す見出し（最大 80 文字） */
  readonly label?: string;
  /** MenuItem 要素 */
  readonly children?: DisactNode;
}

/**
 * OverflowMenu の項目をまとめるグループ。
 */
export const MenuGroup = createHost<MenuGroupProps, APIOverflowMenuGroup>({
  name: "MenuGroup",
  serialize(node, context) {
    const { label } = node.props;
    if (label === "") context.fail(node, "label は 1 文字以上です");
    checkMaxLength(context, node, "label", label, MAX_MENU_GROUP_LABEL);
    return {
      label,
      components: context.children(node, [MenuItem], { min: 1, max: MAX_MENU_ITEMS }),
    };
  },
});

export interface OverflowMenuProps {
  /** MenuGroup 要素（1〜8 個）。グループに分けないなら MenuItem を直接置ける。項目は合わせて最大 8 個 */
  readonly children?: DisactNode;
}

/**
 * 押すと項目の一覧を開くボタン。ActionRow の子か、Section の accessory に置く。
 */
export const OverflowMenu = createHost<OverflowMenuProps, APIOverflowMenuComponent>({
  name: "OverflowMenu",
  serialize(node, context) {
    const children = context.children(node, [MenuGroup, MenuItem], { min: 1 });
    // MenuItem の JSON には type があり、MenuGroup の JSON には無い
    const items: APIMenuActionItemComponent[] = [];
    const groups: APIOverflowMenuGroup[] = [];
    for (const child of children) {
      if ("type" in child) items.push(child);
      else groups.push(child);
    }
    if (items.length > 0 && groups.length > 0) {
      context.fail(
        node,
        "MenuGroup と MenuItem を並べて置けません。MenuItem は MenuGroup で包んでください",
      );
    }
    const grouped: APIOverflowMenuGroup[] = items.length > 0 ? [{ components: items }] : groups;
    if (grouped.length > MAX_MENU_GROUPS) {
      context.fail(node, `MenuGroup は最大 ${MAX_MENU_GROUPS} 個です（${grouped.length} 個）`);
    }
    const count = grouped.reduce((sum, group) => sum + group.components.length, 0);
    if (count > MAX_MENU_ITEMS) {
      context.fail(node, `MenuItem は合わせて最大 ${MAX_MENU_ITEMS} 個です（${count} 個）`);
    }
    return { type: 25, groups: grouped };
  },
});

// ---------------------------------------------------------------- String Select

export interface OptionProps {
  readonly value: string;
  readonly description?: string;
  readonly emoji?: Emoji;
  /** ラベル */
  readonly children?: TextChildren;
}

/**
 * StringSelect の選択肢。ラベルは children に書く。
 */
export const Option = createHost<OptionProps, APISelectMenuOption>({
  name: "Option",
  serialize(node, context) {
    const { props } = node;
    const label = context.text(node);
    if (label === "") context.fail(node, "ラベルが必要です");
    checkMaxLength(context, node, "ラベル", label, MAX_OPTION_TEXT);
    checkMaxLength(context, node, "value", props.value, MAX_OPTION_TEXT);
    checkMaxLength(context, node, "description", props.description, MAX_OPTION_TEXT);
    return {
      label,
      value: props.value,
      description: props.description,
      emoji: props.emoji,
    };
  },
});

interface SelectBaseProps {
  readonly placeholder?: string;
  /** 省略時は 1 */
  readonly minValues?: number;
  /** 省略時は 1 */
  readonly maxValues?: number;
  readonly disabled?: boolean;
}

export interface StringSelectProps extends SelectBaseProps {
  /** 選択中の値。指定した値の Option が選択状態で表示される */
  readonly value?: readonly string[];
  readonly onSelect?: (values: readonly string[], event: ComponentEvent) => HandlerResult;
  /** Option 要素 */
  readonly children?: DisactNode;
}

/**
 * StringSelect の host 要素。value を省略したときの選択の保持は StringSelect が行う。
 */
export const StringSelectHost = createHost<StringSelectProps, APIStringSelectComponent>({
  name: "StringSelect",
  events: {
    select: { prop: "onSelect", args: (event) => [selectedValues(event.interaction), event] },
  },
  serialize(node, context) {
    const { props } = node;
    const options = context.children(node, [Option], { min: 1, max: MAX_OPTIONS });
    const values = new Set<string>();
    for (const option of options) {
      if (values.has(option.value)) {
        context.fail(node, `Option の value が重複しています: ${option.value}`);
      }
      values.add(option.value);
    }
    checkSelectBase(context, node, props);
    if (props.maxValues !== undefined && props.maxValues > options.length) {
      context.fail(
        node,
        `maxValues（${props.maxValues}）が選択肢の数（${options.length}）を超えています`,
      );
    }

    const selected = new Set(props.value ?? []);
    return {
      type: 3,
      custom_id: context.customId(node, "select"),
      options: options.map((option) =>
        selected.has(option.value) ? { ...option, default: true } : option,
      ),
      ...selectBaseFields(props),
    };
  },
});

// ---------------------------------------------------------------- Auto-populated Selects

interface AutoPopulatedSelectProps<Selected> extends SelectBaseProps {
  readonly onSelect?: (selected: readonly Selected[], event: ComponentEvent) => HandlerResult;
}

export interface UserSelectProps extends AutoPopulatedSelectProps<SelectedUser> {
  /** 選択中のユーザー ID */
  readonly value?: readonly string[];
}

export interface RoleSelectProps extends AutoPopulatedSelectProps<SelectedRole> {
  /** 選択中のロール ID */
  readonly value?: readonly string[];
}

export interface MentionableSelectProps extends AutoPopulatedSelectProps<SelectedMentionable> {
  /** 選択中のユーザーまたはロール */
  readonly value?: readonly { readonly id: string; readonly type: "user" | "role" }[];
}

export interface ChannelSelectProps extends AutoPopulatedSelectProps<SelectedChannel> {
  /** 選択中のチャンネル ID */
  readonly value?: readonly string[];
  /** 選択肢に含めるチャンネルの種類 */
  readonly channelTypes?: readonly ChannelType[];
}

/**
 * UserSelect の host 要素。value を省略したときの選択の保持は UserSelect が行う。
 */
export const UserSelectHost = createHost<UserSelectProps, APIUserSelectComponent>({
  name: "UserSelect",
  events: {
    select: { prop: "onSelect", args: (event) => [selectedUsers(event.interaction), event] },
  },
  serialize(node, context) {
    const { props } = node;
    checkSelectBase(context, node, props);
    return {
      type: 5,
      custom_id: context.customId(node, "select"),
      default_values: defaultValues(context, node, props, props.value, (id) => ({
        id,
        type: defaultValueType("user"),
      })),
      ...selectBaseFields(props),
    };
  },
});

/**
 * RoleSelect の host 要素。value を省略したときの選択の保持は RoleSelect が行う。
 */
export const RoleSelectHost = createHost<RoleSelectProps, APIRoleSelectComponent>({
  name: "RoleSelect",
  events: {
    select: { prop: "onSelect", args: (event) => [selectedRoles(event.interaction), event] },
  },
  serialize(node, context) {
    const { props } = node;
    checkSelectBase(context, node, props);
    return {
      type: 6,
      custom_id: context.customId(node, "select"),
      default_values: defaultValues(context, node, props, props.value, (id) => ({
        id,
        type: defaultValueType("role"),
      })),
      ...selectBaseFields(props),
    };
  },
});

/**
 * MentionableSelect の host 要素。value を省略したときの選択の保持は MentionableSelect が行う。
 */
export const MentionableSelectHost = createHost<
  MentionableSelectProps,
  APIMentionableSelectComponent
>({
  name: "MentionableSelect",
  events: {
    select: { prop: "onSelect", args: (event) => [selectedMentionables(event.interaction), event] },
  },
  serialize(node, context) {
    const { props } = node;
    checkSelectBase(context, node, props);
    return {
      type: 7,
      custom_id: context.customId(node, "select"),
      default_values: defaultValues(context, node, props, props.value, (value) => ({
        id: value.id,
        type: defaultValueType(value.type),
      })),
      ...selectBaseFields(props),
    };
  },
});

/**
 * ChannelSelect の host 要素。value を省略したときの選択の保持は ChannelSelect が行う。
 */
export const ChannelSelectHost = createHost<ChannelSelectProps, APIChannelSelectComponent>({
  name: "ChannelSelect",
  events: {
    select: { prop: "onSelect", args: (event) => [selectedChannels(event.interaction), event] },
  },
  serialize(node, context) {
    const { props } = node;
    checkSelectBase(context, node, props);
    return {
      type: 8,
      custom_id: context.customId(node, "select"),
      channel_types: props.channelTypes === undefined ? undefined : [...props.channelTypes],
      default_values: defaultValues(context, node, props, props.value, (id) => ({
        id,
        type: defaultValueType("channel"),
      })),
      ...selectBaseFields(props),
    };
  },
});

// ---------------------------------------------------------------- Uncontrolled selects

interface SelectionProps<V, S> {
  readonly value?: readonly V[];
  readonly onSelect?: (selected: readonly S[], event: ComponentEvent) => HandlerResult;
}

/** 選択を state に保存するときの、値と文字列の変換 */
interface SelectionCodec<V, S> {
  /** state に保存した文字列を value に戻す */
  readonly decode: (key: string) => V | undefined;
  /** onSelect に渡す選ばれたものを、state に保存する文字列にする */
  readonly encode: (selected: S) => string;
}

/**
 * value を省略したときに、直前の選択を内部の state で保持するセレクトメニューを作る。
 * value を渡したときは渡した値をそのまま表示する（制御コンポーネント）。
 */
const withSelectionState = <V, S, P extends SelectionProps<V, S>>(
  name: string,
  host: HostComponent<P>,
  codec: SelectionCodec<V, S>,
): ((props: P) => DisactElement) => {
  const component = (props: P): DisactElement => {
    // hook は value の有無によらず呼ぶ。value を渡した場合は初期値のままなので、state は保存されない。
    // 値は文字列の配列にして保存する（MentionableSelect の { id, type } も 1 つの文字列にすると custom_id が短くなる）
    const [selected, setSelected] = useState<readonly string[] | null>(null);
    const value =
      props.value ??
      selected?.flatMap((key) => {
        const decoded = codec.decode(key);
        return decoded === undefined ? [] : [decoded];
      });
    const onSelect = (items: readonly S[], event: ComponentEvent): HandlerResult => {
      if (props.value === undefined) setSelected(items.map(codec.encode));
      return props.onSelect?.(items, event);
    };
    return createElement(host, { ...props, value, onSelect }, null);
  };
  // エラーメッセージの位置に部品の名前を出す
  Object.defineProperty(component, "name", { value: name });
  return component;
};

/** 文字列の値をそのまま保存する */
const identity = (key: string): string => key;

/**
 * 文字列の選択肢から選ぶセレクトメニュー。ActionRow の子に置く。
 * value を省略すると、直前の選択を内部の state で保持する。
 */
export const StringSelect = withSelectionState("StringSelect", StringSelectHost, {
  decode: identity,
  encode: (value: string) => value,
});

/**
 * ユーザーを選ぶセレクトメニュー。ActionRow の子に置く。
 * value を省略すると、直前の選択を内部の state で保持する。
 */
export const UserSelect = withSelectionState("UserSelect", UserSelectHost, {
  decode: identity,
  encode: (selected: SelectedUser) => selected.user.id,
});

/**
 * ロールを選ぶセレクトメニュー。ActionRow の子に置く。
 * value を省略すると、直前の選択を内部の state で保持する。
 */
export const RoleSelect = withSelectionState("RoleSelect", RoleSelectHost, {
  decode: identity,
  encode: (selected: SelectedRole) => selected.id,
});

/**
 * ユーザーとロールを選ぶセレクトメニュー。ActionRow の子に置く。
 * value を省略すると、直前の選択を内部の state で保持する。
 */
export const MentionableSelect = withSelectionState("MentionableSelect", MentionableSelectHost, {
  decode: (key) => {
    const [type, id] = key.split(":");
    return (type === "user" || type === "role") && id !== undefined ? { id, type } : undefined;
  },
  encode: (selected: SelectedMentionable) =>
    selected.type === "user" ? `user:${selected.user.id}` : `role:${selected.role.id}`,
});

/**
 * チャンネルを選ぶセレクトメニュー。ActionRow の子に置く。
 * value を省略すると、直前の選択を内部の state で保持する。
 */
export const ChannelSelect = withSelectionState("ChannelSelect", ChannelSelectHost, {
  decode: identity,
  encode: (selected: SelectedChannel) => selected.id,
});

// ---------------------------------------------------------------- helpers

/**
 * セレクトメニュー共通の props を検証する。
 */
const checkSelectBase = (
  context: SerializeContext,
  node: HostNode,
  props: SelectBaseProps,
): void => {
  checkMaxLength(context, node, "placeholder", props.placeholder, MAX_PLACEHOLDER);
  checkIntegerRange(context, node, "minValues", props.minValues, 0, MAX_SELECT_VALUES);
  checkIntegerRange(context, node, "maxValues", props.maxValues, 1, MAX_SELECT_VALUES);
  const min = props.minValues ?? 1;
  const max = props.maxValues ?? 1;
  if (min > max) {
    context.fail(node, `minValues（${min}）が maxValues（${max}）を超えています`);
  }
};

/**
 * セレクトメニュー共通のフィールドを作る。
 */
const selectBaseFields = (props: SelectBaseProps) => {
  return {
    placeholder: props.placeholder,
    min_values: props.minValues,
    max_values: props.maxValues,
    disabled: props.disabled,
  };
};

/**
 * 選択中の値を default_values にする。選択数の上限も確かめる。
 */
const defaultValues = <T, D extends APISelectMenuDefaultValue<SelectMenuDefaultValueType>>(
  context: SerializeContext,
  node: HostNode,
  props: SelectBaseProps,
  value: readonly T[] | undefined,
  toDefault: (value: T) => D,
): D[] | undefined => {
  if (value === undefined || value.length === 0) return undefined;
  const max = props.maxValues ?? 1;
  if (value.length > max) {
    context.fail(node, `選択中の値（${value.length} 個）が maxValues（${max}）を超えています`);
  }
  return value.map(toDefault);
};

/**
 * default_values の type を作る。
 */
const defaultValueType = <T extends `${SelectMenuDefaultValueType}`>(
  type: T,
): Extract<SelectMenuDefaultValueType, T> => {
  // string enum の実体を import すると discord-api-types 全体がバンドルされるため、
  // 値が同じ文字列リテラルを enum 型として扱う
  return type as Extract<SelectMenuDefaultValueType, T>;
};
