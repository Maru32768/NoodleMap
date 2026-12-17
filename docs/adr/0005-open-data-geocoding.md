# 座標の取得元を国土地理院の住所検索APIへ切り替え、Google Places APIはPlace ID検索に限定する

NoodleMapの地図はMapLibre+Protomaps(OpenStreetMap)で描画しており、全店舗の緯度経度をSQLiteに永続保存している。Google Maps Platformの規約では、Places API由来の緯度経度は連続30暦日を超えるキャッシュが禁止されており、さらにGoogleマップ以外の地図への表示も制限されている。一方、`place_id`は無期限保存が明示的に許可されている。

そのため、店舗の座標はGoogle Places APIから取得･保存せず、国土地理院の住所検索API(`msearch.gsi.go.jp`)と管理画面の地図クリック(手動ピン指定)で取得･調整する。Google Places APIはGoogle Mapsリンク用の`googlePlaceId`を検索する`autocomplete`のみに限定する。

## Considered Options

- **Google Places APIの定期リフレッシュ(30日TTL)**: 月10,000件のPlace Details Essentials無料枠には収まるが、現在のMapLibre+OSM地図ではGoogle規約の非Googleマップ表示制限が残る。またAPI障害やPlace削除時の30日超過処理(座標失効と公開APIの`lat`/`lng`任意化)が複雑になる。
- **デジタル庁`abr-geocoder`のサーバー常駐**: MIT+CC BY 4.0で高精度だが、全国辞書が約10〜50GBあり、Renderの1GBディスク構成では本番常駐に向かない。
- **国土交通省 位置参照情報 / Geolonia住所データ**: CC BY 4.0で軽量だが、街区･町丁目レベルまでとなり住居番号(号)レベルが出ない。
- **OpenStreetMap Nominatim**: ODbLの共有義務リスクがあるため、営業時間([0004-business-hours-from-official-sources.md](./0004-business-hours-from-official-sources.md))と同様に採用しない。
- **国土地理院 住所検索API(`msearch.gsi.go.jp`) + 手動ピン調整**: 公共データ利用規約(CC BY 4.0互換)のもとで永続保存･非Googleマップ表示が可能で、ディスク消費ゼロ･APIキー不要。住居表示地域は番･号レベル、地番地域は番地/街区レベルで一致し、地図のクレジット表記(｢位置情報:国土地理院｣)を添えて運用できる。

## Consequences

- `GET /api/v1/auth/google-places/details`を廃止し、サーバーがGoogleから`location`･`displayName`･`formattedAddress`･`businessStatus`を取得する経路を構造上なくした。
- 新規店舗追加時は店名･住所を入力して国土地理院API(`GET /api/v1/auth/geocode`)から座標を取得し、必要に応じて地図クリックでピン位置を微調整する。`googlePlaceId`は右ペインの検索欄から任意で補完できる。
- 国土地理院の住所検索APIは公式には地理院地図の付帯機能でSLAがないため、取得失敗時は手動の地図クリックまたは緯度経度直接入力でフォールバックする。京都の通り名や建物名付き住所でヒットしないケースに備え、サーバー側で段階的に簡略化して再問い合わせする。
