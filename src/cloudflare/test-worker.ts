// @cloudflare/vitest-plugin でテストするときに使う Worker のエントリ
export { DisactStateObject } from "./index.ts";

export default {
  fetch: () => new Response("disact test worker"),
};
