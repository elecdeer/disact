import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

const STORAGE_PREFIX = "disact-simulator:";

/**
 * 保存した値を読む。読めない環境（プライベートブラウズなど）や形の違う値なら undefined。
 */
export const readStored = <T>(
  key: string,
  isValid: (value: unknown) => value is T,
): T | undefined => {
  try {
    const text = window.localStorage.getItem(STORAGE_PREFIX + key);
    if (text === null) return undefined;
    const value: unknown = JSON.parse(text);
    return isValid(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/**
 * 値を保存する。保存できなくても画面の動作には影響しないので、失敗は無視する。
 */
const writeStored = (key: string, value: unknown): void => {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // 保存できない環境では、その場限りの状態として使う
  }
};

/**
 * 再読み込みしても残る useState。選んでいるユーザーやパネルの大きさなど、画面の好みに使う。
 */
export const usePersistentState = <T>(
  key: string,
  initial: T,
  isValid: (value: unknown) => value is T,
): [T, Dispatch<SetStateAction<T>>] => {
  const [value, setValue] = useState<T>(() => readStored(key, isValid) ?? initial);
  useEffect(() => writeStored(key, value), [key, value]);
  return [value, setValue];
};

export const isString = (value: unknown): value is string => typeof value === "string";
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * メディアクエリに一致しているかを返す。画面の幅が変わったら更新する。
 */
export const useMediaQuery = (query: string): boolean =>
  useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
