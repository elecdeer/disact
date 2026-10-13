/** @jsxImportSource disact */
import { generateKeyPairSync } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import { ActionRow, Button, defineView, TextDisplay, useState } from "disact";
import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { createRouter, inspectCustomId } from "./router.ts";
import { createSimulator } from "./simulator.ts";

/**
 * view を描画して、ラベルが一致するボタンの custom_id を取り出す。
 */
const customIdOf = async (storage: "inline" | "store"): Promise<string> => {
  const Counter = defineView(
    { name: "counter", version: "3", storage },
    (props: { label: string }) => {
      const [count, setCount] = useState(0);
      return (
        <>
          <TextDisplay>
            {props.label}: {count}
          </TextDisplay>
          <ActionRow>
            <Button onClick={() => setCount((c) => c + 1)}>+1</Button>
          </ActionRow>
        </>
      );
    },
  );
  const { screen, user } = await renderView(Counter, { label: "回数" });
  await user.click("+1");
  return screen.getButton("+1").customId ?? "";
};

describe("inspectCustomId", () => {
  test("埋め込まれた custom_id から view と props・state を読み取る", async () => {
    const customId = await customIdOf("inline");

    const inspection = inspectCustomId(customId);

    expect({
      ...inspection,
      payload:
        inspection.kind === "disact" && inspection.payload.storage === "inline"
          ? JSON.parse(inspection.payload.snapshotJson)
          : undefined,
      handler: undefined,
    }).toStrictEqual({
      length: Array.from(customId).length,
      kind: "disact",
      view: "counter",
      version: "3",
      handler: undefined,
      payload: { props: { label: "回数" }, state: { "0/0": { "0": 1 } } },
    });
  });

  test("store に保存する view では、instance ID を返す", async () => {
    const inspection = inspectCustomId(await customIdOf("store"));

    expect(
      inspection.kind === "disact" && inspection.payload.storage === "store"
        ? /^[A-Za-z0-9]+$/.test(inspection.payload.instanceId)
        : inspection,
    ).toBe(true);
  });

  test("disact の形をしていても読めないものと、disact のものでないものを区別する", () => {
    expect([
      inspectCustomId("d2:counter:0:xx:i:壊れた"),
      inspectCustomId("nickname"),
    ]).toStrictEqual([
      { length: 21, kind: "unreadable" },
      { length: 8, kind: "other" },
    ]);
  });
});

describe("createRouter", () => {
  /**
   * Bot につながっていないシミュレータの RPC のクライアントを作る。
   */
  const setup = () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const simulator = createSimulator({
      botUrl: "http://bot/interactions",
      privateKey,
      publicKeyHex: Buffer.from(publicKey.export({ format: "jwk" }).x ?? "", "base64url").toString(
        "hex",
      ),
      fetch: async () => new Response(null, { status: 500 }),
    });
    return { simulator, client: createRouterClient(createRouter(simulator)) };
  };

  test("state は接続時の状態と、その後の変化を順に送る", async () => {
    const { simulator, client } = setup();
    const controller = new AbortController();
    const iterator = await client.state(undefined, { signal: controller.signal });

    const first = await iterator.next();
    await simulator.handleDiscordApi("PUT", "/applications/1/commands", [
      { name: "ping", description: "疎通確認" },
    ]);
    const second = await iterator.next();
    controller.abort();

    expect([
      first.value?.commands,
      second.value?.commands?.map((command) => command.name),
    ]).toStrictEqual([[], ["ping"]]);
  });
});
