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
本番の`BACKUP_R2_PREFIX`は`db-backup`です。前後の空白と`/`を除き、未設定や空なら`db-backup`を使います。キーの日付と時刻は取得開始時のUTCです。公開画像用のバケットをバックアップ先に指定すると起動できません。
`BACKUP_R2_BUCKET` が未設定の場合はローカルの `BACKUP_PATH`（既定値は `DB_PATH.bak`）だけに保存します。
`BACKUP_PATH`はDB本体とその`-wal`･`-shm`･`-journal`を避け、同じディレクトリで一時ファイルを作成して原子的に置き換えられる場所にします。
アプリ用トークンはバックアップ･OGP･食べた記録画像･下書き画像の4バケットへのObject Read & Writeに限定し、
Terraform state バケットは含めません。Terraform 用の `AWS_*` 認証情報とは分けてください。
旧 `BACKUP_R2_ENDPOINT`、`BACKUP_R2_ACCESS_KEY_ID`、`BACKUP_R2_SECRET_ACCESS_KEY` は削除してください。
旧 `S3_BUCKET`、`S3_PREFIX`、`AWS_REGION`、AWS 認証情報はバックアップには使用しません。
旧S3やR2の別の場所に残るコピーは本番の自動削除の対象外です。保存場所を棚卸しし、元の作成から90日を超えたバックアップを削除してください。必要な履歴を`db-backup/`に移す場合もコピー日から保管期間を延長せず、元の期限で削除してください。

起動時にバックアップし、以降は30分ごとにDBの変更を確認します。変更がなくても前回の成功から24時間後に再度保存します。
本番R2の`db-backup/`配下では、既存分も含め作成から90日を過ぎたオブジェクトが自動削除の対象です。削除は非同期で進みます。保存先を変える場合はTerraformの対象プレフィックスも合わせてください。
管理者セッションで次を実行すると、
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

## 開示･削除依頼への対応

