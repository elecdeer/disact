# Disact 状態管理設計

## 概要

Disactは短命のランタイム（Cloudflare Workersなど）での動作を前提とした、Discord Bot向けのJSXベースのフレームワークです。
状態管理において、以下の2つのアプローチを提供します：

- **案A: customIdベースの状態管理** - 軽量な状態をcustomIdに埋め込む
- **案B: 外部ストレージベースの状態管理** - 永続化が必要な状態を外部ストレージで管理

## 案A: customIdベースの状態管理

### 基本コンセプト

Message Componentの`customId`（最大100文字）に状態を埋め込むことで、短命ランタイムでも状態を保持します。
Reactのhydrationと同様の仕組みで、Interaction時に状態を復元します。

### useReducer

#### インターフェース

```typescript
function useReducer<T, R extends Reducers<T>>(
  name: string,
  initialValue: T,
  reducers: R,
): [T, Actions<T, R>];

type Reducers<T> = Record<string, (curr: T, ...args: any[]) => T>;

type Actions<T, R extends Reducers<T>> = {
  [K in keyof R]: R[K] extends (curr: T) => T
    ? () => string // 引数なしのreducer
    : R[K] extends (curr: T, ...args: infer Args) => T
      ? (...args: Args) => string // 引数ありのreducer
      : never;
};
```

#### 使用例

```typescript
function Counter() {
  const [count, dispatch] = useReducer("counter", 0, {
    increase: (curr: number) => curr + 1,
    decrease: (curr: number) => curr - 1,
    add: (curr: number, amount: number) => curr + amount,
    reset: () => 0,
  });

  return (
    <>
      <p>Count: {count}</p>
      <actionRow>
        <button customId={dispatch.increase()}>+1</button>
        <button customId={dispatch.decrease()}>-1</button>
        <button customId={dispatch.add(5)}>+5</button>
        <button customId={dispatch.reset()}>Reset</button>
      </actionRow>
    </>
  );
}

// Note: customIdのみを指定する場合、onClickハンドラーは不要
// Interaction時に自動的に状態が更新され、コンポーネントが再レンダリングされる
```

### customIdフォーマット

```
{uniqueId}:{name}:{currentValue}:{nextValue}
```

#### 例

```typescript
dispatch.increase(); // "a7f3k2:counter:5:6"
//                     ^^^^^^ ^^^^^^^ ^ ^
//                     ID     name    現在値 次の値

dispatch.add(3); // "a7f3k2:counter:5:8"
//                 ID: a7f3k2
//                 name: counter
//                 current: 5
//                 next: 5 + 3 = 8
```

#### フォーマットの特徴

- **uniqueId**: レンダリング時に生成されるランダムな一意識別子
  - 同じコンポーネント内で複数のuseReducerを区別
  - 例: `generateRandomId()` → "a7f3k2"

- **name**: useReducerの第1引数で指定された名前

- **currentValue**: ボタンがレンダリングされた時点の値
  - Hydration検証に使用
  - 型に応じたシリアライゼーション

- **nextValue**: reducerを実行した結果の値
  - Interaction時にこの値を採用
  - reducer関数は再実行しない（マイグレーションに強い）

### 一意性の確保

```typescript
function Component() {
  // 各useReducer呼び出しで異なるIDが生成される
  const [count1, dispatch1] = useReducer("counter", 0, reducers); // ID: "a7f3k2"
  const [count2, dispatch2] = useReducer("counter", 0, reducers); // ID: "x9k1p"

  return (
    <>
      <button customId={dispatch1.increase()}>Button 1</button>
      {/* customId: "a7f3k2:counter:0:1" */}

      <button customId={dispatch2.increase()}>Button 2</button>
      {/* customId: "x9k1p:counter:0:1" */}
    </>
  );
}
```

### 値の復元メカニズム

Interaction発生時の処理フロー：

```typescript
async function handleInteraction(session, interaction, element) {
  // 1. Discord側の現在のメッセージを取得（interactionに含まれる）
  const currentMessage = interaction.message;

  // 2. メッセージから全てのcustomIdを抽出
  const customIds = extractCustomIds(currentMessage.components);
  // 例: ["a7f3k2:counter:5:6", "x9k1p:page:2:3"]

  // 3. 全ての現在値をコンテキストにセット
  for (const customId of customIds) {
    const [id, name, curr, next] = parseCustomId(customId);
    context.setReducerValue(`${id}:${name}`, deserialize(curr));
  }
  // "a7f3k2:counter" → 5
  // "x9k1p:page" → 2

  // 4. クリックされたcustomIdの値だけ更新
  const [id, name, curr, next] = parseCustomId(interaction.data.custom_id);
  context.setReducerValue(`${id}:${name}`, deserialize(next));
  // 例: "a7f3k2:counter" → 6

  // 5. 更新された状態でレンダリング（1回のみ）
  const renderResult = runInContext(context, () => render(element));
  // useReducerはコンテキストから値を取得
  // count = 6, page = 2 の状態でレンダリング

  // 6. Hydration検証
  const hydrationResult = validateHydration(currentMessage, renderResult);
  if (!hydrationResult.success) {
    console.warn("Hydration mismatch:", hydrationResult.warnings);
  }

  // 7. 更新されたメッセージをDiscordに送信
  await updateMessage(session, renderResult);
}
```

