import type { APIModalSubmission } from "discord-api-types/v10";
import { resolveChannels, resolveMentionables, resolveRoles, resolveUsers } from "../core/event.ts";

/**
 * modal で submit された値を、入力欄の name をキーにしたオブジェクトにする。
 * 空のテキストと未選択のラジオボタン・色は undefined にする。
 */
export const parseModalValues = (data: APIModalSubmission): Record<string, unknown> => {
  const values: Record<string, unknown> = {};
  for (const row of data.components) {
    if (row.type !== 18) continue;
    const component = row.component;
    const resolved = data.resolved;
    switch (component.type) {
      case 4:
        values[component.custom_id] = component.value === "" ? undefined : component.value;
        break;
      case 3:
      case 22:
        values[component.custom_id] = component.values;
        break;
      case 5:
        values[component.custom_id] = resolveUsers(component.values, resolved);
        break;
      case 6:
        values[component.custom_id] = resolveRoles(component.values, resolved);
        break;
      case 7:
        values[component.custom_id] = resolveMentionables(component.values, resolved);
        break;
      case 8:
        values[component.custom_id] = resolveChannels(component.values, resolved);
        break;
      case 19:
        values[component.custom_id] = component.values.flatMap((id) => {
          const attachment = resolved?.attachments?.[id];
          return attachment === undefined ? [] : [attachment];
        });
        break;
      case 21:
        values[component.custom_id] = component.value ?? undefined;
        break;
      case 23:
        values[component.custom_id] = component.value;
        break;
      case 28:
        values[component.custom_id] = component.value ?? undefined;
        break;
    }
  }
  return values;
};

/**
 * 開発時に、submit されていない入力欄の値を読もうとしたら例外にする。
 * 入力欄の置き忘れ（Values のキーに対応する入力欄が modal に無い）を見つけるために使う。
 */
export const strictValues = (
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  new Proxy(values, {
    get: (target, key) => {
      if (typeof key === "string" && !(key in target) && key !== "then" && key !== "toJSON") {
        throw new Error(
          `modal に name が「${key}」の入力欄がありません。defineModal の入力欄を確認してください`,
        );
      }
      return Reflect.get(target, key);
    },
  });
