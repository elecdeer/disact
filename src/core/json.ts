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
