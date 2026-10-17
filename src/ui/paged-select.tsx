import { ActionRow } from "../core/components/layout.ts";
import { Button, Option, StringSelect } from "../core/components/interactive.ts";
import type { HandlerResult } from "../core/components/types.ts";
import type { DisactNode } from "../core/element.ts";
import type { ComponentEvent } from "../core/event.ts";
import { useState } from "../core/hooks.ts";

const MAX_PAGE_SIZE = 25;

interface PagedSelectDisplayProps<T> {
  /** 選択肢の value にする文字列（最大 100 文字） */
  readonly getValue: (item: T) => string;
  /** 選択肢のラベル（最大 100 文字） */
  readonly getLabel: (item: T) => string;
  /** 選択肢の説明（最大 100 文字） */
  readonly getDescription?: (item: T) => string | undefined;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  /** ページ送りのボタンのラベル。省略時は ◀ と ▶ */
  readonly prevLabel?: string;
  readonly nextLabel?: string;
}

interface PagedSelectBaseProps<T> extends PagedSelectDisplayProps<T> {
  /** 選択中の value。指定した value の選択肢が選択状態で表示される */
  readonly value?: readonly string[];
  /** 表示中のページで選ばれた項目を受け取る */
  readonly onSelect?: (items: readonly T[], event: ComponentEvent) => HandlerResult;
  /** 1 ページで選べる最大数。省略時は 1 */
  readonly maxValues?: number;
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
  const view = usePages(props.items, props.pageSize);
  const byValue = new Map(view.items.map((item) => [props.getValue(item), item]));

  return renderPage(props, view, {
    placeholder: withPageLabel(props.placeholder, view.pageLabel),
    value: props.value,
    minValues: undefined,
    maxValues: Math.min(props.maxValues ?? 1, Math.max(view.items.length, 1)),
    disabled: false,
    onSelect: (values, event) =>
      props.onSelect?.(
        values.flatMap((value) => {
          const item = byValue.get(value);
          return item === undefined ? [] : [item];
        }),
        event,
      ),
  });
};

export interface PagedMultiSelectProps<T> extends PagedSelectDisplayProps<T> {
  readonly items: readonly T[];
  /** 1 ページの選択肢の数（1〜25）。省略時は 25 */
  readonly pageSize?: number;
  /** すべてのページを通して選択中の value */
  readonly value: readonly string[];
  /**
   * 選択が変わったときに、すべてのページを通した選択中の value を受け取る。
   * 残した value は value の順のまま、新しく選ばれた value は後ろに足す
   */
  readonly onChange: (values: readonly string[], event: ComponentEvent) => HandlerResult;
  /** すべてのページを通して選べる最大数。省略時は上限なし */
  readonly maxValues?: number;
  /** 選択をすべて外すボタンのラベル。後ろに選択数が付く。省略時は「選択を解除」 */
  readonly clearLabel?: string;
}

/**
 * ページをまたいで複数の項目を選べるセレクトメニュー。
 * Discord のセレクトメニューは表示中の選択肢の選択しか返さないため、ほかのページの選択と合わせて onChange に渡す。
 * ActionRow を 2 つ（選択肢が 1 ページに収まる場合は 1 つ）描画するので、ActionRow の外に置く。
 * 選択中の value は view の state などに保存することになるため、value が長いと custom_id に収まらない点に注意する
 */