#### ポイント

- **initialValueは初期値のみ**: 2回目以降のレンダリングでは、コンテキストから値を取得
- **reducer関数は再実行しない**: nextValueを直接採用（マイグレーションに強い）
- **1回のレンダリングで完結**: Discord側のメッセージからすべての状態を復元

### useState

useReducerのシンタックスシュガーとして実装：

```typescript
function useState<T>(name: string, initialValue: T): [T, (next: T) => string] {
  const [value, dispatch] = useReducer(name, initialValue, {
    set: (_curr: T, next: T) => next,
  });

  return [value, (next: T) => dispatch.set(next)];
}
```

#### 使用例

```typescript
function Pagination() {
  const [page, setPage] = useState("page", 0);

  return (
    <>
      <p>Page: {page}</p>
      <actionRow>
        <button customId={setPage(page - 1)} disabled={page === 0}>
          Previous
        </button>
        <button customId={setPage(page + 1)}>
          Next
        </button>
      </actionRow>
    </>
  );
}

// Note: customIdによる状態更新は自動的に行われる
```

### シリアライゼーション

#### 基本型

```typescript
// 数値
customId: "id:counter:5:6";

// 文字列
customId: "id:name:John:Jane";

// 真偽値
customId: "id:enabled:true:false";
```

#### オブジェクト型

カスタムシリアライザーを提供：

```typescript
const [user, dispatch] = useReducer(
  "user",
  { name: "John", age: 25 },
  {
    setName: (curr, name: string) => ({ ...curr, name }),
    setAge: (curr, age: number) => ({ ...curr, age }),
  },
  {
    serialize: (user) => `${user.name}:${user.age}`,
    deserialize: (str) => {
      const [name, age] = str.split(":");
      return { name, age: Number(age) };
    },
  },
);
```

### 制約事項

1. **100文字制限**: customIdは100文字まで
   - 複雑な状態は案Bを使用
   - シリアライザーで圧縮を検討

2. **型の制限**: シリアライズ可能な型のみ
   - プリミティブ型推奨
   - オブジェクトはカスタムシリアライザーが必要

3. **セキュリティ**: 改ざん可能性
   - Discord APIの署名検証により、customIdの信憑性は保証される
   - ただし、重要な認証情報や権限情報はcustomIdに含めない
   - 権限チェックはサーバー側で必ず実施

## 案B: 外部ストレージベースの状態管理（実装済み）

### 基本コンセプト

永続化が必要な状態や、customIdに収まらない複雑な状態を外部ストレージ（Cloudflare KV / Durable Object storage、DB、Node.jsのメモリなど）で管理します。

2層構造の抽象を提供します：

- **`StoreAdapter`**: バックエンド抽象。Durable Object storage 風のキー付き get/set/delete インターフェース。シリアライズ済み文字列のみを扱う
- **`createStore`**: 型付きストア定義。アダプター・キー・デフォルト値・シリアライザーを束ねる

実装は `packages/disact/src/store/` と `packages/disact/src/hooks/useStoreState.ts` にあります。

### StoreAdapter

```typescript
type StoreAdapter = {
  /** キーに対応する値を取得。存在しない場合は null または undefined を返す */
  get: (key: string) => Promise<string | null | undefined>;
  /** キーに値を保存 */
  set: (key: string, value: string) => Promise<void>;
  /** キーを削除 */
  delete: (key: string) => Promise<void>;
};

/** 開発・テスト用のインメモリアダプター */
function createMemoryStoreAdapter(
  initialEntries?: Iterable<readonly [string, string]>,
): StoreAdapter;
```

アダプターはシリアライズ済み文字列のみを扱うため、任意のKV系バックエンドを薄くラップできます。

### createStore

