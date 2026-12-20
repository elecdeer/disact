import type {
  APIFileComponent,
  APIMediaGalleryComponent,
  APIMediaGalleryItem,
  APISeparatorComponent,
  APITextDisplayComponent,
  APIThumbnailComponent,
} from "discord-api-types/v10";
import type { DisactNode } from "../element.ts";
import { createHost } from "../host.ts";
import type { MarkdownChildren } from "./types.ts";
import { checkMaxLength } from "./validate.ts";

const MAX_MEDIA_DESCRIPTION = 1024;
const MAX_GALLERY_ITEMS = 10;

export interface TextDisplayProps {
  /** 本文。通常の文字列はエスケープされ、mdText`...` で書いた部分は Markdown として解釈される */
  readonly children?: MarkdownChildren;
}

/**
 * Markdown のテキスト。
 */
export const TextDisplay = createHost<TextDisplayProps, APITextDisplayComponent>({
  name: "TextDisplay",
  serialize(node, context) {
    const content = context.markdown(node);
    if (content === "") context.fail(node, "本文が空です");
    return { type: 10, content };
  },
});

interface MediaProps {
  /** 画像の URL か `attachment://<ファイル名>` */
  readonly url: string;
  /** 代替テキスト */
  readonly description?: string;
  readonly spoiler?: boolean;
}

/**
 * Thumbnail の大きさ。"Responsive" の付くものは、表示幅が狭いとき（モバイルなど）に一段小さく表示される
 */
export type ThumbnailSize = "largeResponsive" | "large" | "mediumResponsive" | "medium" | "small";

const THUMBNAIL_SIZES = {
  largeResponsive: 0,
  large: 1,
  mediumResponsive: 2,
  medium: 3,
  small: 4,
} as const satisfies Record<ThumbnailSize, number>;

export interface ThumbnailProps extends MediaProps {
  /** 大きさ。省略時は Discord の既定（"largeResponsive"） */
  readonly size?: ThumbnailSize;
}

/**
 * 小さな画像。Section の accessory に置く。
 */
export const Thumbnail = createHost<ThumbnailProps, APIThumbnailComponent>({
  name: "Thumbnail",
  serialize(node, context) {
    const { props } = node;
    checkMaxLength(context, node, "description", props.description, MAX_MEDIA_DESCRIPTION);
    return {
      type: 11,
      media: { url: props.url },
      description: props.description,
      spoiler: props.spoiler,
      size: props.size === undefined ? undefined : THUMBNAIL_SIZES[props.size],
    };
  },
});

export type MediaGalleryItemProps = MediaProps;

/**
 * MediaGallery に並べる画像や動画。
 */
export const MediaGalleryItem = createHost<MediaGalleryItemProps, APIMediaGalleryItem>({
  name: "MediaGalleryItem",
  serialize(node, context) {
    const { props } = node;
    checkMaxLength(context, node, "description", props.description, MAX_MEDIA_DESCRIPTION);
    return { media: { url: props.url }, description: props.description, spoiler: props.spoiler };
  },
});

export interface MediaGalleryProps {
  /** MediaGalleryItem 要素（1〜10 個） */
  readonly children?: DisactNode;
}

/**
 * 画像や動画のギャラリー。
 */
export const MediaGallery = createHost<MediaGalleryProps, APIMediaGalleryComponent>({
  name: "MediaGallery",
  serialize(node, context) {
    return {
      type: 12,
      items: context.children(node, [MediaGalleryItem], { min: 1, max: MAX_GALLERY_ITEMS }),
    };
  },
});

export interface FileProps {
  /** 添付ファイルの参照。`attachment://<ファイル名>` の形式のみ */
  readonly url: `attachment://${string}`;
  readonly spoiler?: boolean;
}

/**
 * 添付ファイルの表示。
 */
export const File = createHost<FileProps, APIFileComponent>({
  name: "File",
  serialize(node, context) {
    const { props } = node;
    if (!props.url.startsWith("attachment://")) {
      context.fail(node, "url は attachment://<ファイル名> の形式で指定してください");
    }
    return { type: 13, file: { url: props.url }, spoiler: props.spoiler };
  },
});

export interface SeparatorProps {
  /** 区切り線を表示するか。省略時は true */
  readonly divider?: boolean;
  /** 余白の大きさ。省略時は "small" */
  readonly spacing?: "small" | "large";
}

/**
 * 余白と区切り線。
 */
export const Separator = createHost<SeparatorProps, APISeparatorComponent>({
  name: "Separator",
  serialize(node) {
    const { props } = node;
    return {
      type: 14,
      divider: props.divider,
      spacing: props.spacing === undefined ? undefined : props.spacing === "large" ? 2 : 1,
    };
  },
});
