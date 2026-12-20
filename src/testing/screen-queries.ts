import {
  type ButtonInfo,
  collectContents,
  type MatchOptions,
  matchesText,
  type MenuItemInfo,
  type SelectInfo,
  type TextMatcher,
} from "./queries.ts";

export interface FindOptions extends MatchOptions {
  /** 待つ最長の時間（ミリ秒）。省略時は 1000 */
  readonly timeout?: number;
}

/** クエリを作るのに使う、画面ごとの補助 */
export interface QueryContext {
  /** 見つかるまで待つ。見つからないまま時間が過ぎたら、what を含む例外にする */
  readonly waitFor: <T>(
    query: () => T | undefined,
    what: string,
    options?: FindOptions,
  ) => Promise<T>;
  /** 見つからなかったときの例外を作る */
  readonly notFound: (what: string) => Error;
  /** 1 つを探すクエリが、複数に一致したときの例外を作る */
  readonly ambiguous: (what: string, count: number) => Error;
}

/**
 * 照合で探す部品のクエリ。名前の付け方と、一致した数による挙動は Testing Library に合わせる。
 * 1 つを返すもの（get / query / find）は、複数に一致したら例外にする
 */
interface QuerySet<T, M> {
  /** 照合に一致するものを返す。無いか、複数あれば例外 */
  readonly get: (matcher: M, options?: MatchOptions) => T;
  /** 照合に一致するものをすべて返す。無ければ例外 */
  readonly getAll: (matcher: M, options?: MatchOptions) => T[];
  /** 照合に一致するものを返す。無ければ undefined、複数あれば例外 */
  readonly query: (matcher: M, options?: MatchOptions) => T | undefined;
  /** 照合に一致するものをすべて返す。無ければ空の配列 */
  readonly queryAll: (matcher: M, options?: MatchOptions) => T[];
  /** 照合に一致するものが表示されるまで待つ。複数あれば例外 */
  readonly find: (matcher: M, options?: FindOptions) => Promise<T>;
  /** 照合に一致するものが 1 つ以上表示されるまで待ち、すべて返す */
  readonly findAll: (matcher: M, options?: FindOptions) => Promise<T[]>;
}

/** 表示中のメッセージから部品を探す */
export interface Queries {
  /** 照合に一致する TextDisplay の本文 */
  readonly getByText: (matcher: TextMatcher, options?: MatchOptions) => string;
  readonly getAllByText: (matcher: TextMatcher, options?: MatchOptions) => string[];
  readonly queryByText: (matcher: TextMatcher, options?: MatchOptions) => string | undefined;
  readonly queryAllByText: (matcher: TextMatcher, options?: MatchOptions) => string[];
  /** 照合に一致する TextDisplay が表示されるまで待つ（Suspense の差し替えなど） */
  readonly findByText: (matcher: TextMatcher, options?: FindOptions) => Promise<string>;
  readonly findAllByText: (matcher: TextMatcher, options?: FindOptions) => Promise<string[]>;

  /** ラベルが照合に一致するボタン */
  readonly getButton: (label: TextMatcher, options?: MatchOptions) => ButtonInfo;
  readonly getAllButtons: (label: TextMatcher, options?: MatchOptions) => ButtonInfo[];
  readonly queryButton: (label: TextMatcher, options?: MatchOptions) => ButtonInfo | undefined;
  readonly queryAllButtons: (label: TextMatcher, options?: MatchOptions) => ButtonInfo[];
  readonly findButton: (label: TextMatcher, options?: FindOptions) => Promise<ButtonInfo>;
  readonly findAllButtons: (label: TextMatcher, options?: FindOptions) => Promise<ButtonInfo[]>;

  /** ラベルが照合に一致する OverflowMenu の項目。user.click に渡して押す */
  readonly getMenuItem: (label: TextMatcher, options?: MatchOptions) => MenuItemInfo;
  readonly getAllMenuItems: (label: TextMatcher, options?: MatchOptions) => MenuItemInfo[];
  readonly queryMenuItem: (label: TextMatcher, options?: MatchOptions) => MenuItemInfo | undefined;
  readonly queryAllMenuItems: (label: TextMatcher, options?: MatchOptions) => MenuItemInfo[];
  readonly findMenuItem: (label: TextMatcher, options?: FindOptions) => Promise<MenuItemInfo>;
  readonly findAllMenuItems: (label: TextMatcher, options?: FindOptions) => Promise<MenuItemInfo[]>;

