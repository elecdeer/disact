import {
  type ButtonInfo,
  collectContents,
  matchesText,
  type MenuItemInfo,
  type SelectInfo,
  type TextMatcher,
} from "./queries.ts";

export interface FindOptions {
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
}

/** 照合で探す部品のクエリ。名前の付け方は Testing Library に合わせる */
interface QuerySet<T, M> {
  /** 照合に一致する最初のものを返す。無ければ例外 */
  readonly get: (matcher: M) => T;
  /** 照合に一致するものをすべて返す。無ければ例外 */
  readonly getAll: (matcher: M) => T[];
  /** 照合に一致する最初のものを返す。無ければ undefined */
  readonly query: (matcher: M) => T | undefined;
  /** 照合に一致するものをすべて返す。無ければ空の配列 */
  readonly queryAll: (matcher: M) => T[];
  /** 照合に一致するものが表示されるまで待つ */
  readonly find: (matcher: M, options?: FindOptions) => Promise<T>;
  /** 照合に一致するものが 1 つ以上表示されるまで待ち、すべて返す */
  readonly findAll: (matcher: M, options?: FindOptions) => Promise<T[]>;
}

/** 表示中のメッセージから部品を探す */
export interface Queries {
  /** 照合に一致する TextDisplay の本文 */
  readonly getByText: (matcher: TextMatcher) => string;
  readonly getAllByText: (matcher: TextMatcher) => string[];
  readonly queryByText: (matcher: TextMatcher) => string | undefined;
  readonly queryAllByText: (matcher: TextMatcher) => string[];
  /** 照合に一致する TextDisplay が表示されるまで待つ（Suspense の差し替えなど） */
  readonly findByText: (matcher: TextMatcher, options?: FindOptions) => Promise<string>;
  readonly findAllByText: (matcher: TextMatcher, options?: FindOptions) => Promise<string[]>;

  /** ラベルが照合に一致するボタン */
  readonly getButton: (label: TextMatcher) => ButtonInfo;
  readonly getAllButtons: (label: TextMatcher) => ButtonInfo[];
  readonly queryButton: (label: TextMatcher) => ButtonInfo | undefined;
  readonly queryAllButtons: (label: TextMatcher) => ButtonInfo[];
  readonly findButton: (label: TextMatcher, options?: FindOptions) => Promise<ButtonInfo>;
  readonly findAllButtons: (label: TextMatcher, options?: FindOptions) => Promise<ButtonInfo[]>;

  /** ラベルが照合に一致する OverflowMenu の項目。user.click に渡して押す */
  readonly getMenuItem: (label: TextMatcher) => MenuItemInfo;
  readonly getAllMenuItems: (label: TextMatcher) => MenuItemInfo[];
  readonly queryMenuItem: (label: TextMatcher) => MenuItemInfo | undefined;
  readonly queryAllMenuItems: (label: TextMatcher) => MenuItemInfo[];
  readonly findMenuItem: (label: TextMatcher, options?: FindOptions) => Promise<MenuItemInfo>;
  readonly findAllMenuItems: (label: TextMatcher, options?: FindOptions) => Promise<MenuItemInfo[]>;

  /** placeholder が照合に一致する（省略時はすべての）セレクトメニュー */
  readonly getSelect: (placeholder?: TextMatcher) => SelectInfo;
  readonly getAllSelects: (placeholder?: TextMatcher) => SelectInfo[];
  readonly querySelect: (placeholder?: TextMatcher) => SelectInfo | undefined;
  readonly queryAllSelects: (placeholder?: TextMatcher) => SelectInfo[];
  readonly findSelect: (placeholder?: TextMatcher, options?: FindOptions) => Promise<SelectInfo>;
  readonly findAllSelects: (
    placeholder?: TextMatcher,
    options?: FindOptions,
  ) => Promise<SelectInfo[]>;
}

/**
 * 照合が省略されていれば一致とみなし、指定されていればどれかの文字列と照合する。
 */
const matchesAny = (names: readonly string[], matcher: TextMatcher | undefined): boolean =>
  matcher === undefined || names.some((name) => matchesText(name, matcher));

/**
 * 照合で探す部品の、get / getAll / query / queryAll / find / findAll を作る。
 */
const createQuerySet = <T, M extends TextMatcher | undefined>(
  context: QueryContext,
  collect: (matcher: M) => T[],
  describe: (matcher: M) => string,
): QuerySet<T, M> => {
  const queryAll = (matcher: M): T[] => collect(matcher);
  const query = (matcher: M): T | undefined => collect(matcher)[0];
  const nonEmpty = (matcher: M): T[] | undefined => {
    const found = collect(matcher);
    return found.length > 0 ? found : undefined;
  };
  return {
    get: (matcher) => query(matcher) ?? throwError(context.notFound(describe(matcher))),
    getAll: (matcher) => nonEmpty(matcher) ?? throwError(context.notFound(describe(matcher))),
    query,
    queryAll,
    find: (matcher, options) => context.waitFor(() => query(matcher), describe(matcher), options),
    findAll: (matcher, options) =>
      context.waitFor(() => nonEmpty(matcher), describe(matcher), options),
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
    (matcher: TextMatcher) => contents().texts.filter((text) => matchesText(text, matcher)),
    (matcher) => label("テキスト", matcher),
  );
  const buttons = createQuerySet(
    context,
    (matcher: TextMatcher) =>
      contents().buttons.filter((button) => matchesText(button.label ?? "", matcher)),
    (matcher) => label("ボタン", matcher),
  );
  const menuItems = createQuerySet(
    context,
    (matcher: TextMatcher) =>
      contents().menuItems.filter((item) => matchesText(item.label, matcher)),
    (matcher) => label("メニューの項目", matcher),
  );
  const selects = createQuerySet(
    context,
    (matcher: TextMatcher | undefined) =>
      contents().selects.filter((select) =>
        matchesAny(select.placeholder === undefined ? [] : [select.placeholder], matcher),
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