```typescript
type CreateStoreOptions<T> = {
  adapter: StoreAdapter;
  /** アダプター上のキー。ユーザーID・メッセージIDなどを含めてスコープを表現する */
  key: string;
  /** アダプターが null/undefined を返した場合に使われる値 */
  defaultValue: T;
  /** カスタムシリアライザー（両方指定した場合のみ有効。デフォルトは JSON） */
  serialize?: (value: T) => string;
  deserialize?: (str: string) => T;
};

type DisactStore<T> = {
  readonly key: string;
  readonly defaultValue: T;
  get: () => Promise<T>;
  set: (value: T) => Promise<void>;
};

function createStore<T>(options: CreateStoreOptions<T>): DisactStore<T>;
```

**重要**: `useStoreState` はストアの「オブジェクト参照」をキャッシュのキーにします。コンポーネント内（レンダリング中）で `createStore` を呼ぶと毎レンダリングで別ストアと見なされ、無限サスペンドループになります。モジュールスコープ、またはリクエストハンドラースコープ（interaction 由来のキーを組み込む場合）で作成してください。

### useStoreState

```typescript
type SetStoreState<T> = (value: T | ((prev: T) => T)) => Promise<void>;

function useStoreState<T>(store: DisactStore<T>): [T, SetStoreState<T>];
```

#### 非同期ロード（Suspense統合）

値がまだロードされていない場合、フックはロード Promise を throw します。**`<Suspense>` の祖先が必須**です。Suspense がない場合はレンダリングストリームがエラーになり、`connect()` / `handleInteraction()` が解決しなくなります。

- ロードがエンジンの idleTimeout（100ms）以内に完了する場合、fallback は Discord にコミットされず、本来の内容だけがコミットされる
- ロードが 100ms を超える場合、いったん fallback がコミットされ、完了後に本来の内容が再コミットされる
- ロード失敗（reject）はエラーとして再 throw されるため、`<ErrorBoundary>` で捕捉する（`<ErrorBoundary>` の内側に `<Suspense>` を置く構成を推奨）

#### キャッシュと setter のセマンティクス

- 値は `connect()` 単位（アプリインスタンス単位）でコンテキスト（`__storeValues`）にキャッシュされる。ロードはストアごとに1回だけ実行される（`__storeLoadPromises` で重複防止）
- 同一ストアを複数コンポーネントで使うと同じ値を共有し、setter はすべての使用箇所を更新する
- setter は**楽観的更新**: キャッシュを即時更新して再レンダリングを要求した後、アダプターへの書き込みを await する。書き込み失敗時は reject が呼び出し元へ伝播し、キャッシュは楽観値のまま残る（ロールバックは行わない）
- functional update（`setCount((prev) => prev + 1)`）は呼び出し時点の最新キャッシュ値を参照する
- setter はレンダリング中に呼ばない（`useInteraction` コールバックなどから呼ぶ）

#### 使用例

```tsx
// ストア定義（コンポーネント外部 or リクエストハンドラースコープ）
const adapter = createMemoryStoreAdapter();
const createUserCounterStore = (userId: string) =>
  createStore({ adapter, key: `counter:user:${userId}`, defaultValue: 0 });

const Counter = ({ store }: { store: DisactStore<number> }) => {
  const [count, setCount] = useStoreState(store);

  useInteraction<APIMessageComponentInteraction>(async (interaction) => {
    if (interaction.data.custom_id === "increment") {
      await setCount((prev) => prev + 1);
    }
  });

  return (
    <>
      <TextDisplay>Count: {`${count}`}</TextDisplay>
      <ActionRow>
        <Button customId="increment" style="primary">
          +1
        </Button>
      </ActionRow>
    </>
  );
};

// 使用側は Suspense（+ ErrorBoundary）で包む
const App = ({ store }: { store: DisactStore<number> }) => (
  <ErrorBoundary fallback={(error) => <TextDisplay>Error: {error.message}</TextDisplay>}>
    <Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
      <Counter store={store} />
    </Suspense>
  </ErrorBoundary>
);
```

### アダプターの実装例

#### Cloudflare Workers KV

```typescript
const createKVStoreAdapter = (kv: KVNamespace): StoreAdapter => ({
  get: (key) => kv.get(key), // string | null
  set: async (key, value) => {
    await kv.put(key, value);
  },
  delete: async (key) => {
    await kv.delete(key);
  },
});

// 使用例
const adapter = createKVStoreAdapter(env.KV);
const userNameStore = createStore({ adapter, key: "user:name", defaultValue: "Guest" });
```

#### Cloudflare Durable Object storage

```typescript
const createDOStoreAdapter = (storage: DurableObjectStorage): StoreAdapter => ({
  get: (key) => storage.get<string>(key), // string | undefined
  set: (key, value) => storage.put(key, value),
  delete: async (key) => {
    await storage.delete(key);
  },
});
```