1. [問い合わせフォーム](https://docs.google.com/forms/d/e/1FAIpQLSdgfRss7sVtDRWDtao-zDIfPV3f_jzb_b5umTL6CDnu2GB4Qw/viewform?hl=ja&usp=pp_url&entry.1319282868=NoodleMap)で受け付けます。公開Issueやログに個人情報を転記しません。フォームの確認済みアドレスと登録情報を照合し、アドレス変更や再割り当てが疑われる場合はログイン中の本人に非公開で追加確認します。メールアドレスだけで他人のデータを開示･削除しません。
2. 対象のユーザーIDとGoogleの固定IDを確認します。管理者の場合は先に管理者設定を切り替え、再起動します。削除前に最新バックアップを確認し、書き込みを止めます。オフラインのコピーで試した後、パラメーターをバインドできるSQLiteクライアントで以下を実行します。対象が1人であることを確認できなければロールバックします。

```sql
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;
CREATE TEMP TABLE deletion_target AS
  SELECT id, google_sub FROM users WHERE id = :user_id AND google_sub = :subject;
DELETE FROM api_tokens WHERE user_id IN (SELECT id FROM deletion_target);
DELETE FROM sessions WHERE user_id IN (SELECT id FROM deletion_target);
UPDATE legacy_admin SET email = NULL, google_sub = NULL
  WHERE google_sub IN (SELECT google_sub FROM deletion_target);
DELETE FROM users WHERE id IN (SELECT id FROM deletion_target);
SELECT changes();
DROP TABLE deletion_target;
PRAGMA foreign_key_check;
```

3. 最後の削除件数が1件で外部キー違反が0件なら`COMMIT`、それ以外なら`ROLLBACK`します。サービス再開後に新しいバックアップを確認します。
4. 写真や食事記録の削除依頼では、対象の画像ID、食事記録ID、関連店舗IDを先に控え、管理画面で対象を削除します。元画像･サムネイルと、OGPバケットの`og/meal-records/<記録ID>/`･`og/shops/<店舗ID>/`配下にある該当写真入りの旧カードを確認し、残存分を削除します。該当URLのCDNキャッシュをパージし、旧URLから写真が取得できないことを確認します。SNS側のキャッシュは必要に応じて各社に更新を依頼します。

復元時の再適用に備え、削除日時と対象の種類、必要なID(アカウントならユーザーID、写真･食事記録なら上記の該当ID)だけをDBとは別に非公開で管理します。作業用コピーと不要になったフォーム回答は対応後すぐに削除し、削除前の復元用コピーがすべて失効したら再適用用の記録も消します。

### 削除記録を保管する

管理画面の操作やSQLによる削除と併せて、対応者が非公開のJSONファイルに記録します。DBの退避先･公開ストレージ･Gitの管理下に置かず、運用担当者だけが読み書きできる場所に保管してください。初回だけ空の配列`[]`で作成します。複数人で同時に編集しないでください。

削除1件につき次のいずれかの形で入力します。日時にはタイムゾーンを付けます。店舗や写真がない場合も対応する配列には`[]`を指定します。

```json
{"type":"account","deletedAt":"2026-12-25T09:00:00Z","userId":"aaaaaaaa-1111-4222-8333-444455556666"}
```

```json
{"type":"photo","deletedAt":"2026-12-25T09:00:00Z","imageId":"bbbbbbbb-1111-4222-8333-444455556666","mealRecordId":"cccccccc-1111-4222-8333-444455556666","shopIds":["dddddddd-1111-4222-8333-444455556666"]}
```

```json
{"type":"meal_record","deletedAt":"2026-12-25T09:00:00Z","mealRecordId":"cccccccc-1111-4222-8333-444455556666","imageIds":["bbbbbbbb-1111-4222-8333-444455556666"],"shopIds":["dddddddd-1111-4222-8333-444455556666"]}
```

JDK 21でサーバーの実行用JARを使います。ローカルでは`server/`の`./gradlew buildFatJar`で作る`build/libs/*-all.jar`、コンテナでは`/app/app.jar`です。`JAR`、`LEDGER`、`EVENT`にはそれぞれJAR、削除記録、1件の入力用ファイルのパスを設定します。入力ファイルは登録後すぐに削除します。

```sh
umask 077
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt record "$LEDGER" < "$EVENT"
```

`record`はUTCと小文字UUIDにそろえ、同じ記録があれば重ねて登録しません。記録先と同じ場所に拡張子`.lock`を追加したファイルを作り、ほかの書き込みが進行中なら中止します。記録先が空ファイルや不正なJSONの場合も中止します。

作成時刻やアップロード時刻とDBの読み取り時点はずれるため、復元時には保管中の全件をIDで照合します。写真の所属先が記録と異なる場合や、大小文字だけが違う候補が複数ある場合は処理を中止し、削除依頼の記録と突き合わせます。公開時には下書きと異なるIDが発行されるため、公開前の下書きは別途非公開の環境で確認してください。

復元前に、非公開の作業ディレクトリに置いたダウンロード済みの圧縮ファイルを`ARCHIVE`で指定して検証できます。`verify`は一時コピーだけに既存のマイグレーションと削除を適用し、検証後に破棄します。

```sh
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt verify "$ARCHIVE" "$LEDGER"
```

## 破損時のリストア

### 1. バックアップ一覧を確認（ローカルから）

`prefix`は実際の保存先に合わせます。既定の保存先を一覧にする例です。

```sh
prefix=db-backup
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws --endpoint-url "$R2_ENDPOINT" --region auto \
  s3 ls "s3://$BACKUP_R2_BUCKET/$prefix/" --recursive
```

### 2. Renderのサービスを停止

Renderダッシュボード → `noodle-map-backend` → **Suspend Service**

> Render Shellはサービス起動中にしか使えず、停止すると切断されることがあります。作業前に接続手段を確認し、可能であれば本番DBに触れる前に別コピーで復元と整合性確認を試してください。`sqlite3`と`aws`がコンテナに無い場合は、それらを備えた別環境または永続ディスクを扱える手段で実行してください。

### 3. ShellでR2から復元

```sh
set -euo pipefail

# サービス停止後に現在のDBとWALサイドカー(-wal/-shm)をまとめて退避
umask 077
backup_dir=$(mktemp -d /work/db-data/backup-before-restore.XXXXXXXX)
printf '%s\n' "$backup_dir"
cp /work/db-data/noodle_map.db "$backup_dir/"
for suffix in -wal -shm; do
  sidecar="/work/db-data/noodle_map.db$suffix"
  if test -f "$sidecar"; then cp "$sidecar" "$backup_dir/"; fi
done

# R2から復元したいバックアップをダウンロード(KEYは一覧に出た実際のオブジェクトキー)
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws --endpoint-url "$R2_ENDPOINT" --region auto \
  s3 cp "s3://$BACKUP_R2_BUCKET/KEY" /work/db-data/noodle_map.db.gz

# 別ファイルへ解凍し、既存DBを置き換える前に空ファイルでないこと･整合性･主要テーブルを確認
gzip -dc /work/db-data/noodle_map.db.gz > /work/db-data/noodle_map.db.restored
rm /work/db-data/noodle_map.db.gz
test -s /work/db-data/noodle_map.db.restored
test "$(sqlite3 /work/db-data/noodle_map.db.restored "PRAGMA integrity_check;")" = "ok"
test "$(sqlite3 /work/db-data/noodle_map.db.restored "SELECT count(*) FROM shops;")" -gt 0

```

保管中の削除依頼をすべて非公開の記録と照合し、復元用DBで削除を再適用します。

- アカウントは記録したユーザーIDで特定します。上の削除SQLの`deletion_target`を作る条件を、復元時に限り`WHERE id = :user_id`とし、対応するセッション、APIトークン、管理者設定、ユーザーを削除します。`legacy_admin`がない世代ではその更新だけを省きます。登録前のバックアップでは対象が0件でも正常です。対象の残存が0件で外部キー違反がなければコミットします。
- 写真は画像IDで、食事記録は記録IDで対象を特定し、残っていれば削除します。

すべての対象が消えていることと、`PRAGMA foreign_key_check`の結果が空であることを確認し、復元用DBの接続をすべて閉じます。

```sh
set -euo pipefail
test -s /work/db-data/noodle_map.db.restored
test "$(sqlite3 /work/db-data/noodle_map.db.restored "PRAGMA integrity_check;")" = "ok"
test "$(sqlite3 /work/db-data/noodle_map.db.restored "SELECT count(*) FROM shops;")" -gt 0
violations=$(sqlite3 /work/db-data/noodle_map.db.restored "PRAGMA foreign_key_check;")
test -z "$violations"
test ! -s /work/db-data/noodle_map.db.restored-wal

# 上の確認をすべて通った後、古いWALサイドカーを消して原子的に置換
rm -f /work/db-data/noodle_map.db-wal /work/db-data/noodle_map.db-shm
mv /work/db-data/noodle_map.db.restored /work/db-data/noodle_map.db
```

`set -euo pipefail`により、退避･ダウンロード･解凍･非空確認･`integrity_check = ok`･`shops`件数確認のいずれかが失敗した時点で停止し、既存DBとWALサイドカーを触りません。

### 4. サービスを再開

Renderダッシュボード → **Resume Service**

`/health`と復元データを確認したら、今回の`backup_dir`に退避したDB･WAL･SHMとそのディレクトリを削除します。途中で失敗した場合も、不要な`.gz`や`.restored`は直ちに削除します。復旧のために退避分の保管を続ける場合は、保管場所と削除期限を非公開で記録し、復旧完了時か退避から90日後の早い方までに手動で削除します。永続ディスクにはR2の自動削除が適用されません。
