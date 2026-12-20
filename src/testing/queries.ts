import type {
  APIMessageTopLevelComponent,
  APIModalInteractionResponseCallbackData,
} from "discord-api-types/v10";
import type { MessageFile } from "../core/components/message.ts";

/**
 * 表示内容との照合。文字列なら全体が一致するか（前後の空白を除き、連続する空白を 1 つにして比べる）、
 * 正規表現なら test する
 */
export type TextMatcher = string | RegExp;

/** 文字列の照合の方法 */
export interface MatchOptions {
  /** false にすると、文字列の照合を部分一致にし、大文字と小文字を区別しない。省略時は true */
  readonly exact?: boolean;
}

/** メッセージ内のボタン */
export interface ButtonInfo {
  readonly label: string | undefined;
  readonly customId: string | undefined;
  /** 1: primary, 2: secondary, 3: success, 4: danger, 5: link, 6: premium */
  readonly style: number;
  readonly disabled: boolean;
  readonly url: string | undefined;
}

/** OverflowMenu の項目 */
export interface MenuItemInfo {
  readonly label: string;
  readonly customId: string | undefined;
  /** 1: default, 2: danger, 3: link */
  readonly style: number;
  readonly description: string | undefined;
  readonly disabled: boolean;
  readonly url: string | undefined;
  /** 項目が入っているグループの見出し */
  readonly group: string | undefined;
}

/** セレクトメニューの選択肢 */
export interface SelectOptionInfo {
  readonly label: string;
  readonly value: string;
  readonly selected: boolean;
}

/** メッセージ内のセレクトメニュー */
export interface SelectInfo {
  /** 3: StringSelect, 5: UserSelect, 6: RoleSelect, 7: MentionableSelect, 8: ChannelSelect */
  readonly type: 3 | 5 | 6 | 7 | 8;
  readonly customId: string;
  readonly placeholder: string | undefined;
  /** StringSelect の選択肢。ほかのセレクトメニューでは空 */
  readonly options: readonly SelectOptionInfo[];
  readonly disabled: boolean;
}

/** メッセージから集めた、表示内容と操作できる部品 */
export interface MessageContents {
  readonly texts: readonly string[];
  readonly buttons: readonly ButtonInfo[];
  /** OverflowMenu の項目。メニューを開かなくても押せるものとして集める */
  readonly menuItems: readonly MenuItemInfo[];
  readonly selects: readonly SelectInfo[];
}

/**
 * 比べるために、前後の空白を除き、連続する空白を 1 つにする。
 */
const normalize = (text: string): string => text.trim().replace(/\s+/g, " ");

/**
 * 文字列が照合に一致するか判定する。
 */
export const matchesText = (
  text: string,
  matcher: TextMatcher,
  options: MatchOptions = {},
): boolean => {
  if (typeof matcher !== "string") return matcher.test(text);
  if (options.exact === false) {
    return normalize(text).toLowerCase().includes(normalize(matcher).toLowerCase());
  }
  return normalize(text) === normalize(matcher);
};

/**
 * 値がコンポーネントの JSON か判定する。
 */
const isComponent = (
  value: unknown,
): value is { readonly type: number } & Record<string, unknown> =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "number";

/**
 * オブジェクトの文字列のプロパティを読む。
 */
const stringOf = (value: Record<string, unknown>, key: string): string | undefined => {
  const item = value[key];
  return typeof item === "string" ? item : undefined;
};

/**
 * コンポーネントの子（components と accessory）を返す。
 * Collapsible の項目の中身も、項目を開いたものとして含める。
 */
const childrenOf = (component: Record<string, unknown>): unknown[] => [
  ...(Array.isArray(component.components) ? component.components : []),
  ...(component.accessory === undefined ? [] : [component.accessory]),
  ...(component.type === 24 ? groupedOf(component.items).flatMap((item) => item.components) : []),
];

/**
 * Collapsible の items や OverflowMenu の groups を、見出しと中身の組にする。
 */
