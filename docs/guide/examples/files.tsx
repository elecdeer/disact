import {
  Container,
  defineView,
  File,
  MediaGallery,
  MediaGalleryItem,
  Message,
  TextDisplay,
} from "disact";

/**
 * 画像を生成する処理の代わり。実際には画像のバイト列を返す。
 */
const renderChart = async (values: readonly number[]): Promise<Uint8Array> =>
  new TextEncoder().encode(`chart:${values.join(",")}`);

/** 集計結果を画像と CSV で添付する */
export const SalesReport = defineView("sales-report", (props: { values: number[] }) => (
  <Message
    files={[
      // data は文字列・Blob・ArrayBuffer・Uint8Array。関数にするとアップロードするときにだけ呼ばれる
      { name: "chart.png", data: () => renderChart(props.values), description: "売上のグラフ" },
      {
        name: "sales.csv",
        data: ["月,売上", ...props.values.map((v, i) => `${i + 1},${v}`)].join("\n"),
      },
    ]}
  >
    <Container>
      <TextDisplay>
        <h2>月別の売上</h2>
      </TextDisplay>
      {/* files のファイルは attachment://<ファイル名> で参照する */}
      <MediaGallery>
        <MediaGalleryItem url="attachment://chart.png" description="売上のグラフ" />
      </MediaGallery>
      <File url="attachment://sales.csv" />
    </Container>
  </Message>
));
