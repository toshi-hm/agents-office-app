# リリースの署名（GitHub Actions）

リリースのビルドと署名を GitHub Actions で行い、このMacへは鍵を使わずに配置します。キーチェーンの確認の代わりに、持ち主が GitHub で承認します。

## 流れ

1. `package.json` の `version` を上げる PR を main にマージする。
2. main のそのコミットにタグ `v<version>` を付けて push する（`git tag v0.2.2 origin/main && git push origin v0.2.2`）。
3. 「Build macOS App」がウィジェット込みでアプリをビルドする。タグが `package.json` の版と違うときや、コミットが main に無いときは、ここで止まる。
4. 署名のジョブが Environment `release` の承認待ちになる。持ち主に通知が届くので、GitHub（スマホのアプリでも可）で実行の内容を確かめて承認する。
5. 承認後、証明書を一時キーチェーンに読み込み、`bun run install:mac` と同じ署名をする。アプリ本体は証明書、ウィジェットと再読み込み用ライブラリは ad-hoc。続けて更新用の署名をし、GitHub Release に公開する。
6. このMacで `bun run update:mac` を実行し、`~/Applications/Agents Office.app` を置き換える。

承認は「エージェントが変えたアプリに、macOS の許可を引き継がせない」ための関門です。承認する前に、実行の対象コミットが main のマージ済みのコミットかを確かめます。証明書が使えるのは承認後のジョブだけで、ビルドのジョブには渡りません。

`bun run release`（このMacで署名して公開）もそのまま使えます。公開済みのタグでは、ワークフローは署名と公開をしません。

## このMacへの配置: `bun run update:mac`

```sh
bun run update:mac          # 最新のリリース
bun run update:mac v0.2.2   # 版を指定
```

1. 今のアプリの証明書を読み取り、`gh release download` で Release のアプリを取得する。
2. Release のアプリが同じ証明書で署名され、アプリID が `jp.toshihm.agents-office` であることを `codesign` で確かめる。違えば置き換えない。
3. Agents Office が起動中なら（メニューバーに常駐しているだけのときも）終了する。
4. 今のアプリをゴミ箱に移してから置き換え、置き換えた後にもう一度確かめる。失敗したら元のアプリを戻す。
5. 3 で終了していたら、アプリを起動し直す。置き換えに失敗したときは、元のアプリを起動する。

キーチェーンの鍵は使いません。今のアプリが ad-hoc 署名のときや、アプリが無いときは、照合する証明書の SHA-1 を `AGENTS_OFFICE_CERT_SHA1` で指定します。

## 持ち主がする準備

一度だけ行います。エージェントには任せません（鍵を扱うため）。

### 1. 証明書と鍵を .p12 に書き出す

1. キーチェーンアクセスで「ログイン」キーチェーンの「自分の証明書」を開く。
2. 「Agents Office Local Signing」（左の三角を開くと秘密鍵が付いている）を選び、右クリックで「書き出す」を選ぶ。
3. ファイルフォーマット「個人情報交換（.p12）」で保存し、パスワードを付ける。

### 2. Environment `release` のシークレットに登録する

```sh
bun run release:secrets ~/Desktop/Agents-Office-Local-Signing.p12
```

次の3つを登録します。値は画面に出しません。

| シークレット | 中身 |
| --- | --- |
| `MACOS_CERTIFICATE_P12` | .p12 を base64 にしたもの |
| `MACOS_CERTIFICATE_PASSWORD` | .p12 のパスワード（gh が入力を求める） |
| `TAURI_SIGNING_PRIVATE_KEY` | キーチェーンの「Agents Office Updater Key」。アプリ内の更新の検証に使う |

途中でキーチェーンの確認が1回出ます。「許可」を選びます（「常に許可」は選ばない）。手で登録する場合は `gh secret set <名前> --env release` を使います。

登録が終わったら .p12 のファイルを削除します。シークレットが無いまま承認すると、署名のジョブは足りないシークレットの名前を出して止まります。

### 3. Environment の設定

`release` には、持ち主（toshi-hm）が必須の承認者として設定されています。デプロイできるのは `v*` のタグだけです。確認は「Settings」→「Environments」→「release」で行います。

## 注意

- GitHub の承認は、持ち主のトークンを持つプログラムからも API で行えます。エージェントが持ち主と同じ GitHub アカウントで動く場合、関門の強さはエージェントがその API を呼ばないことに依存します。
- 承認待ちの間にタグが別のコミットへ動かされた場合、署名のジョブは公開せずに止まります。ただし最後の確認から公開までの短い間に動かされると防げず、Release のソースのアーカイブが署名したアプリと別のコミットになり得ます。タグの書き換えと削除そのものを防ぐには、「Settings」→「Rules」→「Rulesets」で `v*` のタグの更新と削除を禁止します（未設定。持ち主が判断する）。
- 公開の途中で失敗して下書きの Release が残った場合、再実行すると署名のジョブが下書きを消して作り直します。
- 証明書の有効期限が切れたら、作り直して `.p12` を登録し直します。証明書が変わると macOS の許可はやり直しになり、`update:mac` は新しい証明書を拒みます（`AGENTS_OFFICE_CERT_SHA1` で新しい証明書を指定する）。