#### データベース（例: Prisma）

```typescript
const createPrismaKVAdapter = (prisma: PrismaClient): StoreAdapter => ({
  get: async (key) => {
    const row = await prisma.kvEntry.findUnique({ where: { key } });
    return row?.value;
  },
  set: async (key, value) => {
    await prisma.kvEntry.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  },
  delete: async (key) => {
    await prisma.kvEntry.deleteMany({ where: { key } });
  },
});
```

### 将来の拡張（未実装）

- **事前ロードAPI**: `connect` 前にストアを明示的にロードして Suspense なしで使えるようにする
- **書き込みバッチング**: 複数の setter 呼び出しを1回の永続化にまとめる（現在はエンジンの再レンダリングバッチングのみ）
- **複数ストアの並列プリロード**: 現在は同一コンポーネント内の複数ストアは直列ロード（waterfall）
- **`refresh()` / `delete()`**: キャッシュの明示的な再読込・削除
- **ロード失敗の再試行**: 現在はアプリインスタンス内で失敗が確定する
- **ランタイムガード**: コンポーネント内での `createStore` 誤用検出
- **InteractionContext / onClick ハンドラー**: 旧設計案にあった `ctx.update()` / `ctx.reply()` などのAPI（app-interface.md 参照）

## セキュリティ

### Discord APIによる検証

Discord Interactionには署名検証が含まれています：

- リクエストヘッダー: `X-Signature-Ed25519`, `X-Signature-Timestamp`
- サーバー側で署名を検証（discord.jsやhonoミドルウェアなどで実装）
- 検証に成功 = Discordから送られた正当なinteraction
- **customIdの信憑性は保証される**（ユーザーによる改ざんは不可能）

### ベストプラクティス

1. **customIdには機密情報を含めない**
   - ユーザーID、ページ番号などは安全
   - パスワード、トークン、秘密鍵は絶対にNG

2. **権限チェックはサーバー側で実施**

   ```typescript
   onClick={async (ctx) => {
     // ❌ customIdの値を信頼してはいけない
     // const isPremium = /* customIdから取得 */;

     // ✅ サーバー側で再検証
     const user = await fetchUser(ctx.interaction.user.id);
     if (!user.isPremium) {
       await ctx.reply("You need Premium to use this feature.", true);
       return;
     }

     // 権限チェック後に処理
     await unlockPremiumFeature();
   }
   ```

## 使用例：ハイブリッドアプローチ

案Aと案Bを組み合わせて使用できます：

```tsx
// ストア定義（コンポーネント外部）
const adapter = createKVStoreAdapter(env.KV);
const userNameStore = createStore({ adapter, key: "user:name", defaultValue: "Guest" });
const isPremiumStore = createStore({ adapter, key: "user:premium", defaultValue: false });

function Dashboard() {
  // 案B: 永続化が必要な状態を外部ストレージで管理
  const [userName] = useStoreState(userNameStore);
  const [isPremium, setIsPremium] = useStoreState(isPremiumStore);

  // 案A: 軽量な状態をcustomIdで管理
  const [page, pageActions] = useEmbedState(0, {
    prev: (curr) => curr - 1,
    next: (curr) => curr + 1,
  });

  // 案B: 永続化が必要な操作
  useInteraction<APIMessageComponentInteraction>(async (interaction) => {
    if (interaction.data.custom_id === "upgrade") {
      await setIsPremium(true);
    }
  });

  return (
    <>
      <TextDisplay>Hello {userName}!</TextDisplay>
      {isPremium && <TextDisplay>⭐ Premium Member</TextDisplay>}

      <TextDisplay>Page {`${page}`}</TextDisplay>

      {/* 案A: ページネーション */}
      <ActionRow>
        <Button customId={pageActions.prev()} style="secondary" disabled={page === 0}>
          Previous
        </Button>
        <Button customId={pageActions.next()} style="secondary">
          Next
        </Button>
      </ActionRow>

      {/* 案B: 永続化が必要な操作 */}
      <ActionRow>
        <Button customId="upgrade" style="primary">
          Upgrade to Premium
        </Button>
      </ActionRow>
    </>
  );
}

// 使用側は Suspense で包む
<Suspense fallback={<TextDisplay>Loading...</TextDisplay>}>
  <Dashboard />
</Suspense>;
```

## ベストプラクティス

### どちらの方式を使うべきか

#### 案A（customId）を使う場合

- ✅ ページ番号、カウンター、UI状態
- ✅ 一時的な状態（セッション間で保持不要）
- ✅ シンプルな状態（プリミティブ型）
- ✅ 100文字以内に収まる
- ✅ メッセージごとに独立した状態

