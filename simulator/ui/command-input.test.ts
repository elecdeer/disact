import { describe, expect, test } from "vite-plus/test";
import { commandQuery, matchCommands, moveIndex } from "./command-input.ts";

const COMMANDS = [
  { id: "1", name: "counter", description: "" },
  { id: "2", name: "Count", description: "" },
  { id: "3", name: "profile", description: "" },
];

describe("matchCommands", () => {
  test("/ に続く名前で前方一致し、大文字と小文字は区別しない", () => {
    expect([
      matchCommands(COMMANDS, "/").map((command) => command.id),
      matchCommands(COMMANDS, "/COU").map((command) => command.id),
      matchCommands(COMMANDS, "/counter 引数").map((command) => command.id),
      matchCommands(COMMANDS, "counter"),
    ]).toStrictEqual([["1", "2", "3"], ["1", "2"], ["1"], []]);
  });

  test("/ で始まらない入力は対象にしない", () => {
    expect([commandQuery("hello"), commandQuery("/ pro")]).toStrictEqual([undefined, "pro"]);
  });
});

describe("moveIndex", () => {
  test("端まで行ったら反対の端に戻る", () => {
    expect([
      moveIndex(2, 1, 3),
      moveIndex(0, -1, 3),
      moveIndex(1, 1, 3),
      moveIndex(0, 1, 0),
    ]).toStrictEqual([0, 2, 2, 0]);
  });
});
