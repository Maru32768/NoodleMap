# NoodleMap Shop MCP Server

PCの`claude -p`などからNoodleMapの店舗情報を検索･登録･補完するためのローカルstdio MCPサーバーです。対象は店舗情報のみで、店舗削除や食事記録には対応していません。

## 事前準備

1. 依存関係をインストールします。

```bash
cd mcp
npm install
```

2. 本番(またはローカル)の`/account`(マイページ)に管理者でログインし、｢一時APIトークン｣から24時間限定トークン(`nm_...`)を発行します。使い終わったら同じ画面の｢失効｣ボタンでRevokeできます。

3. MCP設定ファイル(例: `mcp-noodlemap.json`、Git管理外に置く)を用意し、環境変数`NOODLEMAP_API_TOKEN`を渡します。

```json
{
  "mcpServers": {
    "noodle-map": {
      "command": "node",
      "args": ["<リポジトリ>/mcp/src/index.mjs"],
      "env": {
        "NOODLEMAP_API_TOKEN": "${NOODLEMAP_API_TOKEN}"
      }
    }
  }
}
```

ローカルサーバーへ向ける場合は`NOODLEMAP_API_ORIGIN=http://127.0.0.1:8888`も指定します。

## `claude -p`での実行例

```bash
NOODLEMAP_API_TOKEN=nm_... claude -p --mcp-config mcp-noodlemap.json "豚骨蒼翔の公式Xと営業時間を補完してpatch_shopで更新して"
```

## 提供ツールと安全ガード

- 読取: `search_shops`･`get_shop`･`list_tags`･`search_places`(Place ID検索)･`geocode_address`(国土地理院APIによる住所→座標変換)
- 書込: `add_shop`･`patch_shop`
- `patch_shop`は現在値を取得してマージしてから保存するため、省略した項目(評価･気になる度･座標･既存リンク等)を消しません。
- 移転した店は`address`･`lat`･`lng`･`googlePlaceId`をまとめて渡します。`lat`と`lng`は片方だけでは更新できません。最寄り駅はサーバーが座標から計算し直します。
- `closedAt`(仮の閉店日の修正用)･`businessHours`･`temporaryClosure`は既定で更新できます。これらを`null`でクリアする場合や、すでに値が入っている他の項目(`name`･`nameKana`･`address`･`lat`/`lng`･`googlePlaceId`･`openedAt`･`publicNote`･既存リンク/タグの全置換)を上書きする場合は`allowOverwrite: true`が必要です。
- サーバー側でも一時APIトークンは店舗の登録･更新、住所ジオコーディング、Google Places Place ID検索にスコープ制限されており、店舗削除･評価変更･食事記録･バックアップ･トークン管理には使えません。
