import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import type { CustomIdInspection } from "../src/shared/types.ts";
import { JsonCode } from "./json-view.tsx";
import { rpc } from "./rpc.ts";

/** custom_id を解読パネルで開く */
const InspectContext = createContext<(customId: string) => void>(() => {});

export const InspectProvider = InspectContext.Provider;

/**
 * custom_id を解読パネルで開く関数を取得する。
 */
export const useInspect = (): ((customId: string) => void) => useContext(InspectContext);

/**
 * custom_id を解読した結果をサーバーから取得する。入力が変わったら取り直す。
 */
const useInspection = (customId: string): CustomIdInspection | undefined => {
  const [result, setResult] = useState<{ customId: string; inspection: CustomIdInspection }>();
  useEffect(() => {
    if (customId === "") return;
    const controller = new AbortController();
    rpc
      .inspectCustomId(customId, { signal: controller.signal })
      .then((inspection) => setResult({ customId, inspection }))
      .catch(() => {});
    return () => controller.abort();
  }, [customId]);
  // 入力が変わった直後は、古い入力の結果を出さない
  return result?.customId === customId ? result.inspection : undefined;
};

/**
 * 項目名と値の 1 行。
 */
const Row = (props: { label: string; children: ReactNode }): ReactNode => (
  <div className="grid grid-cols-[6rem_1fr] gap-2">
    <div className="text-muted">{props.label}</div>
    <div className="font-mono break-all">{props.children}</div>
  </div>
);

/**
 * 解読した結果。
 */
const InspectionView = (props: { inspection: CustomIdInspection }): ReactNode => {
  const { inspection } = props;
  const length = (
    <Row label="長さ">
      <span className={inspection.length > 100 ? "text-danger" : undefined}>
        {inspection.length} / 100
      </span>
    </Row>
  );
  if (inspection.kind === "other") {
    return (
      <div className="flex flex-col gap-2">
        {length}
        <p className="text-muted">
          disact が作った custom_id ではありません（modal の入力欄の name などはそのまま入ります）
        </p>
      </div>
    );
  }
  if (inspection.kind === "unreadable") {
    return (
      <div className="flex flex-col gap-2">
        {length}
        <p className="text-danger">
          disact の custom_id の形をしていますが読み取れません（古い形式か、壊れています）
        </p>
      </div>
    );
  }
  const { payload } = inspection;
  return (
    <div className="flex flex-col gap-2">
      {length}
      <Row label="view">{inspection.view}</Row>
      <Row label="version">{inspection.version}</Row>
      <Row label="handler">
        {inspection.handler}
        <span className="ml-2 font-sans text-muted">（位置とイベントのハッシュ）</span>
      </Row>
      <Row label="保存先">
        {payload.storage === "inline" ? "custom_id に埋め込み" : "StateStore"}
      </Row>
      {payload.storage === "inline" ? (
        <div>
          <div className="mb-1 text-muted">props と state</div>
          <div className="rounded bg-surface-darker p-2">
            <JsonCode code={payload.snapshotJson} />
          </div>
        </div>
      ) : (
        <Row label="instance ID">{payload.instanceId}</Row>
      )}
    </div>
  );
};

/**
 * custom_id を貼り付けて中身を読むパネル。
 */
export const CustomIdInspector = (props: {
  customId: string;
  onChange: (customId: string) => void;
}): ReactNode => {
  const inspection = useInspection(props.customId);
  return (
    <div className="flex flex-col gap-3 p-3 text-xs">
      <label className="flex flex-col gap-1">
        <span className="text-muted">
          custom_id（ログの custom_id を押すか、メッセージの部品を右クリックしても開けます）
        </span>
        <textarea
          className="min-h-20 resize-y rounded border border-surface-dark bg-surface-dark p-2 font-mono text-fg outline-none focus:border-primary"
          value={props.customId}
          spellCheck={false}
          onChange={(event) => props.onChange(event.target.value)}
        />
      </label>
      {props.customId === "" ? null : inspection === undefined ? (
        <div className="text-muted">解読しています…</div>
      ) : (
        <InspectionView inspection={inspection} />
      )}
    </div>
  );
};
