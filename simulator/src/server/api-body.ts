/** Bot が multipart/form-data の files[n] で送ったファイル */
export interface UploadedFile {
  /** files[n] の n。attachments の id と対応する */
  readonly index: number;
  readonly filename: string;
  readonly contentType: string;
  readonly data: Uint8Array;
}

/** Discord API へのリクエストボディ */
export interface ApiBody {
  /** JSON の body か、multipart/form-data の payload_json。読めなければ undefined */
  readonly json: unknown;
  readonly files: readonly UploadedFile[];
}

/** Content-Type の無いファイルの種類を、拡張子から推定するための対応（よく使うものだけ） */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  json: "application/json",
};

/**
 * ファイルの種類を決める。Discord と同じく、指定が無ければファイル名の拡張子から推定する。
 * 種類の無い Blob は FormData で application/octet-stream として送られるので、それも指定なしとみなす。
 */
export const contentTypeOf = (type: string, filename: string): string => {
  if (type !== "" && type !== "application/octet-stream") return type;
  const extension = /\.([^.]+)$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
};

/**
 * JSON として読む。読めなければ undefined。
 */
const parseJson = (text: string): unknown => {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Discord API へのリクエストボディを読む。
 * multipart/form-data（添付ファイルのあるメッセージ）なら payload_json を JSON として、files[n] をファイルとして読む。
 * 境界の解析は Web 標準の Response.formData に任せる。
 */
export const parseApiBody = async (
  contentType: string | null,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ApiBody> => {
  if (contentType?.startsWith("multipart/form-data") !== true) {
    return { json: parseJson(new TextDecoder().decode(bytes)), files: [] };
  }
  const form = await new Response(bytes, { headers: { "content-type": contentType } }).formData();
  const payload = form.get("payload_json");
  const files: UploadedFile[] = [];
  for (const [name, value] of form.entries()) {
    const index = /^files\[(\d+)\]$/.exec(name)?.[1];
    if (index === undefined || typeof value === "string") continue;
    files.push({
      index: Number(index),
      filename: value.name,
      contentType: contentTypeOf(value.type, value.name),
      data: new Uint8Array(await value.arrayBuffer()),
    });
  }
  return { json: typeof payload === "string" ? parseJson(payload) : undefined, files };
};

/**
 * Web 標準の Request のボディを読む（テストで Bot の fetch をつなぐときに使う）。
 */
export const parseRequestBody = async (request: Request): Promise<ApiBody> =>
  parseApiBody(request.headers.get("content-type"), new Uint8Array(await request.arrayBuffer()));
