import type {
  APICollapsibleComponent,
  APICollapsibleItem,
  APIActionRowComponent,
  APIComponentInMessageActionRow,
  APIContainerComponent,
  APISectionComponent,
} from "discord-api-types/v10";
import type { DisactElement, DisactNode } from "../element.ts";
import { createHost } from "../host.ts";
import { File, MediaGallery, Separator, TextDisplay, Thumbnail } from "./content.ts";
import {
  Button,
  ChannelSelectHost,
  MentionableSelectHost,
  OverflowMenu,
  RoleSelectHost,
  StringSelectHost,
  UserSelectHost,
} from "./interactive.ts";
import { Raw } from "./raw.ts";
import { checkMaxLength } from "./validate.ts";

const MAX_BUTTONS_IN_ROW = 5;
const MAX_SECTION_TEXTS = 3;
const MAX_ACCENT_COLOR = 0xffffff;
const MAX_COLLAPSIBLE_ITEMS = 10;
const MAX_COLLAPSIBLE_TEXT = 100;

export interface ActionRowProps {
  /** Button と OverflowMenu（合わせて最大 5 個）か、セレクトメニュー 1 つ */
  readonly children?: DisactNode;
}

/**
 * ボタンやセレクトメニューを横に並べる行。
 */
export const ActionRow = createHost<
  ActionRowProps,
  APIActionRowComponent<APIComponentInMessageActionRow>
>({
  name: "ActionRow",
  serialize(node, context) {
    const components = context.children(
      node,
      [
        Button,
        OverflowMenu,
        StringSelectHost,
        UserSelectHost,
        RoleSelectHost,
        MentionableSelectHost,
        ChannelSelectHost,
        Raw,
      ],
      { min: 1, max: MAX_BUTTONS_IN_ROW },
    );
    const hasSelect = components.some((component) => component.type !== 2 && component.type !== 25);
    if (hasSelect && components.length > 1) {
      context.fail(node, "セレクトメニューを置いた ActionRow には、他の要素を置けません");
    }
    return { type: 1, components };
  },
});

export interface SectionProps {
  /** TextDisplay 要素（1〜3 個） */
  readonly children?: DisactNode;
  /** 右側に添える Button・OverflowMenu・Thumbnail のどれか */
  readonly accessory: DisactElement;
}

/**
 * テキストの横に Button・OverflowMenu・Thumbnail を添えるレイアウト。
 */
export const Section = createHost<SectionProps, APISectionComponent>({
  name: "Section",
  slots: ["accessory"],
  serialize(node, context) {
    return {
      type: 9,
      components: context.children(node, [TextDisplay], { min: 1, max: MAX_SECTION_TEXTS }),
      accessory: context.slot(node, "accessory", [Button, OverflowMenu, Thumbnail]),
    };
  },
});

export interface CollapsibleItemProps {
  /** 項目の見出し（1〜100 文字、Markdown は使えない） */
  readonly label: string;
  /** 見出しの下に出す説明（1〜100 文字、Markdown は使えない） */
  readonly description?: string;
  /** 最初から開いておくか。省略時は false */
  readonly expanded?: boolean;
  /** 開いたときに表示する要素 */
  readonly children?: DisactNode;
}

/**
 * Collapsible の項目。見出しを押すと中身を開閉できる。
 */
export const CollapsibleItem = createHost<CollapsibleItemProps, APICollapsibleItem>({
  name: "CollapsibleItem",
  serialize(node, context) {
    const { props } = node;
    if (props.label === "") context.fail(node, "label は 1 文字以上です");
    if (props.description === "") context.fail(node, "description は 1 文字以上です");
    checkMaxLength(context, node, "label", props.label, MAX_COLLAPSIBLE_TEXT);
    checkMaxLength(context, node, "description", props.description, MAX_COLLAPSIBLE_TEXT);
    return {
      label: props.label,
      description: props.description,
      expanded: props.expanded,
      components: context.children(
        node,
        [ActionRow, TextDisplay, Section, MediaGallery, Separator, File, Raw],
        { min: 1 },
      ),
    };
  },
});

export interface CollapsibleProps {
  /** CollapsibleItem 要素（1〜10 個） */
  readonly children?: DisactNode;
}

/**
 * 開閉できる項目を並べるレイアウト。開閉はユーザーの手元だけで起き、interaction は届かない。
 * メッセージの直下か Container の中に置く。
 */
export const Collapsible = createHost<CollapsibleProps, APICollapsibleComponent>({
  name: "Collapsible",
  serialize(node, context) {
    return {
      type: 24,
      items: context.children(node, [CollapsibleItem], { min: 1, max: MAX_COLLAPSIBLE_ITEMS }),
    };
  },
});

export interface ContainerProps {
  /** 左端のアクセントカラー（0x000000〜0xFFFFFF） */
  readonly accentColor?: number | null;
  readonly spoiler?: boolean;
  readonly children?: DisactNode;
}

/**
 * 子の要素を枠で囲んでまとめる。
 */
export const Container = createHost<ContainerProps, APIContainerComponent>({
  name: "Container",
  serialize(node, context) {
    const { props } = node;
    const color = props.accentColor;
    if (
      color !== undefined &&
      color !== null &&
      (!Number.isInteger(color) || color < 0 || color > MAX_ACCENT_COLOR)
    ) {
      context.fail(node, `accentColor は 0x000000〜0xFFFFFF の整数です（${color}）`);
    }
    return {
      type: 17,
      accent_color: color,
      spoiler: props.spoiler,
      components: context.children(
        node,
        [ActionRow, TextDisplay, Section, MediaGallery, Separator, File, Collapsible, Raw],
        { min: 1 },
      ),
    };
  },
});
