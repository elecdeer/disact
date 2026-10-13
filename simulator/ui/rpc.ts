import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import type { SimRouter } from "../src/server/router.ts";

/** シミュレータのサーバーの RPC */
export const rpc: RouterClient<SimRouter> = createORPCClient(
  new RPCLink({ url: new URL("/rpc", window.location.href).href }),
);
