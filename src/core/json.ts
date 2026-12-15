/** JSON として保存できる値 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * T を JSON として保存できる形に写した型。T がこれに代入できれば JSON として保存できる。
 * interface で書いた型はインデックスシグネチャを持たず JsonValue に代入できないため、構造をたどって判定する。
 * オブジェクトの undefined のプロパティは JSON 化で消えるだけなので許す。
 */
export type JsonCompatible<T> = T extends string | number | boolean | null
  ? T
  : T extends (...args: never[]) => unknown
    ? never
    : T extends readonly unknown[]
      ? { [I in keyof T]: JsonCompatible<T[I]> }
      : T extends object
        ? {
            [K in keyof T]: K extends string
              ? JsonCompatible<Exclude<T[K], undefined>> | Extract<T[K], undefined>
              : never;
          }
        : never;

/**
 * T が JSON として保存できなければ、エラーメッセージつきの引数を 1 つ要求する。
 * 残余引数の型に使い、呼び出し側で型エラーにする。
 */
export type RequireJson<T, Message extends string> = [T] extends [JsonValue]
  ? []
  : [T] extends [JsonCompatible<T>]
    ? []
    : [error: Message];

/**
 * JSON の値が配列か判定する。Array.isArray は readonly の配列を型から除けないため、型ガードにする。
 */
const isJsonArray = (value: JsonValue): value is readonly JsonValue[] => Array.isArray(value);

/**
 * オブジェクトの、値が undefined でないプロパティのキー。JSON にしたときに残るキーにあたる。
 */
const definedKeys = (value: { readonly [key: string]: JsonValue }): string[] =>
  Object.keys(value).filter((key) => value[key] !== undefined);

/**
 * 2 つの JSON の値が同じ内容か判定する。
 * 値が undefined のプロパティは、JSON にしたときと同じく無いものとして比べる。
 */
export const jsonEqual = (a: JsonValue, b: JsonValue): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (isJsonArray(a) || isJsonArray(b)) {
    if (!isJsonArray(a) || !isJsonArray(b) || a.length !== b.length) return false;
    return a.every((value, i) => {
      const other = b[i];
      return other !== undefined && jsonEqual(value, other);
    });
  }
  const keys = definedKeys(a);
  if (keys.length !== definedKeys(b).length) return false;
  return keys.every((key) => {
    const left = a[key];
    const right = b[key];
    return left !== undefined && right !== undefined && jsonEqual(left, right);
  });
};
