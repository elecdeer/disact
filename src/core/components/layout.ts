import type {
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
  RoleSelectHost,
  StringSelectHost,
  UserSelectHost,
} from "./interactive.ts";
import { Raw } from "./raw.ts";

const MAX_BUTTONS_IN_ROW = 5;
const MAX_SECTION_TEXTS = 3;
const MAX_ACCENT_COLOR = 0xffffff;

export interface ActionRowProps {
  /** Button（最大 5 個）か、セレクトメニュー 1 つ */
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
        StringSelectHost,
        UserSelectHost,
        RoleSelectHost,
        MentionableSelectHost,
        ChannelSelectHost,
        Raw,
      ],
      { min: 1, max: MAX_BUTTONS_IN_ROW },
    );
    const hasSelect = components.some((component) => component.type !== 2);
    if (hasSelect && components.length > 1) {
      context.fail(node, "セレクトメニューを置いた ActionRow には、他の要素を置けません");
    }
    return { type: 1, components };
  },
});

export interface SectionProps {
  /** TextDisplay 要素（1〜3 個） */
  readonly children?: DisactNode;
  /** 右側に添える Button か Thumbnail */
  readonly accessory: DisactElement;
}

/**
 * テキストの横に Button や Thumbnail を添えるレイアウト。
 */
export const Section = createHost<SectionProps, APISectionComponent>({
  name: "Section",
  slots: ["accessory"],
  serialize(node, context) {
    return {
      type: 9,
      components: context.children(node, [TextDisplay], { min: 1, max: MAX_SECTION_TEXTS }),
      accessory: context.slot(node, "accessory", [Button, Thumbnail]),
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
        [ActionRow, TextDisplay, Section, MediaGallery, Separator, File, Raw],
        { min: 1 },
      ),
    };
  },
});
