# SQLiteデータへのリモートアクセス・リストア手順

本番環境（Render）でSQLiteのデータを直接参照・修正する方法をまとめます。

## 通常のデータ修正: Render Shell

Renderのダッシュボードからサービスのシェルに接続できます。

### 手順

1. [Render Dashboard](https://dashboard.render.com) を開く
2. `noodle-map-backend` サービスを選択
3. 上部タブの **Shell** をクリック
4. 以下のコマンドでSQLiteに接続:

```sh
sqlite3 /work/db-data/noodle_map.db
```

### よく使うSQLiteコマンド

```sql
-- テーブル一覧
.tables

-- テーブル定義確認
.schema shops

-- データ確認
SELECT * FROM shops LIMIT 10;

-- データ修正例
UPDATE shops SET closed_at = '2026-12-31' WHERE id = 'xxx-xxx-xxx';

-- 終了
.quit
```

> **注意**: `server/Dockerfile`はJREベースで`sqlite3`や`aws`を事前導入していないため、実行環境にツールがあることを先に確認してください。無い場合はバックアップを取得して別環境で参照･復旧してください。
>
> **注意**: WALモードのため読み取りは稼働中でも行えますが、直接の書き込みはアプリと競合しアプリ側の検証も通りません。更新前にバックアップを取り、可能な限り管理画面やAPI経由で修正してください。

---

## バックアップの設定と手動実行

DB バックアップは非公開の Cloudflare R2 バケットへ保存します。Render の環境変数に
`BACKUP_R2_BUCKET` と、全用途で共通の `R2_ENDPOINT`（アカウントの S3 API URL）、
`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` を設定してください。
共通の3項目はすべて設定するか、すべて未設定にします。R2 を使う機能が1つでもあれば共通設定が必要です。
`BACKUP_R2_PREFIX` は任意です（Render の既定値は `db-backup`）。公開ドメインは不要です。
`BACKUP_R2_BUCKET` が未設定の場合はローカルの `BACKUP_PATH`（既定値は `DB_PATH.bak`）だけに保存します。
アプリ用トークンはバックアップ･OGP･食べた記録画像の3バケットへのObject Read & Writeに限定し、
Terraform state バケットは含めません。Terraform 用の `AWS_*` 認証情報とは分けてください。
旧 `BACKUP_R2_ENDPOINT`、`BACKUP_R2_ACCESS_KEY_ID`、`BACKUP_R2_SECRET_ACCESS_KEY` は削除してください。
旧 `S3_BUCKET`、`S3_PREFIX`、`AWS_REGION`、AWS 認証情報はバックアップには使用しません。
既存の S3 オブジェクトは自動移動しないため、必要な履歴は別途 R2 へコピーしてください。

起動時と30分おきに、DB の変更があればバックアップします。管理者セッションで次を実行すると、
DB に変更がなくても新しいバックアップを作成します。

```sh
curl --fail-with-body -X POST \
  -H 'Content-Type: application/json' \
  --cookie 'noodle_map_session=YOUR_ADMIN_SESSION_TOKEN' \
  https://noodle-map.marulabs.dev/api/v1/auth/admin/backups
```

セッション Cookie はブラウザの実際の値を使用してください。JSON 本文は不要です。
保存とアップロードが完了すると `204`、未認証は `401`、管理者以外は `403`、
別のバックアップが実行中なら待機せず `503` を返します。バックアップ用バケットの
公開アクセスは無効にしてください。

## 破損時のリストア

### 1. バックアップ一覧を確認（ローカルから）

```sh
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws --endpoint-url "$R2_ENDPOINT" --region auto \
  s3 ls "s3://$BACKUP_R2_BUCKET/${BACKUP_R2_PREFIX:+$BACKUP_R2_PREFIX/}" --recursive
```

### 2. Renderのサービスを停止

Renderダッシュボード → `noodle-map-backend` → **Suspend Service**

> Render Shellはサービス起動中にしか使えず、停止すると切断されることがあります。作業前に接続手段を確認し、可能であれば本番DBに触れる前に別コピーで復元と整合性確認を試してください。`sqlite3`と`aws`がコンテナに無い場合は、それらを備えた別環境または永続ディスクを扱える手段で実行してください。

### 3. ShellでR2から復元

```sh
set -euo pipefail

# サービス停止後に現在のDBとWALサイドカー(-wal/-shm)をまとめて退避
mkdir -p /work/db-data/backup-before-restore
cp /work/db-data/noodle_map.db* /work/db-data/backup-before-restore/

# R2から復元したいバックアップをダウンロード(KEYは一覧に出た実際のオブジェクトキー)
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws --endpoint-url "$R2_ENDPOINT" --region auto \
  s3 cp "s3://$BACKUP_R2_BUCKET/KEY" /work/db-data/noodle_map.db.gz

# 別ファイルへ解凍し、既存DBを置き換える前に空ファイルでないこと･整合性･主要テーブルを確認
gzip -dc /work/db-data/noodle_map.db.gz > /work/db-data/noodle_map.db.restored
test -s /work/db-data/noodle_map.db.restored
test "$(sqlite3 /work/db-data/noodle_map.db.restored "PRAGMA integrity_check;")" = "ok"
test "$(sqlite3 /work/db-data/noodle_map.db.restored "SELECT count(*) FROM shops;")" -gt 0

# 上の確認をすべて通った後、古いWALサイドカーを消して原子的に置換
rm -f /work/db-data/noodle_map.db-wal /work/db-data/noodle_map.db-shm
mv /work/db-data/noodle_map.db.restored /work/db-data/noodle_map.db
```

`set -euo pipefail`により、退避･ダウンロード･解凍･非空確認･`integrity_check = ok`･`shops`件数確認のいずれかが失敗した時点で停止し、既存DBとWALサイドカーを触りません。

### 4. サービスを再開

Renderダッシュボード → **Resume Service**

`/health` エンドポイントで正常動作を確認する。