  /** placeholder が照合に一致する（省略時はすべての）セレクトメニュー */
  readonly getSelect: (placeholder?: TextMatcher, options?: MatchOptions) => SelectInfo;
  readonly getAllSelects: (placeholder?: TextMatcher, options?: MatchOptions) => SelectInfo[];
  readonly querySelect: (
    placeholder?: TextMatcher,
    options?: MatchOptions,
  ) => SelectInfo | undefined;
  readonly queryAllSelects: (placeholder?: TextMatcher, options?: MatchOptions) => SelectInfo[];
  readonly findSelect: (placeholder?: TextMatcher, options?: FindOptions) => Promise<SelectInfo>;
  readonly findAllSelects: (
    placeholder?: TextMatcher,
    options?: FindOptions,
  ) => Promise<SelectInfo[]>;
}

/**
 * 照合で探す部品の、get / getAll / query / queryAll / find / findAll を作る。
 */
const createQuerySet = <T, M extends TextMatcher | undefined>(
  context: QueryContext,
  collect: (matcher: M, options: MatchOptions) => T[],
  describe: (matcher: M) => string,
): QuerySet<T, M> => {
  const queryAll = (matcher: M, options: MatchOptions = {}): T[] => collect(matcher, options);
  const query = (matcher: M, options: MatchOptions = {}): T | undefined => {
    const found = collect(matcher, options);
    if (found.length > 1) {
      throw context.ambiguous(describe(matcher), found.length);
    }
    return found[0];
  };
  const nonEmpty = (matcher: M, options: MatchOptions = {}): T[] | undefined => {
    const found = collect(matcher, options);
    return found.length > 0 ? found : undefined;
  };
  return {
    get: (matcher, options) =>
      query(matcher, options) ?? throwError(context.notFound(describe(matcher))),
    getAll: (matcher, options) =>
      nonEmpty(matcher, options) ?? throwError(context.notFound(describe(matcher))),
    query,
    queryAll,
    find: (matcher, options) =>
      context.waitFor(() => query(matcher, options), describe(matcher), options),
    findAll: (matcher, options) =>
      context.waitFor(() => nonEmpty(matcher, options), describe(matcher), options),
  };
};

/**
 * 部品を探すクエリを作る。components は呼ばれるたびに、その時点の表示中の部品を返す。
 */
export const createQueries = (
  components: () => readonly unknown[],
  context: QueryContext,
): Queries => {
  const contents = () => collectContents(components());
  const label = (what: string, matcher: TextMatcher | undefined) =>
    matcher === undefined ? `${what} ` : `${what} ${String(matcher)} `;

  const texts = createQuerySet(
    context,
    (matcher: TextMatcher, options) =>
      contents().texts.filter((text) => matchesText(text, matcher, options)),
    (matcher) => label("テキスト", matcher),
  );
  const buttons = createQuerySet(
    context,
    (matcher: TextMatcher, options) =>
      contents().buttons.filter((button) => matchesText(button.label ?? "", matcher, options)),
    (matcher) => label("ボタン", matcher),
  );
  const menuItems = createQuerySet(
    context,
    (matcher: TextMatcher, options) =>
      contents().menuItems.filter((item) => matchesText(item.label, matcher, options)),
    (matcher) => label("メニューの項目", matcher),
  );
  const selects = createQuerySet(
    context,
    (matcher: TextMatcher | undefined, options) =>
      contents().selects.filter(
        (select) =>
          matcher === undefined || matchesText(select.placeholder ?? "", matcher, options),
      ),
    (matcher) => label("セレクトメニュー", matcher),
  );

  return {
    getByText: texts.get,
    getAllByText: texts.getAll,
    queryByText: texts.query,
    queryAllByText: texts.queryAll,
    findByText: texts.find,
    findAllByText: texts.findAll,
    getButton: buttons.get,
    getAllButtons: buttons.getAll,
    queryButton: buttons.query,
    queryAllButtons: buttons.queryAll,
    findButton: buttons.find,
    findAllButtons: buttons.findAll,
    getMenuItem: menuItems.get,
    getAllMenuItems: menuItems.getAll,
    queryMenuItem: menuItems.query,
    queryAllMenuItems: menuItems.queryAll,
    findMenuItem: menuItems.find,
    findAllMenuItems: menuItems.findAll,
    getSelect: selects.get,
    getAllSelects: selects.getAll,
    querySelect: selects.query,
    queryAllSelects: selects.queryAll,
    findSelect: selects.find,
    findAllSelects: selects.findAll,
  };
};

/**
 * 式の中で例外を投げる。
 */
const throwError = (error: Error): never => {
  throw error;
};
