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
本番の`BACKUP_R2_PREFIX`は`db-backup`です。前後の空白と`/`を除き、未設定や空なら`db-backup`を使います。意図しない保存先への送信を防ぐため、パスの一部が`.`や`..`の場合や制御文字が残る場合は起動できません。キーの日付と時刻は取得開始時のUTCです。バックアップの保存期限が写真に適用されないよう、バックアップ用バケットは公開画像用や下書き画像用と分けます。いずれかと共用している場合は起動できません。
`BACKUP_R2_BUCKET` が未設定の場合はローカルの `BACKUP_PATH`（既定値は `DB_PATH.bak`）だけに保存します。
`BACKUP_PATH`はDB本体とその`-wal`･`-shm`･`-journal`を避け、同じディレクトリで一時ファイルを作成して原子的に置き換えられる場所にします。
R2に送るときは、同じディレクトリにローカルのスナップショットと圧縮ファイル1個を置ける容量が必要です。圧縮ファイルは送信完了時も送信失敗時も削除します。
作成したコピーが`PRAGMA integrity_check`に失敗した場合、ローカルの前回分を残し、R2には送信しません。旧DBの外部キー違反は起動時と同様に警告し、オフラインで調査できるように行を残して保存します。外部キー違反があるコピーはそのままでは復元できません。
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

1件のJSONオブジェクトに同じ項目を複数回書いた場合や、同じ写真IDに異なる食事記録IDが指定された場合は、追記と復元の両方を中止します。店舗IDと写真IDの配列は、順序･重複･UUIDの大小文字の違いを無視して照合します。削除時刻が異なる記録は別々に残します。

作成時刻やアップロード時刻とDBの読み取り時点はずれるため、復元時には保管中の全件をIDで照合します。写真の所属先が記録と異なる場合や、大小文字だけが違う候補が複数ある場合は処理を中止し、削除依頼の記録と突き合わせます。削除対象と同じIDの下書きや下書き写真が残る場合も、自動削除せずに処理を中止します。公開時には下書きと異なるIDが発行されるため、公開前の下書きは別途非公開の環境で確認してください。

旧DBの管理者がまだ固定されていないとき、同じメールアドレス(大文字･小文字の違いを含む)を持つ複数のアカウントから1人だけが残ると、初回起動時にその人が管理者に選ばれる可能性があります。削除の再適用で新たに管理者候補が生じた場合は復元を中止します。管理者の本人確認を行い、管理者の紐付けが確定した世代のバックアップを使用してください。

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

> サービスを停止するとRender Shellは切断されることがあります。作業前に停止中の永続ディスクへアクセスできることを確かめ、別コピーで復元と整合性確認を試してください。

### 3. バックアップのダウンロードと検証

サービス停止中に永続ディスクへアクセスできる環境で実行します。ダウンロードにはAWS CLI、復元にはJava 21と対象バージョンの実行用JARを使います。`KEY`には一覧にある実際のキーをプレフィックスから指定します。`LEDGER`には最新の非公開の削除記録を指定してください。記録を紛失した場合は復元を中止します。

```sh
set -euo pipefail
umask 077
work=$(mktemp -d /work/db-data/restore-download.XXXXXXXX)
ARCHIVE="$work/snapshot.db.gz"
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws --endpoint-url "$R2_ENDPOINT" --region auto \
  s3 cp "s3://$BACKUP_R2_BUCKET/$KEY" "$ARCHIVE"
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt verify "$ARCHIVE" "$LEDGER"
```

DBを開いているアプリ･SQLiteクライアントがないことを確認します。対象のパスとバックアップを照合し、停止したサービスのDBだけを指定して実行します。

```sh
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt replace-stopped \
  "$ARCHIVE" "$LEDGER" /work/db-data/noodle_map.db
```

`replace-stopped`は毎回新しい作業ディレクトリに解凍し、既存のマイグレーションを復元用コピーだけに適用してから、削除を1つのトランザクションで再適用します。置換時はDBを1ファイルにまとめます。サービスが再起動時にWALを有効にします。

