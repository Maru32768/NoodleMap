# ホスティング構成とクラウド移行手順

NoodleMapのエッジ(Cloudflare Proxy / OGP Worker)とストレージ(Cloudflare R2の4バケット+Terraform stateバケット)はホスティング先から独立しています。アプリ本体(フロント静的配信+Kotlin/Ktor+SQLite)はCI変数`DEPLOY_TARGET`でデプロイ先(`gce`または`render`)を切り替えます。

## 構成の概要(Google Cloud GCE)

* **プロジェクト･ゾーン**: `alpine-keep-446207-e3` / `asia-northeast1-a`(東京)
* **VM**: `e2-micro`(Debian 12、1GiB RAM + 1.5GiB swapfile、OS Login有効)
* **ディスク**: ブートPD(`pd-balanced` 15GiB)とSQLiteデータ用PD(`pd-balanced` 10GiB、`/mnt/disks/data`にUUIDマウント、`prevent_destroy = true`)を分離
* **ネットワーク**: 専用VPC(`noodle-map-vpc`)。TCP 22はGCP IAP(`35.235.240.0/20`)のみ、TCP 443はCloudflare公開IPv4帯のみ許可
* **TLS･配信**: ホストの`nginx-light`がCloudflare Origin CA証明書とAuthenticated Origin Pulls(mTLS)を終端し、`/srv/noodle-map/web/current`からフロントを無停止シンボリックリンク配信、`/api/*`を`127.0.0.1:8888`のKtorコンテナへ中継
* **バックアップ**: DBと写真を毎日Google Cloud Storageの非公開バケット2つへ複製(`docs/sqlite-remote-access.md`参照)
* **監視**: VMのタイマーとCloudflare Workerが5分ごとに見張り、異常をDiscordへ通知(`docs/monitoring.md`参照)

---

## 1. Google Cloud初回ブートストラップ

Workload Identity Federation(WIF)自体を作成する初回applyだけは、管理者アカウントのApplication Default Credentials(ADC)またはGoogle Cloud Shellから実行します。

### 1-1. 基盤APIの有効化と初回apply

```sh
gcloud config set project alpine-keep-446207-e3
gcloud services enable \
  serviceusage.googleapis.com \
  cloudresourcemanager.googleapis.com \
  oslogin.googleapis.com
gcloud auth application-default login

cd terraform
terraform init
# 通知先のDiscordのウェブフック(docs/monitoring.md)。無いとplanが失敗する
export TF_VAR_discord_webhook_url="https://discord.com/api/webhooks/..."
terraform apply -var="enable_gcp=true"
```

出力される以下の値を控え、直後にGitHubの**Environment `terraform`**へVariablesを登録します(後続のCI `terraform`ジョブが`enable_gcp=false`で削除planを出すのを防ぐため、`BACKEND_ORIGIN`だけはカットオーバーまでRenderのまま据え置きます)。

* `ENABLE_GCP=true`
* `GCP_PROJECT_ID=alpine-keep-446207-e3`
* `GCP_WIF_PROVIDER=<gcp_wif_provider_name>`
* `GCP_TERRAFORM_SERVICE_ACCOUNT=<gcp_terraform_service_account_email>`
* `BACKEND_ORIGIN=https://noodle-map-backend.onrender.com`

同じEnvironmentのsecretには、通知先のDiscordのウェブフックを`DISCORD_WEBHOOK_URL`として登録します(`docs/monitoring.md`参照)。無いとCIの`terraform`ジョブが失敗し、デプロイも止まります。

### 1-2. VMへのTLS証明書･秘密環境変数と復元用イメージの事前準備

公開リポジトリのTerraform stateやplanログに秘密値を含めないため、TLS秘密鍵と`/etc/noodle-map/server.env`はIAP SSH経由でVMへ直接配置します。

1. Cloudflareダッシュボードで`noodle-map.marulabs.dev`用の**Origin CA証明書**(PEM + 秘密鍵、15年)を発行し、[Authenticated Origin Pulls CA証明書](https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem)を取得します。
2. VMへIAP SSHで接続し、以下のパスに権限`0600`(root所有)で配置します。

```sh
gcloud compute ssh noodle-map-vm \
  --project=alpine-keep-446207-e3 \
  --zone=asia-northeast1-a \
  --tunnel-through-iap
```

* `/etc/noodle-map/ssl/origin.pem`: Origin CA証明書
* `/etc/noodle-map/ssl/origin.key`: Origin CA秘密鍵(`chmod 600`)
* `/etc/noodle-map/ssl/cloudflare-aop-ca.pem`: Cloudflare AOP CA証明書
* `/etc/noodle-map/server.env`: `deploy/server.env.example`をもとに秘密値を記入(`chmod 600`)
  * **重要**: 初回DBリストアが完了するまでは`BACKUP_R2_BUCKET=`を空にしておき、空DBが本番R2バックアッププレフィックスへ送信されるのを防ぎます。

