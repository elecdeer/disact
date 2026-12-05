import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import type { SimRouter } from "../src/server/router.ts";
import type { SimAction } from "../src/shared/types.ts";

/** シミュレータのサーバーの RPC */
export const rpc: RouterClient<SimRouter> = createORPCClient(
  new RPCLink({ url: new URL("/rpc", window.location.href).href }),
);

/**
 * 操作をシミュレータのサーバーに送る。結果は状態の更新として届くので待たない。
 */
export const post = (action: SimAction): void => {
  rpc.action(action).catch((error: unknown) => console.error(error));
};
