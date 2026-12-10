# 共通字幕プレイヤー

`web-bml/caption` はB24字幕用の共通制御API、WASMバックエンド、Canvas表示、
HLSメタデータ変換を公開します。BMLブラウザー本体のインポートではWASMを読み込みません。
字幕描画にはlibaribcaptionのFreeTypeバックエンドを使います。

## 構成と使用例

```ts
import { CaptionPlayer, CaptionCanvas, createWasmCaptionBackend } from "web-bml/caption";

const view = new CaptionCanvas(container, () => player.requestRedraw());
const backend = await createWasmCaptionBackend({
    moduleUrl: new URL("/caption-wasm/aribcaption.mjs", location.href).href,
    fonts: [new Uint8Array(await (await fetch("/caption-wasm/KosugiMaru-Regular.ttf")).arrayBuffer())],
    profile: 8, // 8: Aプロファイル、18: Cプロファイル
    language: 1,
});
const player = new CaptionPlayer({
    backend,
    onFrame: frame => view.draw(frame),
    onSound: (track, sound) => { /* アプリ側でplayRomSoundなどを呼ぶ */ },
    onError: error => console.error(error),
});

// decodeTS({parsePES:true}) のPES・PCRイベントから、順序を保って渡す。
player.push(streamId, payload, pts90kHz);
const { width, height } = view.size();
player.updateTime(pcrMilliseconds, width, height);
player.setSettings({ showCaption: false, showSuperimpose: true, delayMs: 450 });
// シーク・選局時。以後の管理データを再び入力する。
player.reset();
// 破棄時
player.destroy();
view.destroy();
```

`CaptionPlayerAPI` がホストに依存しない共通の操作契約です。WebViewのネイティブ実装は
この契約をメッセージへ変換でき、`CaptionCanvas` にはネイティブから届いたRGBA画像も渡せます。
`CaptionBackend` は同期的に利用できるデコーダー／レンダラー向けの内部契約です。
現在の実装はWASM版のみで、WV2のネイティブブリッジ自体は変更していません。

### 入力と時計

- `push`: PESヘッダーを除いたB24ペイロード（0x80/0x81から始まる）と、33ビット・90kHzの生PTS。
  字幕はstream_id 0xBD、文字スーパーは0xBF。文字スーパーの生PTSは使用しません。
- `updateTime`: PCRをミリ秒に換算した時計。33ビットの折り返しを補正します。
  10秒を超える飛びは不連続としてデコーダーと表示を初期化します。
- `clock: "media"`: HTMLMediaElementの連続したミリ秒時計を使います。この場合は
  `pushAt(streamId, payload, ptsMs)` で同じ時計上の表示時刻を明示します。
  hls.jsのsample.pts（秒）、mpegts.jsのdata.pts（ミリ秒）はサンプルアダプターで換算しています。
- 最初の時計より前のPESは順序を維持してコピー・保留します。保留上限128件／8MiBで古い順に破棄し、
  各PESの上限は1MiBです。WASM側の字幕履歴にも256件の上限があります。録画全体を先読みせず逐次入力してください。
- 字幕のTIME/CSによる消去に加え、3分を超える無期限字幕も消去します。
  表示遅延は字幕／文字スーパーで独立しています。PRAは表示時計に合わせて一度だけ通知し、非表示時は鳴らしません。
- `requestRedraw` はCanvas交換・再表示用です。DPRや表示領域を変えたら新しい寸法で時刻を更新してください。

字幕と文字スーパーは別デコーダー・別Canvasです。リサイズと非表示→表示の切り替えでは、
libaribcaptionが「画像変更なし」を返しても再描画します。返却画像はWASMメモリーを参照しないコピーで、
straight alphaのRGBA8888です。Canvas表示時は領域同士をsource-overで合成します。

フォント、プロファイル、言語はバックエンド生成時に指定します。WV2側の縁取り・ルビ・DRCS置換などの
追加設定やTTML描画、ネイティブオーバーレイは今回のAPIには含めていません。

## WASMとフォントの準備

Node.js 22以降、CMake 3.28以降、Ninja、Git、Emscripten SDKが必要です。
SDKを有効にしてからリポジトリのルートで実行します。`CMAKE` 環境変数でcmake実行ファイルも指定できます。

```sh
npm ci
npm run build
npm run caption:prepare
npm -w example run build
npm -w example start
```

`caption:prepare` はlibaribcaptionの固定コミット
`6e44f44b11f6f8b1ab00077255e38bb230d9c23b` を `work/caption-wasm` に取得してビルドします。
生成物とライセンスを `example/dist/caption-wasm` に配置します。
exampleのprebuildも、生成物がない場合にこの準備を実行します。

すでにビルド済みのlibaribcaptionがある場合は、SDK不要でコピーできます。
コピー元はソース／FreeTypeのライセンスも残っているビルドディレクトリーを指定します。

```sh
npm run caption:prepare -- --from F:/VTemp/codex/libaribcaption/build-wasm/wasm
```

フォントには既存の `fonts/KosugiMaru-Regular.woff2` をTTFへ展開したものを使用します。
OSフォントや外部CDNへの実行時アクセスは不要です。別フォントや外字のフォールバックは
`fonts: [primary, fallback, ...]` で指定できます。配布時は各フォントの条件も確認してください。

サーバーは `/caption-wasm/` 以下の固定ファイルだけを公開し、WASMを `application/wasm` で配信します。
HTML/JS/WASM/フォントを同一オリジンに置けば、特別なCOOP/COEPヘッダーやSharedArrayBufferは不要です。
独自のCSPではWASM実行の許可が必要になる場合があります。

## サンプルの移行範囲

ローカルTS、mpegts.js、WebM、hls.js／ネイティブHLSのアダプターをWASMへ接続しています。
MP4とnull形式は従来どおり字幕を扱いません。aribb24.jsパッケージ依存は削除しましたが、
ID3のowner/description `aribb24.js` は既存ストリームとの互換性のため識別子として残しています。
ID3v2.3/v2.4のPRIV、Latin-1/UTF-8 TXXX、およびSafari形式のメタデータcueを扱います。
圧縮・暗号化・unsynchronisationを施したID3は対象外です。

サーバーが使用する既存の `arib-subtitle-timedmetadater` は管理データや第2言語をID3へ通さない制限があります。
今回の変更はこの変換器自体を置き換えていません。WASMバックエンドは届いた管理データを保持できますが、
元ストリームにしかない管理情報の完全な伝送には、今後サーバー側変換器の対応が必要です。

## テスト

```sh
npm run test:caption
npm -w example run build
# Linux/macOSでは初回のみ
npx playwright install --with-deps chromium
npm run test:caption:browser
```

単体テストは時計折り返し・遅延・初期PCR待ち・履歴上限・PRA・リセット・ID3境界チェックと、
実際のWASMによる日本語字幕／文字スーパー／期限切れを検証します。
ブラウザーテストは実際のサンプルHTTPサーバーとWASMを使い、初期化中の入力、非表示からの再表示、
消去、透過合成、破棄、production版ローカルページの読み込みを確認します。
Windowsではインストール済みEdge、それ以外ではPlaywright Chromiumを使用します。
実放送、各ブラウザーのネイティブHLS、長時間再生の保証を代替するものではありません。
