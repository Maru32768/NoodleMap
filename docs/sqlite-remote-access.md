# SQLiteデータへのリモートアクセス･リストア手順

本番環境(Google Cloud GCEまたはRender)でSQLiteのデータを直接参照･修正･リストアする方法をまとめます。

## 通常のデータ修正: リモートシェル接続

### Google Cloud(GCE)の場合

IAPトンネル経由でVMへSSH接続し、ホスト上の`sqlite3`でデータPD上のDBを開きます。

```sh
gcloud compute ssh noodle-map-vm \
  --project=alpine-keep-446207-e3 \
  --zone=asia-northeast1-a \
  --tunnel-through-iap

sudo sqlite3 /mnt/disks/data/noodle-map/noodle_map.db
```

### Renderの場合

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
正規化したプレフィックスとファイル名を合わせたキーは、[R2の上限](https://developers.cloudflare.com/r2/platform/limits/)に従いUTF-8で1,024バイト以内とします。年月日とファイル名に区切りを含めて81バイトを使うため、プレフィックスに使えるのは943バイトです。
`BACKUP_R2_BUCKET` が未設定の場合はローカルの `BACKUP_PATH`（既定値は `DB_PATH.bak`）だけに保存します。
`BACKUP_PATH`はDB本体とその`-wal`･`-shm`･`-journal`を避け、同じディレクトリで一時ファイルを作成して原子的に置き換えられる場所にします。
R2に送るときは、同じディレクトリにローカルのスナップショットと圧縮ファイル1個を置ける容量が必要です。圧縮ファイルは送信完了時も送信失敗時も削除します。
作成したコピーが`PRAGMA integrity_check`に失敗した場合、ローカルの前回分を残し、R2には送信しません。旧DBの外部キー違反は起動時と同様に警告し、オフラインで調査できるように行を残して保存します。外部キー違反があるコピーはそのままでは復元できません。
アプリ用トークンはバックアップ･OGP･食べた記録画像･下書き画像の4バケットへのObject Read & Writeに限定し、
Terraform state バケットは含めません。Terraform 用の `AWS_*` 認証情報とは分けてください。
旧 `BACKUP_R2_ENDPOINT`、`BACKUP_R2_ACCESS_KEY_ID`、`BACKUP_R2_SECRET_ACCESS_KEY` は削除してください。
旧 `S3_BUCKET`、`S3_PREFIX`、`AWS_REGION`、AWS 認証情報はバックアップには使用しません。
旧S3やR2の別の場所に残るコピーは本番の自動削除の対象外です。保存場所を棚卸しし、元の作成から90日を超えたバックアップを削除してください。必要な履歴を`db-backup/`に移す場合もコピー日から保管期間を延長せず、元の期限で削除してください。

起動時にバックアップし、以降は30分ごとにDBとローカルのスナップショットを確認します。スナップショットが消えたり、サイズや更新日時が変わったりした場合も再作成します。ファイルIDを取得できる環境では、その変化も検出します。ファイルの内容は比較しません。変更がなくても前回の成功から24時間後に再度保存します。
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

## Google Cloud Storageへの複製

R2での誤削除やCloudflareアカウントの喪失に備え、GCEのVMが毎日3時30分(日本時間)に、DBと写真をGoogle Cloud Storage(東京)の非公開バケットへ複製します。処理は[`deploy/backup/backup.sh`](../deploy/backup/backup.sh)、バケットと権限は[`terraform/modules/gcp-host/backups.tf`](../terraform/modules/gcp-host/backups.tf)で定義しています。本番をGCE以外で動かしている間は複製されません。

| 対象 | 複製先 | 残る期間 |
|---|---|---|
| DBのローカルスナップショット | `gs://noodle-map-db-backups/db-backup/` | 複製から88日 |
| 公開した写真 | `gs://noodle-map-image-backups/public/` | R2にある間と、R2から消えたあとの複製から89日 |
| 下書きの写真 | `gs://noodle-map-image-backups/draft/` | 同上 |

R2から消えた写真は、次の複製で論理削除(soft delete)になります。期限までは復元でき、早めに完全に消す方法はありません。DBと写真は同じ瞬間の複製ではないので、直前に追加や削除をした写真は、DBと食い違うことがあります。OGP画像と地図データは作り直せるので複製しません。

26時間以上成功しないと、Discordに通知が届きます([監視と通知](monitoring.md))。手で確かめるときは次のコマンドを使います。最後の行が`database=0 public=0 draft=0`なら成功です。

```sh
gcloud compute ssh noodle-map-vm \
  --project=alpine-keep-446207-e3 \
  --zone=asia-northeast1-a \
  --tunnel-through-iap \
  --command='sudo journalctl -u noodle-map-backup.service -n 40 --no-pager'
```

すぐに複製するときは、VMで`sudo systemctl start noodle-map-backup.service`を実行します。複製を止めるときと再開するときは、VMで次を実行します。止めた状態は、VMの再起動やデプロイのあとも続きます。

```sh
# 止める
sudo touch /etc/noodle-map/backup-paused && sudo systemctl stop noodle-map-backup.service
# 再開する
sudo rm /etc/noodle-map/backup-paused
```

- `database`が0以外: スナップショットが26時間以上更新されていないか、送信に失敗しています。前者ならサーバーのログで`backup:`の行を確かめます。
- `--max-delete threshold reached`: 1回に複製先から消すファイルは、公開と下書きのそれぞれで200個までです。原寸とサムネイルを別々に数えます。自分でまとめて削除したのなら、成功するまで複製を繰り返し実行します。残りを翌日以降に回すと、その分だけ長く残ります。覚えがなければ複製を止めて、R2の写真が消えた原因を調べます。

## 開示･削除依頼への対応

1. 依頼はGitHub IssuesかX(@Maru32768)に届きます。公開Issueやログに個人情報を転記しません。ログインできるのは管理者だけなので、アカウントの削除が要るのは、管理者を設定する前に作られたアカウントが残っている場合に限られます。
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

復元時の再適用に備え、削除日時と対象の種類、必要なID(アカウントならユーザーID、写真･食事記録なら上記の該当ID)だけをDBとは別に非公開で管理します。Google Cloud Storageの複製は、期限で消えるのを待ちます。写真の89日はR2から消した日ではなく複製先から消えた日に始まるので、削除の翌日に複製の成功を確かめ、その日付を控えます。複製を止めているときは、`gcloud storage rm`で対象を複製先からも消します。作業用コピーは対応後すぐに削除し、R2とGoogle Cloud Storageの両方で削除前の復元用コピーがすべて失効したら再適用用の記録も消します。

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

DBを開いているアプリ･SQLiteクライアントがないことを確認します。対象のパスとバックアップを照合し、停止したサービスの既存DBを置き換える場合は`replace-stopped`を実行します。

```sh
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt replace-stopped \
  "$ARCHIVE" "$LEDGER" /work/db-data/noodle_map.db
```

新規の空ボリューム(GCEのデータPDや移行先クラウドの新規ディスクなど、DB本体もサイドカーもまだ存在しない場所)へ初回導入する場合は`install-new`を実行します。既にDBファイルやサイドカーが存在する場合は上書きせず中止します。

```sh
java -cp "$JAR" dev.marulabs.noodlemap.backup.RestoreKt install-new \
  "$ARCHIVE" "$LEDGER" /work/db-data/noodle_map.db
```

`replace-stopped`は毎回新しい作業ディレクトリに解凍し、既存のマイグレーションを復元用コピーだけに適用してから、削除を1つのトランザクションで再適用します。置換時はDBを1ファイルにまとめます。サービスが再起動時にWALを有効にします。

下書きと公開済みの食事記録を同じテーブルに保存しているDBで、下書きに写真が紐づいている場合は検証を中止します。写真を失わないよう、元の圧縮ファイルを保管し、非公開のコピーで写真と下書きの対応を確認してください。写真を非公開ストレージへ移す作業が必要です。

マイグレーション番号に加え、同じビルドで作った空のDBとテーブル･列･`CHECK`制約の式･外部キー･インデックス･トリガーを照合します。削除の照合ではUUIDの大小文字を区別しません。再適用後に大文字や不正な形式のUUIDが残っている場合、通常の更新で対象行を特定できないため置換を中止します。元ファイルは保持し、別のコピーでIDの重複と参照関係を調べてください。

削除の再適用後に残る公開済みの食事記録は、少なくとも1店舗または会場に紐付いている必要があります。下書きは両方とも未設定でも復元できます。会場名を保存する場合は、前後に空白やBOMがない1〜100文字の名前が必要です。再保存時に名前が変わって別の会場に紐付くのを防ぎます。

店舗の公開メモと、食事記録･下書きの公開メモおよび非公開メモは、各2000文字までです。写真のキャプションは100文字までです。文字数はAPIと同じくUnicodeのコードポイントで数えます。

公開済みの食事記録と下書きのメニューは1件の記録につき10品までです。前後に空白やBOMが付いた名前、読み取り時に文字化けする名前、小数の価格など、再保存すると内容が変わるデータがあれば置換を中止します。

同じ食事記録の中で、店舗の表示順やメニューの表示順が重複している場合や整数でない場合は、復元を中止します。欠番は許容します。旧形式の下書きは、表示順を配列に変換する前に検査します。

店舗名やメモなどの`TEXT`列にバイナリ値や不正なUTF-8が残っていた場合は、読み込み時の文字化けを避けるため、テーブルと列を示して置換を中止します。店舗名が空文字の場合や、空白とBOM以外の文字を含まない場合も置換を中止します。

タグの名前･スラッグ･色が空白だけの場合や、表示順が符号付き32ビット整数に収まらない場合は置換を中止します。
店舗のリンクも、店舗ごとの件数、種類、URL、ラベルが編集時の条件を満たすか確認します。URLは2048文字まで、ラベルは100文字までです。URLかラベルの前後に空白がある場合や、ラベルが空文字の場合は再保存で値が変わるため置換を中止します。ラベルなしは`NULL`で表します。表示順は整数で、同じ店舗の同じ種類の中で重複がないことを確認します。種類が異なる場合は同じ番号を使えます。
営業時間のJSONを読み取れない場合や、営業時間･臨時休業の日付が保存時の条件を満たさない場合は置換を中止します。営業時間が未登録の店舗、日付をまたぐ営業、再開日が未定の休業は復元できます。
開店日･閉店日は先頭10文字が実在する日付(`YYYY-MM-DD`)か確認します。時刻を含む旧形式の日付は書き換えずに残します。

下書きの店舗ID･評価対象の店舗ID･メニューも読み取れることを確認します。店舗IDが重複する場合や評価対象に下書きにない店舗が含まれる場合は、元のデータを保持して中止します。下書きの保存後に削除された店舗のIDは残します。
下書きの更新番号は、次の編集後も64ビットの整数として照合できるよう、0以上かつ符号付き64ビット整数の最大値未満であることを確認します。

公開写真と下書き写真は、原寸とサムネイルの保存先が親の記録IDと写真IDに一致し、幅･高さが1〜2048pxの整数であることを確認します。写真は記録ごとに最大10枚です。表示順の重複や負数、小数、次の1枚を追加すると64ビット整数を超える値は受け付けません。削除で生じた欠番はそのまま残します。サムネイルが未生成でも復元できます。写真の実体がストレージに存在するかは別途確認してください。

SQLiteのページ数とページサイズから計算した長さが展開後のファイルサイズと一致しない場合も中止します。複数のバックアップを連結せず、1つの圧縮ファイルを指定してください。

- アカウントはユーザーIDで照合します。対象のセッション･APIトークンを削除し、そのユーザーのGoogleの固定IDに一致する管理者設定を解除します。登録前や削除済みなら何もしません。同じアドレスで登録し直した別IDのアカウントも維持します。
- 写真は画像IDと食事記録IDを照合します。食事記録の削除ではその写真･メニュー･店舗との関連･代表記録の選択も削除し、店舗や別の食事記録は残します。オブジェクトストレージとCDNは別途確認してください。

現行のDB本体と存在する`-wal`･`-shm`･`-journal`を同じ親ディレクトリの`backup-before-restore.*`に退避します。表示された退避先を非公開で控えます。置換直前に復元用DBの整合性･スキーマ･店舗の存在と座標の範囲･外部キー･削除対象の残存･サイドカーの有無と、退避したファイルの内容を再確認します。すべて通った場合だけ古いサイドカーを外し、DB本体を原子的に置き換えます。
読み取り専用で開いたDBでは`CHECK`制約の違反を見落とす場合があります。置換直前の検査では、復元用の一時コピーを書き込み可能な状態で開き、`PRAGMA query_only`で検査中のSQLによる変更を禁止します。

検査の失敗時は現行DBとサイドカーに触れません。置換時に例外が発生した場合は取り外したサイドカーの復旧を試みます。異常終了や復旧失敗の場合はサービスを停止したまま、元のDBとサイドカーの組み合わせを退避先と照合し、必要なら一式を元に戻します。別世代のWALを復元したDBと組み合わせないでください。

### 4. サービスを再開

Renderダッシュボード → **Resume Service**

`/health`と復元データを確認したら、今回の退避先とダウンロードに使った非公開の作業ディレクトリを削除します。途中で失敗した場合も不要なコピーはすぐに削除します。復旧のために退避分の保管を続ける場合は、保管場所と削除期限を非公開で記録し、復旧完了時か退避から90日後の早い方までに手動で削除します。永続ディスクにはR2の自動削除が適用されません。

## R2の写真やCloudflareを失ったときの復元

[Google Cloud Storageへの複製](#google-cloud-storageへの複製)から戻します。管理者のGoogleアカウントでログインした`gcloud`と、[rclone](https://rclone.org/)、`sqlite3`を使います。

### 1. DBを用意する

R2の写真だけを失い、本番のDBが無事なら、VMで`sudo sqlite3 /mnt/disks/data/noodle-map/noodle_map.db ".backup restored.db"`を実行し、できたコピーを`restored.db`として使います。WALにある直近の変更が抜けるので、DBファイルをそのままコピーしないでください。DBも失ったときは、複製を1つ選んで取得します。

```sh
gcloud storage ls -l gs://noodle-map-db-backups/db-backup/
gcloud storage cp gs://noodle-map-db-backups/db-backup/noodle_map-20270101T183000Z.db.gz snapshot.db.gz
```

[破損時のリストア](#破損時のリストア)の3と同じく、最新の削除記録を付けて`verify`と`install-new`を実行し、できたDBを`restored.db`として使います。

### 2. 戻す写真を決める

複製には、削除を依頼された写真が残っていることがあります。バケットを丸ごと戻さず、削除記録を適用したDBにある写真だけを戻します。

```sh
sqlite3 restored.db "SELECT storage_key FROM meal_record_images
  UNION SELECT thumb_storage_key FROM meal_record_images WHERE thumb_storage_key IS NOT NULL" > public-keys.txt
# 旧URLの写真。複製にないものは、あとの手順で無視される
sqlite3 restored.db "SELECT 'visits' || substr(storage_key, length('meal-records') + 1)
  FROM meal_record_images" > legacy-keys.txt
sqlite3 restored.db "SELECT storage_key FROM meal_record_draft_images
  UNION SELECT thumb_storage_key FROM meal_record_draft_images WHERE thumb_storage_key IS NOT NULL" > draft-keys.txt
```

公開すると写真のIDが変わるので、公開後に削除を依頼された写真は、公開前のDBの下書きには削除記録を適用しても残ります。DBも失ったときは、下書きを削除依頼と見比べ、該当する写真のキーを`draft-keys.txt`から除きます。

### 3. 複製先で消えた写真を復元する

R2から消えたあとに複製が動いていると、写真は複製先でも論理削除になっています。[複製を止めて](#google-cloud-storageへの複製)から、必要な写真だけを復元します。バケット全体を復元すると、削除を依頼された写真も戻り、その保管期間が延びます。

```sh
gcloud storage ls --soft-deleted --exhaustive 'gs://noodle-map-image-backups/public/**' \
  | sed 's|^gs://noodle-map-image-backups/public/||; s|#[0-9]*$||' | sort -u > deleted-keys.txt
sort -u public-keys.txt legacy-keys.txt | comm -12 - deleted-keys.txt \
  | sed 's|^|gs://noodle-map-image-backups/public/|' \
  | gcloud storage restore --read-paths-from-stdin --if-generation-match=0
```

最初のコマンドが`matched no objects`で終わったら、消えた写真はないので4に進みます。`--if-generation-match=0`は、消えていない写真を古い版で上書きしないための指定です。該当する写真は412のエラーになりますが、ほかの写真の復元は続きます。下書きの写真は、`public`を`draft`に、`public-keys.txt legacy-keys.txt`を`draft-keys.txt`に読み替えます。R2に戻し終えたら複製を再開します。

### 4. R2に戻す

戻し先は、元のR2か、S3互換の新しいストレージです。`Cache-Control`は複製に残らないので、送るときに付けます。

```sh
export RCLONE_CONFIG_GCS_TYPE='google cloud storage'
export RCLONE_CONFIG_GCS_BUCKET_POLICY_ONLY=true
export RCLONE_CONFIG_GCS_ACCESS_TOKEN="$(gcloud auth print-access-token)"
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"

rclone copy gcs:noodle-map-image-backups/public r2:noodle-map-meal-record-images \
  --files-from public-keys.txt --files-from legacy-keys.txt --checksum --header-upload 'Cache-Control: public, max-age=86400'
rclone copy gcs:noodle-map-image-backups/draft r2:noodle-map-meal-record-draft-images \
  --files-from draft-keys.txt --checksum --header-upload 'Cache-Control: private, no-store'
```

`copy`は、複製にない写真があっても失敗しません。次のコマンドで、戻せなかった写真のキーを表示します。

```sh
rclone lsf -R --files-only --fast-list r2:noodle-map-meal-record-images | sort -u | comm -13 - <(sort -u public-keys.txt)
```

別のストレージに移したときは、`deploy/server.common.env`の`R2_ENDPOINT`とバケット名、`MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL`、VMの`/etc/noodle-map/server.env`にある認証情報を変えます。Cloudflareのアカウントごと失ったときは、DNS、CDN、OGP Worker、Terraformのstateも作り直しが要ります。