const groupedOf = (
  value: unknown,
): { readonly label: string | undefined; readonly components: readonly unknown[] }[] =>
  (Array.isArray(value) ? value : []).flatMap((item: unknown) =>
    typeof item === "object" && item !== null
      ? [
          {
            label: "label" in item && typeof item.label === "string" ? item.label : undefined,
            components:
              "components" in item && Array.isArray(item.components) ? item.components : [],
          },
        ]
      : [],
  );

/**
 * メッセージのコンポーネントから、表示内容と操作できる部品を表示順に集める。
 */
export const collectContents = (components: readonly unknown[]): MessageContents => {
  const texts: string[] = [];
  const buttons: ButtonInfo[] = [];
  const menuItems: MenuItemInfo[] = [];
  const selects: SelectInfo[] = [];
  const walk = (items: readonly unknown[]): void => {
    for (const component of items) {
      if (!isComponent(component)) continue;
      if (component.type === 10) {
        texts.push(stringOf(component, "content") ?? "");
      } else if (component.type === 2) {
        buttons.push({
          label: stringOf(component, "label"),
          customId: stringOf(component, "custom_id"),
          style: typeof component.style === "number" ? component.style : 0,
          disabled: component.disabled === true,
          url: stringOf(component, "url"),
        });
      } else if (component.type === 25) {
        for (const group of groupedOf(component.groups)) {
          for (const item of group.components) {
            if (!isComponent(item)) continue;
            menuItems.push({
              label: stringOf(item, "label") ?? "",
              customId: stringOf(item, "custom_id"),
              style: typeof item.style === "number" ? item.style : 1,
              description: stringOf(item, "description"),
              disabled: item.disabled === true,
              url: stringOf(item, "url"),
              group: group.label,
            });
          }
        }
      } else if (
        component.type === 3 ||
        component.type === 5 ||
        component.type === 6 ||
        component.type === 7 ||
        component.type === 8
      ) {
        const options = Array.isArray(component.options) ? component.options : [];
        selects.push({
          type: component.type,
          customId: stringOf(component, "custom_id") ?? "",
          placeholder: stringOf(component, "placeholder"),
          options: options.filter(isOption).map((option) => ({
            label: option.label,
            value: option.value,
            selected: option.default === true,
          })),
          disabled: component.disabled === true,
        });
      }
      walk(childrenOf(component));
    }
  };
  walk(components);
  return { texts, buttons, menuItems, selects };
};

/**
 * 値が StringSelect の選択肢の JSON か判定する。
 */
const isOption = (
  value: unknown,
): value is { readonly label: string; readonly value: string; readonly default?: boolean } =>
  typeof value === "object" &&
  value !== null &&
  "label" in value &&
  typeof value.label === "string" &&
  "value" in value &&
  typeof value.value === "string";

const BUTTON_STYLES: Readonly<Record<number, string>> = {
  1: "primary",
  2: "secondary",
  3: "success",
  4: "danger",
  5: "link",
  6: "premium",
};

const MENU_ITEM_STYLES: Readonly<Record<number, string>> = {
  1: "default",
  2: "danger",
  3: "link",
};

const SELECT_NAMES: Readonly<Record<number, string>> = {
  3: "StringSelect",
  5: "UserSelect",
  6: "RoleSelect",
  7: "MentionableSelect",
  8: "ChannelSelect",
};

/**
 * メッセージの構造を、読みやすいテキストにする（テストの失敗時の表示やデバッグ用）。
 */
