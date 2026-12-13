import { renderView } from "disact/testing";
import { describe, expect, test } from "vite-plus/test";
import { SalesReport } from "./files.tsx";

describe("SalesReport", () => {
  test("画像と CSV を添付する", async () => {
    // dev: true にすると、attachment:// の参照先が files にあるかも確かめる
    const { screen } = await renderView(SalesReport, { values: [10, 20] }, { dev: true });

    const csv = screen.files().find((file) => file.name === "sales.csv");

    expect({
      names: screen.files().map((file) => file.name),
      csv: csv?.data,
    }).toStrictEqual({ names: ["chart.png", "sales.csv"], csv: "月,売上\n1,10\n2,20" });
  });
});