3. Renderを止める前に、初回DBリストアで使う`server`イメージをArtifact Registryへpushし、VM側へpullしておきます(カットオーバー中の停止時間を最小化するため)。

```sh
# ローカルまたはCloud Shellからイメージをpush
gcloud auth configure-docker asia-northeast1-docker.pkg.dev --quiet
docker buildx build --provenance=false --push \
  -t "asia-northeast1-docker.pkg.dev/alpine-keep-446207-e3/noodle-map/server:bootstrap" \
  ./server

# GCE VM上でメタデータトークンを使ってpull
TOKEN="$(curl -fsSL -H 'Metadata-Flavor: Google' 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' | tr -d '\r\n' | sed -n 's/.*"access_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
printf '%s' "$TOKEN" | sudo docker login -u oauth2accesstoken --password-stdin https://asia-northeast1-docker.pkg.dev
sudo docker pull asia-northeast1-docker.pkg.dev/alpine-keep-446207-e3/noodle-map/server:bootstrap
```

---

## 2. 本番カットオーバー手順(Render → GCE)

1. **書き込みの凍結**: 管理画面およびAPIトークンからの更新を止めます。
2. **最終バックアップの取得**: 稼働中のRenderに対して手動バックアップを実行し、Renderのログに出力されたR2オブジェクトキー(`db-backup/YYYY/MM/DD/noodle_map-....db.gz`)を控えます。

```sh
curl --fail-with-body -X POST \
  -H 'Content-Type: application/json' \
  --cookie 'noodle_map_session=YOUR_ADMIN_SESSION_TOKEN' \
  https://noodle-map.marulabs.dev/api/v1/auth/admin/backups
```

3. **Renderの停止**: Renderダッシュボードで`noodle-map-backend`を**Suspend**します(以降、旧環境からのR2バックアップ送信も止まります)。
4. **GCEでの初回DB導入**: GCE VM上で対象スナップショット(`$KEY`)をR2から一時ディレクトリへ取得し、非公開の削除記録(`ledger.json`、削除履歴がなければ`[]`)を用意して`/mnt/disks/data/noodle-map/noodle_map.db`へ導入します(`docs/sqlite-remote-access.md`参照)。完了後、一時ディレクトリは削除します。

```sh
set -euo pipefail
umask 077
WORK_DIR="$(mktemp -d /mnt/disks/data/restore.XXXXXXXX)"
SERVER_IMAGE="asia-northeast1-docker.pkg.dev/alpine-keep-446207-e3/noodle-map/server:bootstrap"

# R2から対象スナップショットを$WORK_DIR/snapshot.db.gzへ取得し、最新の削除記録を$WORK_DIR/ledger.jsonへ配置したうえで実行
sudo docker run --rm \
  --entrypoint java \
  -v /mnt/disks/data/noodle-map:/work/db-data \
  -v "$WORK_DIR":/restore \
  "$SERVER_IMAGE" \
  -cp /app/app.jar dev.marulabs.noodlemap.backup.RestoreKt \
  install-new /restore/snapshot.db.gz /restore/ledger.json /work/db-data/noodle_map.db

rm -rf "$WORK_DIR"
```

5. **バックアップ有効化とGCE配備**:
   * `/etc/noodle-map/server.env`に`BACKUP_R2_BUCKET=noodle-map-backups`を設定します。
   * GitHubの**Environment `terraform`**の`BACKEND_ORIGIN`を`https://noodle-map.marulabs.dev`に変更します。
   * GitHubの**Repository Variables**を設定します:
     * `DEPLOY_TARGET=gce`
     * `GCP_PROJECT_ID=alpine-keep-446207-e3`
     * `GCP_ZONE=asia-northeast1-a`
     * `GCE_INSTANCE_NAME=noodle-map-vm`
     * `GCP_ARTIFACT_REGISTRY_REPO=<gcp_artifact_registry_repository>`
     * `GCP_WIF_PROVIDER=<gcp_wif_provider_name>`
     * `GCP_DEPLOY_SERVICE_ACCOUNT=<gcp_deploy_service_account_email>`
     * `VITE_BASEMAP_PMTILES_URL=https://tiles.noodle-map.marulabs.dev/maps/japan-light-20251201-v1.pmtiles`
   * GitHub Actionsの`CI`ワークフローを`master`で`workflow_dispatch`(`force_deploy: true`)実行します(`terraform`ジョブでOGP Workerの`BACKEND_ORIGIN`更新も同時適用されます)。
   * 配備が終わると、VMの監視が5分ごとに動き始めます。GCSへの複製が一度も成功していない間は｢GCSへの複製が26時間以上成功していない｣が通知されるので、VMで`sudo systemctl start noodle-map-backup.service`を実行して最初の複製を済ませます。
