import { type ReactNode, Suspense, use, useMemo } from "react";
import { createHighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { splitCustomIdLine } from "./custom-id-line.ts";

const THEME = "github-dark-default";

// JSON の文法とテーマだけを読み込む（全部入りのバンドルは大きいため）。
// 正規表現は JavaScript のエンジンで足りるので、WebAssembly の Oniguruma は使わない
const highlighterPromise = createHighlighterCore({
  themes: [import("shiki/themes/github-dark-default.mjs")],
  langs: [import("shiki/langs/json.mjs")],
  engine: createJavaScriptRegexEngine(),
});

/**
 * 色付きのトークンを並べる。
 */
const Tokens = (props: { tokens: readonly ThemedToken[] }): ReactNode =>
  props.tokens.map((token, index) => (
    // 行の中のトークンの並びは変わらないので、位置を key にする
    <span key={index} style={{ color: token.color }}>
      {token.content}
    </span>
  ));

/**
 * shiki で色付けした JSON。
 */
const HighlightedJson = (props: {
  code: string;
  onCustomId: ((customId: string) => void) | undefined;
}): ReactNode => {
  const highlighter = use(highlighterPromise);
  const lines = useMemo(
    () => highlighter.codeToTokens(props.code, { lang: "json", theme: THEME }).tokens,
    [highlighter, props.code],
  );
  const { onCustomId } = props;
  return (
    <pre className="font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap">
      {lines.map((tokens, index) => {
        const line = onCustomId === undefined ? undefined : splitCustomIdLine(tokens);
        return (
          // 行の並びは変わらないので、位置を key にする
          <div key={index}>
            {line === undefined ? (
              <Tokens tokens={tokens} />
            ) : (
              <>
                <Tokens tokens={line.before} />
                <button
                  type="button"
                  className="cursor-pointer rounded-sm underline decoration-dotted underline-offset-2 hover:bg-primary/30"
                  title="custom_id を解読する"
                  onClick={() => onCustomId?.(line.customId)}
                >
                  <Tokens tokens={line.value} />
                </button>
                <Tokens tokens={line.after} />
              </>
            )}
          </div>
        );
      })}
    </pre>
  );
};

/**
 * 値を JSON にして色付きで表示する。onCustomId を渡すと、custom_id の値を押せるようにする。
 */
export const JsonView = (props: {
  value: unknown;
  onCustomId?: (customId: string) => void;
}): ReactNode => {
  const code = useMemo(() => JSON.stringify(props.value, null, 2) ?? "", [props.value]);
  if (code === "") return <div className="text-[11px] text-muted">（なし）</div>;
  return (
    <Suspense
      fallback={
        <pre className="font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-muted">
          {code}
        </pre>
      }
    >
      <HighlightedJson code={code} onCustomId={props.onCustomId} />
    </Suspense>
  );
};

/**
 * JSON の文字列を色付きで表示する。
 */
export const JsonCode = (props: { code: string }): ReactNode => (
  <Suspense
    fallback={
      <pre className="font-mono text-[11px] whitespace-pre-wrap text-muted">{props.code}</pre>
    }
  >
    <HighlightedJson code={props.code} onCustomId={undefined} />
  </Suspense>
);
