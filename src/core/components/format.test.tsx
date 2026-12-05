import { describe, expect, test } from "vite-plus/test";
import { jsx } from "../../jsx-runtime.ts";
import type { DisactNode } from "../element.ts";
import { mdText } from "../markdown.ts";
import { renderToTree } from "../renderer.ts";
import { serializeMessage } from "../serialize.ts";
import { CustomEmoji, Mention, Spoiler, Subtext, Timestamp } from "./format.ts";
import { TextDisplay } from "./content.ts";

/**
 * TextDisplay に置いて描画し、本文の Markdown を返す。
 */
const markdownOf = async (children: DisactNode): Promise<string> => {
  const message = serializeMessage(await renderToTree(<TextDisplay>{children}</TextDisplay>), {
    customId: () => "id",
  });
  const [first] = message.components;
  return first !== undefined && "content" in first ? first.content : "";
};

describe("行の中の書式", () => {
  test("太字・斜体・下線・取り消し線・スポイラー・コードを Markdown の記号にする", async () => {
    expect(
      await markdownOf(
        <>
          <b>太字</b> <i>斜体</i> <u>下線</u> <s>取消</s> <Spoiler>秘密</Spoiler> <code>x</code>
        </>,
      ),
    ).toBe("**太字** *斜体* __下線__ ~~取消~~ ||秘密|| `x`");
  });

  test("中の文字列はエスケープし、入れ子や mdText とも組み合わせられる", async () => {
    const Name = (props: { name: string }): DisactNode => <b>{props.name}</b>;

    expect(
      await markdownOf(
        <>
          <b>
            <i>{"*注意*"}</i>
          </b>{" "}
          <Name name="__太郎__" /> {mdText`~~${"<@1>"}~~`}
        </>,
      ),
    ).toBe("***\\*注意\\**** **\\_\\_太郎\\_\\_** ~~\\<@1>~~");
  });

  test("中身が空の書式は何も出力しない", async () => {
    expect(
      await markdownOf(
        <>
          前<b />後
        </>,
      ),
    ).toBe("前後");
  });

  test("コードの中身は書式を解釈せず、` を含むなら `` で囲む", async () => {
    expect([
      await markdownOf(<code>{"**a**"}</code>),
      await markdownOf(<code>{"a`b"}</code>),
    ]).toStrictEqual(["`**a**`", "`` a`b ``"]);
  });

  test("リンクは [文字](URL) にし、URL の括弧はエンコードする。中身が無ければ URL だけを出す", async () => {
    expect([
      await markdownOf(<a href="https://example.com/a_(b)">説明</a>),
      await markdownOf(<a href="https://example.com" />),
    ]).toStrictEqual(["[説明](https://example.com/a_%28b%29)", "https://example.com"]);
  });

  test("メンション・タイムスタンプ・カスタム絵文字を Discord の記法にする", async () => {
    expect(
      await markdownOf(
        <>
          <Mention user="100" /> <Mention role="200" /> <Mention channel="300" />{" "}
          <Timestamp date={1_700_000_000_999} format="R" /> <Timestamp date={new Date(0)} />{" "}
          <CustomEmoji id="400" name="party" animated />
        </>,
      ),
    ).toBe("<@100> <@&200> <#300> <t:1700000000:R> <t:0> <a:party:400>");
  });
});

describe("行単位の書式", () => {
  test("見出しと subtext は、行の途中に置かれたら改行してから書く", async () => {
    expect(
      await markdownOf(
        <>
          前<h1>大</h1>
          <h2>中</h2>
          <h3>小</h3>
          <Subtext>注記</Subtext>後
        </>,
      ),
    ).toBe("前\n# 大\n## 中\n### 小\n-# 注記\n後");
  });

  test("箇条書きと番号付きのリスト。入れ子のリストは字下げする", async () => {
    expect(
      await markdownOf(
        <>
          <ul>
            <li>
              <b>親</b>
              <ul>
                <li>子</li>
              </ul>
            </li>
            <li>{"-1 は行頭でないのでエスケープしない"}</li>
          </ul>
          <ol start={9}>
            <li>九</li>
            <li>十</li>
          </ol>
        </>,
      ),
    ).toBe("- **親**\n  - 子\n- -1 は行頭でないのでエスケープしない\n9. 九\n10. 十");
  });

  test("引用は中身の各行の先頭に > を付け、行頭の記号はエスケープする", async () => {
    expect(
      await markdownOf(
        <blockquote>
          一行目
          <br />
          {"# 見出しではない"}
        </blockquote>,
      ),
    ).toBe("> 一行目\n> \\# 見出しではない");
  });

  test("コードブロックは中身を文字どおりに書き、言語を指定できる", async () => {
    expect(await markdownOf(<pre lang="ts">{"const a = **1**;\n"}</pre>)).toBe(
      "```ts\nconst a = **1**;\n```",
    );
  });
});

describe("書式の検証", () => {
  test.each([
    ["li を ul の外に置く", <li>項目</li>, "li は ul か ol の中に置いてください"],
    [
      "ul に li 以外を置く",
      <ul>
        <b>太字</b>
      </ul>,
      "ul の子には li だけを置けます",
    ],
    [
      "見出しの中で改行する",
      <h1>
        一<br />二
      </h1>,
      "h1 の中で改行はできません",
    ],
    [
      "code に要素を置く（型では防げるので、型を通さずに作る）",
      jsx("code", { children: <b>x</b> }),
      "code の子には文字列しか置けません",
    ],
    ["code に `` を含める", <code>{"a``b"}</code>, "code の中に `` は書けません"],
    ["pre に ``` を含める", <pre>{"```"}</pre>, "pre の中に ``` は書けません"],
    [
      "http でない URL",
      <a href="javascript:alert(1)">x</a>,
      "a の href は http か https の URL にしてください: javascript:alert(1)",
    ],
    ["数字でない ID", <Mention user="abc" />, "Mention の ID が不正です: abc"],
  ])("%s はエラーにする", async (_, node, message) => {
    await expect(markdownOf(node)).rejects.toThrowError(message);
  });

  test("書式でない小文字のタグはエラーにする", () => {
    expect(() => jsx("div", {})).toThrowError(
      "<div> は使えません。小文字のタグで書けるのは b・i・u・s・code・pre・a・h1・h2・h3・blockquote・ul・ol・li・br だけです",
    );
  });
});