6. **切替前のローカル疎通確認**: GCE VM上でループバック検証リスナー(`127.0.0.1:8080`)とKtor(`127.0.0.1:8888`)を確かめます。

```sh
curl -fsS http://127.0.0.1:8888/health
curl -fsSI -H "Host: noodle-map.marulabs.dev" http://127.0.0.1:8080/
curl -fsSI -H "Host: noodle-map.marulabs.dev" http://127.0.0.1:8080/admin
curl -fsS -H "Host: noodle-map.marulabs.dev" http://127.0.0.1:8080/api/v1/shops | head -c 200
```

7. **Cloudflare切替**:
   * CloudflareダッシュボードでSSL/TLSを**Full(Strict)**にし、**Authenticated Origin Pulls**を有効化します。
   * `noodle-map.marulabs.dev`のDNSレコードをGCEの`gcp_external_ip`へ向けるProxied Aレコードに変更します(AAAAレコードは置かない)。
   * 公開URLでの表示･Googleログイン･OGP出力(`curl -s "https://noodle-map.marulabs.dev/search?shop=<id>" | grep og:title`)を確認します。

---

## 3. 他プロバイダへのポータビリティ(Render復帰 / Fly.io等への移行)

ストレージ(R2)･エッジ(Cloudflare)･非秘密の共通設定(`deploy/server.common.env`)･DB移行形式(R2の`.db.gz` + `RestoreKt install-new`)を共通化しているため、ホスティング先は次の手順で切り替えられます。

### Renderへ戻す場合
1. GCEで書き込みを止めて手動バックアップ(`POST /api/v1/auth/admin/backups`)を取得し、GCEのKtorコンテナを停止します(`docker compose -f /srv/noodle-map/compose.yml stop`)。Google Cloud Storageへの写真の複製は、VMを動かしている間は続きます(DBはスナップショットが古くなるので送られず、毎回の実行は失敗になります)。VMを止めるときは、あとで削除する写真が複製先に残り続けないよう、`gcloud storage rm "gs://noodle-map-image-backups/**"`で論理削除にします。VMを動かしておくなら、`sudo systemctl disable --now noodle-map-monitor.timer`でVMの監視を止めます。止めないと、サーバーとバックアップの異常が通知され続けます。どちらの場合も｢VMからの報告が15分以上届いていない｣が1回届き、サイトを外から確かめる監視はそのまま続きます。
2. `render.yaml`はスタンバイ定義としてそのまま残っています。Render側で新規ディスクから始める場合(または起動中に旧DBが本番R2バックアップへ送信されないよう`BACKUP_R2_BUCKET`を一時的に外して起動し、Render Shell経由で取得･検証後にサービス停止状態で`replace-stopped`、もしくは新規ディスクへ`install-new`で導入)は、`docs/sqlite-remote-access.md`の手順でR2スナップショットを復元してから`BACKUP_R2_BUCKET=noodle-map-backups`を戻して再開します。
3. Cloudflare DNSをRenderへ戻し、Environment `terraform`の`BACKEND_ORIGIN`を`https://noodle-map-backend.onrender.com`へ、Repository Variableの`DEPLOY_TARGET`を`render`へ変更して`workflow_dispatch`(`force_deploy: true`)を実行します。

### Fly.io等の別コンテナ基盤へ移す場合
1. **バックエンド**: `server/Dockerfile`をそのまま使い、`deploy/server.common.env`の非秘密設定を`fly.toml`の`[env]`へ、`deploy/server.env.example`の秘密値を`fly secrets`へ転記します。永続ボリュームを`/work/db-data`にマウントし、初回起動前に`RestoreKt install-new`でR2最新スナップショットを導入してから`BACKUP_R2_BUCKET=noodle-map-backups`を有効化します。
2. **フロント**: `deploy/nginx/noodle-map-routes.conf`のルーティング規則をそのままコンテナまたはエッジ設定に転用するか、同一Machine内のNginxから配信します。
3. **CI切替**: `scripts/deploy-target.mjs`の`runners`に新しいターゲット関数を1つ追加し、`DEPLOY_TARGET`を切り替えます。不要になったGCPリソースは、複製用バケット2つを空にし、データPDとバケットの`prevent_destroy`を解除したうえで`terraform apply -var="enable_gcp=false"`によりCloudflare資産に影響を与えず撤去できます。
