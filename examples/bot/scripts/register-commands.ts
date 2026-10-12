// サンプルのスラッシュコマンドを Discord に登録する
const applicationId = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
if (applicationId === undefined || token === undefined) {
  throw new Error("環境変数 DISCORD_APPLICATION_ID と DISCORD_BOT_TOKEN を設定してください");
}

const commands = [
  { name: "counter", description: "ボタンで数を数えます", type: 1 },
  { name: "prefecture", description: "都道府県をページ送りで選びます", type: 1 },
  { name: "profile", description: "modal でプロフィールを編集します", type: 1 },
];

const response = await fetch(`https://discord.com/api/v10/applications/${applicationId}/commands`, {
  method: "PUT",
  headers: { "content-type": "application/json", authorization: `Bot ${token}` },
  body: JSON.stringify(commands),
});
if (!response.ok) {
  throw new Error(`コマンドの登録に失敗しました: ${response.status} ${await response.text()}`);
}
console.log("コマンドを登録しました");