export const PagedMultiSelect = <T,>(props: PagedMultiSelectProps<T>): DisactNode => {
  const view = usePages(props.items, props.pageSize);
  const pageValues = new Set(view.items.map((item) => props.getValue(item)));
  const outside = props.value.filter((value) => !pageValues.has(value));
  const onPage = props.value.filter((value) => pageValues.has(value));
  // ほかのページでの選択を除いた残りの枠だけを、このページで選べるようにする。
  // value が maxValues を超えて渡された場合でも、選択中の項目は表示できるようにする
  const remaining = (props.maxValues ?? Number.POSITIVE_INFINITY) - outside.length;
  const pageMax = Math.max(onPage.length, Math.min(view.items.length, remaining));
  const count = props.value.length;
  const label = count === 0 ? view.pageLabel : `${view.pageLabel}・${count} 件選択中`;

  return renderPage(
    props,
    view,
    {
      placeholder: withPageLabel(props.placeholder, label),
      value: props.value,
      minValues: 0,
      // Discord は max_values に 1 以上を求めるので、選べる枠が無い場合は無効にして 1 にする
      maxValues: Math.max(pageMax, 1),
      disabled: pageMax === 0,
      onSelect: (values, event) => {
        const selected = new Set(values);
        const kept = props.value.filter((value) => !pageValues.has(value) || selected.has(value));
        const keptSet = new Set(kept);
        const added = view.items
          .map((item) => props.getValue(item))
          .filter((value) => selected.has(value) && !keptSet.has(value));
        return props.onChange([...kept, ...added], event);
      },
    },
    <Button
      disabled={props.disabled === true || count === 0}
      onClick={(event) => props.onChange([], event)}
    >
      {`${props.clearLabel ?? "選択を解除"}（${count}）`}
    </Button>,
  );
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
  const items = loaded.items.slice(0, MAX_PAGE_SIZE);
  const byValue = new Map(items.map((item) => [props.getValue(item), item]));
  const view: PageView<T> = {
    items,
    pageLabel: `${page + 1}`,
    hasPrev: page > 0,
    hasNext: loaded.hasNext,
    onPrev: () => setPage(page - 1),
    onNext: () => setPage(page + 1),
  };

  return renderPage(props, view, {
    placeholder: withPageLabel(props.placeholder, view.pageLabel),
    value: props.value,
    minValues: undefined,
    maxValues: Math.min(props.maxValues ?? 1, Math.max(items.length, 1)),
    disabled: false,
    onSelect: (values, event) =>
      props.onSelect?.(
        values.flatMap((value) => {
          const item = byValue.get(value);
          return item === undefined ? [] : [item];
        }),
        event,
      ),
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

/** コンポーネントごとに異なる、セレクトメニューの設定 */
interface SelectConfig {
  readonly placeholder: string;
  readonly value: readonly string[] | undefined;
  readonly minValues: number | undefined;
  readonly maxValues: number;
  /** props.disabled とは別に、セレクトメニューだけを無効にする */
  readonly disabled: boolean;
  readonly onSelect: (values: readonly string[], event: ComponentEvent) => HandlerResult;
}

/**
 * 表示中のページを state に持ち、items からそのページの項目を切り出す。
 */
const usePages = <T,>(allItems: readonly T[], pageSize: number | undefined): PageView<T> => {
  const size = Math.min(Math.max(pageSize ?? MAX_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(allItems.length / size));
  // 項目が減って今のページが無くなった場合は最後のページを表示する
  const current = Math.min(page, pageCount - 1);
  return {
    items: allItems.slice(current * size, (current + 1) * size),
    pageLabel: `${current + 1}/${pageCount}`,
    hasPrev: current > 0,
    hasNext: current < pageCount - 1,
    onPrev: () => setPage(current - 1),
    onNext: () => setPage(current + 1),
  };
};

/**
 * placeholder の後ろにページの表示を付ける。placeholder が無ければページの表示だけにする。
 */
const withPageLabel = (placeholder: string | undefined, label: string): string =>
  placeholder === undefined ? label : `${placeholder}（${label}）`;

/**
 * 1 ページ分のセレクトメニューとページ送りのボタンを描画する。
 * extraButton はページ送りのボタンの後ろに並べる
 */
const renderPage = <T,>(
  props: PagedSelectDisplayProps<T>,
  view: PageView<T>,
  select: SelectConfig,
  extraButton?: DisactNode,
): DisactNode => {
  const paged = view.hasPrev || view.hasNext;

  return (
    <>
      <ActionRow>
        <StringSelect
          placeholder={select.placeholder}
          minValues={select.minValues}
          maxValues={select.maxValues}
          disabled={props.disabled === true || select.disabled || view.items.length === 0}
          value={select.value}
          onSelect={select.onSelect}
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
          {extraButton}
        </ActionRow>
      )}
    </>
  );
};