export const formatMessage = (components: readonly APIMessageTopLevelComponent[]): string => {
  const lines: string[] = [];
  const write = (items: readonly unknown[], depth: number, prefix = ""): void => {
    const indent = "  ".repeat(depth);
    for (const component of items) {
      if (!isComponent(component)) continue;
      const head = `${indent}${prefix}`;
      switch (component.type) {
        case 10:
          lines.push(
            ...(stringOf(component, "content") ?? "")
              .split("\n")
              .map((line, i) => `${i === 0 ? head : indent}${line}`),
          );
          break;
        case 2: {
          const style = BUTTON_STYLES[typeof component.style === "number" ? component.style : 0];
          const disabled = component.disabled === true ? " disabled" : "";
          lines.push(`${head}[Button ${style}${disabled}] ${stringOf(component, "label") ?? ""}`);
          break;
        }
        case 3:
        case 5:
        case 6:
        case 7:
        case 8: {
          const placeholder = stringOf(component, "placeholder");
          const options = (Array.isArray(component.options) ? component.options : [])
            .filter(isOption)
            .map((option) => `${option.label}${option.default === true ? "*" : ""}`);
          lines.push(
            `${head}[${SELECT_NAMES[component.type] ?? "Select"}${placeholder === undefined ? "" : ` "${placeholder}"`}]${options.length > 0 ? ` ${options.join(" / ")}` : ""}`,
          );
          break;
        }
        case 1:
          lines.push(`${head}[ActionRow]`);
          write(childrenOf(component), depth + 1);
          break;
        case 9:
          lines.push(`${head}[Section]`);
          write(Array.isArray(component.components) ? component.components : [], depth + 1);
          write(
            component.accessory === undefined ? [] : [component.accessory],
            depth + 1,
            "accessory: ",
          );
          break;
        case 17:
          lines.push(`${head}[Container]`);
          write(childrenOf(component), depth + 1);
          break;
        case 24:
          lines.push(`${head}[Collapsible]`);
          for (const item of groupedOf(component.items)) {
            lines.push(`${indent}  ${item.label ?? ""}`);
            write(item.components, depth + 2);
          }
          break;
        case 25:
          lines.push(`${head}[OverflowMenu]`);
          for (const group of groupedOf(component.groups)) {
            if (group.label !== undefined) lines.push(`${indent}  ${group.label}`);
            for (const item of group.components) {
              if (!isComponent(item)) continue;
              const style = MENU_ITEM_STYLES[typeof item.style === "number" ? item.style : 1];
              const disabled = item.disabled === true ? " disabled" : "";
              lines.push(
                `${indent}  ${group.label === undefined ? "" : "  "}[MenuItem ${style}${disabled}] ${stringOf(item, "label") ?? ""}`,
              );
            }
          }
          break;
        case 14:
          lines.push(`${head}[Separator]`);
          break;
        case 11:
          lines.push(`${head}[Thumbnail ${mediaUrl(component.media)}]`);
          break;
        case 12: {
          const items = Array.isArray(component.items) ? component.items : [];
          lines.push(`${head}[MediaGallery ${items.length} 件]`);
          break;
        }
        case 13:
          lines.push(`${head}[File ${mediaUrl(component.file)}]`);
          break;
        default:
          lines.push(`${head}[type ${component.type}]`);
      }
    }
  };
  write(components, 0);
  return lines.join("\n");
};

/**
 * メディアの JSON から URL を取り出す。
 */
const mediaUrl = (media: unknown): string =>
  typeof media === "object" && media !== null && "url" in media && typeof media.url === "string"
    ? media.url
    : "";

/**
 * 添付ファイルの一覧を、読みやすいテキストにする。
 */
export const formatFiles = (files: readonly MessageFile[]): string =>
  [
    "[添付ファイル]",
    ...files.map(
      (file) => `  ${file.name}${file.description === undefined ? "" : ` (${file.description})`}`,
    ),
  ].join("\n");

/**
 * modal の構造を、読みやすいテキストにする。
 */
export const formatModal = (modal: APIModalInteractionResponseCallbackData): string => {
  const lines = [`[Modal] ${modal.title}`];
  for (const component of modal.components) {
    if (component.type === 10) lines.push(`  ${component.content}`);
    if (component.type === 18) {
      lines.push(`  ${component.label}: [${component.component.custom_id}]`);
    }
  }
  return lines.join("\n");
};