下書きと公開済みの食事記録を同じテーブルに保存しているDBで、下書きに写真が紐づいている場合は検証を中止します。写真を失わないよう、元の圧縮ファイルを保管し、非公開のコピーで写真と下書きの対応を確認してください。写真を非公開ストレージへ移す作業が必要です。

マイグレーション番号に加え、同じビルドで作った空のDBとテーブル･列･外部キー･インデックス名･トリガー名を照合します。削除の照合ではUUIDの大小文字を区別しません。再適用後に大文字や不正な形式のUUIDが残っている場合、通常の更新で対象行を特定できないため置換を中止します。元ファイルは保持し、別のコピーでIDの重複と参照関係を調べてください。

削除の再適用後に残る公開済みの食事記録は、少なくとも1店舗または会場に紐付いている必要があります。下書きは両方とも未設定でも復元できます。

公開済みの食事記録のメニューは1件の記録につき10品までです。空白だけの名前、読み取り時に文字化けする名前、小数の価格など、再保存すると内容が変わるデータがあれば置換を中止します。

店舗名やメモなどの`TEXT`列にバイナリ値や不正なUTF-8が残っていた場合は、読み込み時の文字化けを避けるため、テーブルと列を示して置換を中止します。

下書きの店舗ID･評価対象の店舗ID･メニューも読み取れることを確認します。店舗IDが重複する場合や評価対象に下書きにない店舗が含まれる場合は、元のデータを保持して中止します。下書きの保存後に削除された店舗のIDは残します。

公開写真と下書き写真は、原寸とサムネイルの保存先が親の記録IDと写真IDに一致し、幅･高さが1〜2048pxの整数であることを確認します。サムネイルが未生成でも復元できます。写真の実体がストレージに存在するかは別途確認してください。

SQLiteのページ数とページサイズから計算した長さが展開後のファイルサイズと一致しない場合も中止します。複数のバックアップを連結せず、1つの圧縮ファイルを指定してください。

- アカウントはユーザーIDで照合します。対象のセッション･APIトークンを削除し、そのユーザーのGoogleの固定IDに一致する管理者設定を解除します。登録前や削除済みなら何もしません。同じアドレスで登録し直した別IDのアカウントも維持します。
- 写真は画像IDと食事記録IDを照合します。食事記録の削除ではその写真･メニュー･店舗との関連･代表記録の選択も削除し、店舗や別の食事記録は残します。オブジェクトストレージとCDNは別途確認してください。

現行のDB本体と存在する`-wal`･`-shm`･`-journal`を同じ親ディレクトリの`backup-before-restore.*`に退避します。表示された退避先を非公開で控えます。置換直前に復元用DBの整合性･スキーマ･店舗の存在と座標の範囲･外部キー･削除対象の残存･サイドカーの有無と、退避したファイルの内容を再確認します。すべて通った場合だけ古いサイドカーを外し、DB本体を原子的に置き換えます。
読み取り専用で開いたDBでは`CHECK`制約の違反を見落とす場合があります。置換直前の検査では、復元用の一時コピーを書き込み可能な状態で開き、`PRAGMA query_only`で検査中のSQLによる変更を禁止します。

検査の失敗時は現行DBとサイドカーに触れません。置換時に例外が発生した場合は取り外したサイドカーの復旧を試みます。異常終了や復旧失敗の場合はサービスを停止したまま、元のDBとサイドカーの組み合わせを退避先と照合し、必要なら一式を元に戻します。別世代のWALを復元したDBと組み合わせないでください。

### 4. サービスを再開

Renderダッシュボード → **Resume Service**

`/health`と復元データを確認したら、今回の退避先とダウンロードに使った非公開の作業ディレクトリを削除します。途中で失敗した場合も不要なコピーはすぐに削除します。復旧のために退避分の保管を続ける場合は、保管場所と削除期限を非公開で記録し、復旧完了時か退避から90日後の早い方までに手動で削除します。永続ディスクにはR2の自動削除が適用されません。
