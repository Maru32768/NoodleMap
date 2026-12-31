# 監視と通知

NoodleMapに異常が起きると、Discordに通知が届きます。VMの中と外の2か所で見張り、片方が黙ったときはもう片方が知らせます。本番をGCEで動かしているときの仕組みです。

## 仕組み

| 見張り | 動く場所 | すること |
|---|---|---|
| [`deploy/monitor/monitor.sh`](../deploy/monitor/monitor.sh) | VM(systemdのタイマーで5分ごと) | VMの状態を調べ、見つけた異常の一覧をWorkerへ送る。異常がなくても送る |
| [`edge/monitor-worker.js`](../edge/monitor-worker.js) | Cloudflare Worker(5分ごとのcron) | サイトを外から確かめる。VMの報告を受け取り、Discordへ通知する |

Discordへ通知するのはWorkerだけです。Workerは前回の状態をR2のバケット`noodle-map-monitor`に置き、異常が始まったとき(🔴)と解消したとき(🟢)にだけ通知します。同じ異常が続いている間は繰り返しません。

VMの報告は、VMの固定IPアドレスから届いたものだけを受け付けます。

## 通知される異常

VMが報告するもの:

| 通知の文 | 条件 |
|---|---|
| データディスクが…にマウントされていない | `/mnt/disks/data`がマウントされていない |
| ディスク使用率が…% | `/`か`/mnt/disks/data`の使用率が85%以上 |
| ディスク使用率を読めない: … | `df`が使用率を返さない |
| スワップ使用率が…% | スワップの使用率が50%以上(ふだんは5%ほど) |
| スワップが無効になっている | スワップが無い |
| VMが10分以内に起動した | VMが再起動した |
| サーバーのコンテナが10分以内に再起動した | コンテナが自分で再起動した。デプロイによる作り直しは含まない |
| カーネルが10分以内にメモリ不足でプロセスを止めた | カーネルのログにOOM killerの記録がある |
| サーバーが/healthに応答しない | `127.0.0.1:8888/health`が、40秒ほど再試行しても`ok`を返さない |
| DBのスナップショットが26時間以上更新されていない | サーバーの定期バックアップが動いていない |
| サーバーの定期バックアップが40分以内に失敗した | サーバーのログに、直近40分の`backup failed`がある。スナップショットの作成かR2への送信に失敗している。手動のバックアップと重なったときにも1回出る |
| GCSへの複製が26時間以上成功していない | [Google Cloud Storageへの複製](sqlite-remote-access.md#google-cloud-storageへの複製)が成功していない。複製を止めている間は調べない |

Workerが自分で見つけるもの:

| 通知の文 | 条件 |
|---|---|
| サイトが応答しない: … | `/`か`/api/v1/tags`が、2回続けて200を返さない。気づくまでに5〜10分かかる |
| VMからの報告が15分以上届いていない | VMが止まっているか、VMからCloudflareへ送れない |
| Workerの定期チェックが15分以上動いていない | Workerのcronが止まっている。VMの報告を受け取ったときに気づく |

再起動とメモリ不足の通知は、起きたことの記録です。10分ほどあとに解消の通知が届きます。

## 通知先を設定する

通知先はDiscordのウェブフックです。URLはGitHubのEnvironment `terraform`のsecret `DISCORD_WEBHOOK_URL`に置き、CIの`terraform`ジョブがWorkerのsecretとして渡します。このsecretが無いと`terraform`ジョブが失敗し、あとに続くデプロイも止まります。

1. Discordで、サーバー設定 › 連携サービス › ウェブフックを開き、通知したいチャンネルにウェブフックを作ってURLをコピーします。
2. URLを登録します。値は、表示される入力待ちに貼り付けます。

   ```sh
   gh secret set DISCORD_WEBHOOK_URL --env terraform
   ```

3. CIを手動で実行して、Workerに反映します。サーバーとフロントも再デプロイされるので、サーバーが数秒止まります。

   ```sh
   gh workflow run CI --ref master -f force_deploy=true
   ```

## 動いているかを確かめる

VMの直近の実行を見ます。`reported 0 problems`の行には、Workerのcronが最後に確かめた時刻と結果(`edge`)も出ます。

```sh
gcloud compute ssh noodle-map-vm \
  --project=alpine-keep-446207-e3 \
  --zone=asia-northeast1-a \
  --tunnel-through-iap \
  --command='sudo journalctl -u noodle-map-monitor.service -n 20 --no-pager'
```

通知が届くかを試すには、VMで存在しないデータディスクを調べさせます。異常が3件通知され、次の定期実行(5分以内)で解消が届きます。

```sh
sudo DATA_MOUNT=/nonexistent /srv/noodle-map/monitor.sh
```

Discordに送れなかったときのエラーは、Cloudflareのダッシュボードで`noodle-map-monitor`のログに残ります。

## リクエスト数のグラフ

管理画面の｢リクエスト数｣(`/admin/requests`)で、サーバーが応答したAPIリクエストの数を見られます。直近24時間は1時間ごと、直近30日は1日ごとの棒グラフで、成功(4xxと5xx以外)･4xx･5xxに分かれます。1日の区切りは、見ているブラウザのタイムゾーンの0時です。

- 数えるのは`/api/v1/`へのリクエストです。静的ファイルと`/health`は数えません。Workerの定期チェックは、`User-Agent: noodle-map-monitor`を付けて送るので数えません。
- サーバーに届かなかったリクエストは数に入りません。サーバーが止まっている間にNginxやCloudflareが返す502･504、Nginxが返す413、ブラウザやCloudflareがキャッシュから返した応答(記録の写真など)がこれにあたります。障害の間、5xxの棒は伸びません。
- `User-Agent: noodle-map-monitor`を付ければ、誰のリクエストでも数から外れます。
- サーバーは数をメモリに溜め、5分ごと、グラフを開いたとき、停止するときに、データディスクの`request_counts.db`へ書きます。アプリのDBとは別のファイルで、バックアップには含まれません。
- 30日より古い数は消えます。サーバーが異常終了すると、最後に書いてからの数(最大5分)は失われます。

## 限界

- Workerが報告の受け取りもcronも止めたときは、何も通知されません。
- Discordが受け取らなかった通知は、異常が続いていれば、次の実行(5分後)に送り直します。その前に解消した異常は通知されません。
- VMを意図して止めたときも、｢VMからの報告が15分以上届いていない｣が1回届きます。
- しきい値は[`monitor.sh`](../deploy/monitor/monitor.sh)の先頭で決めています。