**例**: ページネーション、ソート順、展開/折りたたみ状態

#### 案B（外部ストレージ）を使う場合

- ✅ ユーザー情報、設定、権限
- ✅ 永続化が必要な状態
- ✅ 複雑なオブジェクト、配列
- ✅ customIdに収まらない大きな状態
- ✅ 複数のメッセージ間で共有する状態

**例**: ユーザープロフィール、設定、進行状況、カート内容

### 状態管理のパターン

#### パターン1: customIdのみ（最もシンプル）

```typescript
function SimplePagination() {
  const [page, setPage] = useState("page", 0);

  return (
    <>
      <p>Page {page}</p>
      <button customId={setPage(page + 1)}>Next</button>
    </>
  );
}
// Interaction時に自動的にpageが更新され、再レンダリング
// onClickハンドラー不要
```

#### パターン2: useInteraction + 外部ストレージ

```tsx
// ストア定義
const adapter = createKVStoreAdapter(env.KV);
const nameStore = createStore({ adapter, key: "user:name", defaultValue: "Guest" });

function ProfileEditor() {
  const [name, setName] = useStoreState(nameStore);

  useInteraction<APIMessageComponentInteraction>(async (interaction) => {
    if (interaction.data.custom_id === "edit-name") {
      await setName("Jane");
      // setter により自動的に再レンダリング
    }
  });

  return (
    <>
      <TextDisplay>Name: {name}</TextDisplay>
      <ActionRow>
        <Button customId="edit-name" style="primary">
          Edit
        </Button>
      </ActionRow>
    </>
  );
}
```

#### パターン3: ハイブリッド（柔軟性が高い）

```tsx
// ストア定義
const userDataStore = createStore({
  adapter,
  key: "user:data",
  defaultValue: { saved: false },
});

function AdvancedUI() {
  // UI状態はcustomId
  const [tab, tabActions] = useEmbedState(0, {
    tab0: () => 0,
    tab1: () => 1,
  });

  // ユーザーデータは外部ストレージ
  const [userData, setUserData] = useStoreState(userDataStore);

  useInteraction<APIMessageComponentInteraction>(async (interaction) => {
    if (interaction.data.custom_id === "save") {
      await setUserData({ ...userData, saved: true });
    }
  });

  return (
    <>
      <ActionRow>
        <Button customId={tabActions.tab0()} style="secondary">
          Tab 1
        </Button>
        <Button customId={tabActions.tab1()} style="secondary">
          Tab 2
        </Button>
      </ActionRow>

      {tab === 0 && <TabContent1 />}
      {tab === 1 && <TabContent2 />}

      <ActionRow>
        <Button customId="save" style="primary">
          Save
        </Button>
      </ActionRow>
    </>
  );
}
```

### パフォーマンス最適化

1. **バッチング（将来の拡張）**: 現在は setter ごとにアダプターへ書き込む。再レンダリングはエンジン側で同一tick内がバッチングされる

2. **部分更新**: 変更があったstoreのみ永続化（setter を呼んだ store だけが書き込まれる）

3. **customIdの最適化**: 不要な情報を削減

   ```typescript
   // ❌ 長すぎる
   customId: "very-long-component-name:counter:12345:12346";

   // ✅ 短く
   customId: "a7f:c:12345:12346";
   ```

## 実装ロードマップ

### Phase 1: 基本的なuseReducerの実装

- [ ] customIdのパース/生成ロジック
- [ ] useReducer Hook本体
- [ ] レンダリングコンテキストでの値管理
- [ ] テスト

### Phase 2: handleInteractionの実装

- [ ] Interactionからの値復元
- [ ] 再レンダリング
- [ ] Hydration検証
- [ ] Discord APIとの連携

### Phase 3: useStateの実装

- [ ] useReducerベースの実装
- [ ] シンタックスシュガー

### Phase 4: 外部ストアの実装（実装済み）

- [x] Storageインターフェース（`StoreAdapter` + `createMemoryStoreAdapter`）
- [x] `createStore` / `DisactStore<T>`
- [x] `useStoreState` Hook
- [x] Suspense統合（非同期読み込み）
- [x] カスタムシリアライザー
- [x] エラーハンドリング（ErrorBoundary 統合、setter の reject 伝播）

### Phase 5: 最適化と拡張

- [ ] 一括永続化（書き込みバッチング）
- [ ] 事前ロードAPI（Suspense なしで使えるように）
- [ ] 複数ストアの並列プリロード
- [ ] `refresh()` / `delete()`
- [ ] パフォーマンス測定
