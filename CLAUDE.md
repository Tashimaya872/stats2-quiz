# 統計検定2級ドリル

統計検定2級の学習用 Web アプリ。HTML/CSS/JavaScript だけの静的サイト（ビルド不要）で、GitHub Pages で公開し、iPhone Safari の「ホーム画面に追加」で使う。サーバー・DB なし。学習記録は端末の localStorage に保存する。

利用者は Git / GitHub に不慣れ。操作のたびに「何をしているか」を短く日本語で説明すること。

## 構成

```
index.html               アプリ本体（1ページ。画面は js/app.js が描画）
css/style.css            スマホ優先のスタイル（ライト/ダーク対応）
js/app.js                出題・採点・記録・復習モード
data/categories.json     分野一覧 [{id, name, file, prefix}]（表示順）
data/<分野id>.json       分野ごとの問題（配列）
vendor/katex/            KaTeX 0.16.11（オフライン用に同梱。CDN は使わない）
icons/                   PWA / ホーム画面アイコン
manifest.webmanifest     PWA 設定
sw.js                    Service Worker（ネット優先、つながらなければ保存済みを使う）
tools/validate.py        問題データの検証スクリプト
tools/requirements.txt   検証用 Python ライブラリ（numpy, scipy）
.github/workflows/deploy.yml  push 時に 検証 → 合格なら Pages 公開
```

- 学習記録のキー：`stats2quiz.v1`。形式は `{ q: { 問題id: { c: 正解回数, w: 不正解回数, last: 1|0 } } }`。復習モードでは `last === 0` の問題を出題する。形式を変えるときは、古い記録を引き継ぐか、キーの番号を上げる。
- アプリ本体のファイルを追加・改名したら、`sw.js` の `CORE` を更新し、`CACHE` の番号を上げる。問題データの追加だけなら `sw.js` の変更は不要（`categories.json` から自動で読み込む）。
- 分野を追加するときは `data/categories.json` に1行追加し、新しい JSON ファイルを作る。`prefix` は他の分野と重ならないようにする。

## 問題データの形式

```json
{
  "id": "est-005",
  "category": "estimation",
  "difficulty": 2,
  "question": "問題文。数式は $...$（インライン）、$$...$$（別行）。\n で改行（段落）。",
  "choices": ["$53.92$", "$53.29$", "$69.60$", "$52.00$"],
  "answer": "$53.92$",
  "explanation": "途中式つきの解説。誤答の選択肢がなぜ誤りかも書く。",
  "verify": { "expr": "50 + stats.norm.ppf(0.975)*10/sqrt(25)", "value": 53.92, "tol": 0.005 }
}
```

| 項目 | 内容 |
|---|---|
| `id` | `<prefix>-<3桁の連番>`。全体で重複不可。既存の id は変えない（学習記録が id に紐づくため） |
| `category` | `categories.json` の `id`。ファイルの分野と一致させる |
| `difficulty` | 1（易）〜 3（難） |
| `choices` | 4〜5個。重複不可。アプリは表示時に毎回シャッフルする |
| `answer` | 正解の選択肢と**完全に同じ文字列** |
| `verify` | 計算問題では必須（下記） |

- JSON の中では LaTeX のバックスラッシュを `\\` と2つ重ねて書く（例：`"$\\bar{x}$"`）。
- `$` は1行の中で必ず閉じる。`$$...$$` は1行に書き、途中で改行しない。
- 別行の数式（`$$...$$`）は iPhone の幅（約 310px）に収まる長さにする。長い式は `$$= ...$$` で2行に分ける。

### verify（計算の検証）

`expr` は Python の式で、検証スクリプトが計算し直す。使える名前：`stats`（scipy.stats）、`np`、`math`、`sqrt`、`exp`、`log`、`comb`、`perm`、`factorial`、`ceil`、`floor`、`Fraction`、`abs`、`round`、`sum`、`min`、`max`、`len`、`range`、`str`。

- 数値の答え：`{"expr": ..., "value": 数値, "tol": 許容誤差}`。`expr` の結果と `value` が `tol` 以内で一致し、`answer` に含まれる最初の数値も `value` と一致し、ほかの選択肢の数値は `tol` より離れている必要がある。`tol` は表示している桁に合わせる（小数第2位まで表示 → `0.005`、整数 → `0`）。
- 分数の答え：`{"expr": "str(Fraction(...))", "expect": "5/36"}`。
- 判定（棄却する／しないなど）：`{"expr": "z > stats.norm.ppf(0.95)", "expect": true}`。

## 問題作成のルール

1. **オリジナルであること。** 過去問や市販の問題集の問題文・数値・選択肢を写さない、言い換えて使わない。統計検定2級の出題範囲に沿って、数値や設定は自分で考える。
2. **計算問題には必ず `verify` を付け**、scipy などで正解を計算し直して一致を確認する。分布表の値（1.96、2.262 など）も scipy で確かめる。
3. **解説には途中式を書き**、「なぜその答えになるか」がわかるようにする。よくある誤答（$n$ と $n-1$ の取り違え、片側と両側の取り違え、$\sqrt{n}$ の割り忘れなど）を選択肢に入れ、解説でその誤りを説明する。
4. 解説の中に書いた数値（誤答の説明に使った値も含む）も Python で確認する。
5. 用語は統計検定で一般的な表記に合わせる（不偏分散、標本平均 $\bar{x}$、有意水準、棄却域など）。
6. 1つの問題文だけで解けるようにする（「前問の設定で」は使わない。出題順がランダムなため）。

## 問題を追加するときの手順

例：「推定の問題を10問追加して」と頼まれた場合

1. `data/categories.json` で分野とファイルを確認し、対象のファイルの最後の id の続き番号で、形式どおりに問題を作る。
2. 検証スクリプトを実行する：
   ```bash
   .venv/bin/python tools/validate.py
   ```
   （`.venv` がなければ `python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt`）
3. エラーがあれば直して、成功（`✓ 検証成功`）するまで繰り返す。警告も確認する。
4. ローカルで表示を確認する：`python3 -m http.server 8765` を実行し、http://localhost:8765 をスマホ幅（375px）で開く。数式のはみ出しや KaTeX のエラー（赤字）がないかを見る。
5. 追加した問題の一覧（id・問題文の要約・正解）を利用者に見せ、**確認を取ってから** commit と push を行う。
6. push 後、GitHub Actions の結果を `gh run watch` などで確認する。検証が失敗すると公開されない。

## 公開の流れ

- `main` に push すると、`.github/workflows/deploy.yml` が `tools/validate.py` を実行し、成功したときだけ GitHub Pages に公開する。
- commit・push・リポジトリ設定の変更は、必ず利用者の確認を取ってから行う。
- 公開 URL：`https://<ユーザー名>.github.io/stats2-quiz/`
