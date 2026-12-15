import { beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { isErrorBoundary } from "./core/boundary.ts";
import { isStaticChildren } from "./core/element.ts";
import { getProviderContext } from "./core/hooks.ts";
import { getHostDefinition } from "./core/host.ts";
import { renderToTree } from "./core/renderer.ts";
import { Button } from "./index.ts";
import { isSuspense } from "./core/suspense.ts";
import { commandModalSubmit } from "./runtime/command.ts";
import { attachmentIdOf } from "./testing/attachments.ts";

// disact が 2 重に読み込まれた状況を、モジュールを読み込み直して作る
type Index = typeof import("./index.ts");
type JsxRuntime = typeof import("./jsx-runtime.ts");
type Attachments = typeof import("./testing/attachments.ts");

let other: Index;
let otherJsx: JsxRuntime;
let otherAttachments: Attachments;

beforeAll(async () => {
  vi.resetModules();
  other = await import("./index.ts");
  otherJsx = await import("./jsx-runtime.ts");
  otherAttachments = await import("./testing/attachments.ts");
});

describe("disact が 2 重に読み込まれたとき", () => {
  test("読み込み直したモジュールは別のものになっている", () => {
    expect(other.Button).not.toBe(Button);
  });

  test("もう片方で作った host コンポーネントを host として扱う", async () => {
    expect(getHostDefinition(other.TextDisplay)?.name).toBe("TextDisplay");
    const tree = await renderToTree(<other.TextDisplay>こんにちは</other.TextDisplay>);
    expect(tree).toMatchObject([{ kind: "host", definition: { name: "TextDisplay" } }]);
  });

  test("もう片方で作った Context の Provider から Context を取り出す", () => {
    const context = other.createContext("default");
    expect(getProviderContext(context.Provider)).toBe(context);
  });

  test("もう片方の Suspense と ErrorBoundary を見分ける", () => {
    expect(isSuspense(other.Suspense)).toBe(true);
    expect(isErrorBoundary(other.ErrorBoundary)).toBe(true);
  });

  test("もう片方の jsxs で並べた子を、key の要らない子として扱う", () => {
    const element = otherJsx.jsxs(other.Container, {
      children: [otherJsx.jsx(other.TextDisplay, { children: "a" }), "b"],
    });
    const children = "children" in element.props ? element.props.children : undefined;
    expect(Array.isArray(children) && isStaticChildren(children)).toBe(true);
  });

  test("もう片方の defineCommand で作った定義から、modal の submit の処理を取り出す", () => {
    const Modal = other.defineModal("t", () => null);
    const command = other.defineCommand({
      modal: Modal,
      handle: (_, { openModal }) => openModal({}),
      onSubmit: (_, __, { reject }) => reject("x"),
    });
    expect(commandModalSubmit(command)).toBeTypeOf("function");
  });

  test("テストの添付ファイルには、どちらからでも同じ id を振る", () => {
    // 片方だけで別のファイルに id を振り、それぞれの採番がずれた状態にする
    attachmentIdOf({ name: "other.txt", data: "" });
    const file = { name: "a.txt", data: "a" };
    expect(otherAttachments.attachmentIdOf(file)).toBe(attachmentIdOf(file));
  });
});
