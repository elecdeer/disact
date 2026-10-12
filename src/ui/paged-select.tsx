import { ActionRow } from "../core/components/layout.ts";
import { Button, Option, StringSelect } from "../core/components/interactive.ts";
import type { HandlerResult } from "../core/components/types.ts";
import type { DisactNode } from "../core/element.ts";
import type { ComponentEvent } from "../core/event.ts";
import { useState } from "../core/hooks.ts";

const MAX_PAGE_SIZE = 25;

interface PagedSelectBaseProps<T> {
  /** 選択肢の value にする文字列（最大 100 文字） */
  readonly getValue: (item: T) => string;
  /** 選択肢のラベル（最大 100 文字） */
  readonly getLabel: (item: T) => string;
  /** 選択肢の説明（最大 100 文字） */
  readonly getDescription?: (item: T) => string | undefined;
  /** 選択中の value。指定した value の選択肢が選択状態で表示される */
  readonly value?: readonly string[];
  /** 表示中のページで選ばれた項目を受け取る */
  readonly onSelect?: (items: readonly T[], event: ComponentEvent) => HandlerResult;
  readonly placeholder?: string;
  /** 1 ページで選べる最大数。省略時は 1 */
  readonly maxValues?: number;
  readonly disabled?: boolean;
  /** ページ送りのボタンのラベル。省略時は ◀ と ▶ */
  readonly prevLabel?: string;
  readonly nextLabel?: string;
}

export interface PagedSelectProps<T> extends PagedSelectBaseProps<T> {
  readonly items: readonly T[];
  /** 1 ページの選択肢の数（1〜25）。省略時は 25 */
  readonly pageSize?: number;
}

/**
 * 25 件を超える選択肢を、ページ送りのボタンつきで選べるセレクトメニュー。
 * ActionRow を 2 つ（選択肢が 1 ページに収まる場合は 1 つ）描画するので、ActionRow の外に置く。
 */
export const PagedSelect = <T,>(props: PagedSelectProps<T>): DisactNode => {
  const pageSize = Math.min(Math.max(props.pageSize ?? MAX_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(props.items.length / pageSize));
  // 項目が減って今のページが無くなった場合は最後のページを表示する
  const current = Math.min(page, pageCount - 1);
  const items = props.items.slice(current * pageSize, (current + 1) * pageSize);

  return renderPage(props, {
    items,
    pageLabel: `${current + 1}/${pageCount}`,
    hasPrev: current > 0,
    hasNext: current < pageCount - 1,
    onPrev: () => setPage(current - 1),
    onNext: () => setPage(current + 1),
  });
};

/** 1 ページ分の取得結果 */
export interface LoadedPage<T> {
  readonly items: readonly T[];
  /** 次のページがあるか */
  readonly hasNext: boolean;
}

export interface AsyncPagedSelectProps<T> extends PagedSelectBaseProps<T> {
  /** ページ番号（0 始まり）を受け取り、そのページの項目（最大 25 件）を返す */
  readonly loadPage: (page: number) => Promise<LoadedPage<T>>;
}

/**
 * ページごとに項目を取得するセレクトメニュー。API のページングなどに使う。
 * 描画のたびに表示中のページを取得し直すので、loadPage は同じページに同じ結果を返すようにする。
 */
export const AsyncPagedSelect = async <T,>(
  props: AsyncPagedSelectProps<T>,
): Promise<DisactNode> => {
  const [page, setPage] = useState(0);
  const loaded = await props.loadPage(page);

  return renderPage(props, {
    items: loaded.items.slice(0, MAX_PAGE_SIZE),
    pageLabel: `${page + 1}`,
    hasPrev: page > 0,
    hasNext: loaded.hasNext,
    onPrev: () => setPage(page - 1),
    onNext: () => setPage(page + 1),
  });
};

interface PageView<T> {
  readonly items: readonly T[];
  readonly pageLabel: string;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}

/**
 * 1 ページ分のセレクトメニューとページ送りのボタンを描画する。
 */
const renderPage = <T,>(props: PagedSelectBaseProps<T>, view: PageView<T>): DisactNode => {
  const byValue = new Map(view.items.map((item) => [props.getValue(item), item]));
  const placeholder =
    props.placeholder === undefined ? view.pageLabel : `${props.placeholder}（${view.pageLabel}）`;
  const paged = view.hasPrev || view.hasNext;

  return (
    <>
      <ActionRow>
        <StringSelect
          placeholder={placeholder}
          maxValues={Math.min(props.maxValues ?? 1, Math.max(view.items.length, 1))}
          disabled={props.disabled === true || view.items.length === 0}
          value={props.value}
          onSelect={(values, event) =>
            props.onSelect?.(
              values.flatMap((value) => {
                const item = byValue.get(value);
                return item === undefined ? [] : [item];
              }),
              event,
            )
          }
        >
          {view.items.length === 0 ? (
            <Option value="__empty">選択肢がありません</Option>
          ) : (
            view.items.map((item) => (
              <Option
                key={props.getValue(item)}
                value={props.getValue(item)}
                description={props.getDescription?.(item)}
              >
                {props.getLabel(item)}
              </Option>
            ))
          )}
        </StringSelect>
      </ActionRow>
      {paged && (
        <ActionRow>
          <Button disabled={!view.hasPrev} onClick={view.onPrev}>
            {props.prevLabel ?? "◀"}
          </Button>
          <Button disabled={!view.hasNext} onClick={view.onNext}>
            {props.nextLabel ?? "▶"}
          </Button>
        </ActionRow>
      )}
    </>
  );
};
