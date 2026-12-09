# PR 本文テンプレ

op-* スキル群が GitHub に投稿する PR・レビュー結果・post-check の本文テンプレの正本。Issue の本文テンプレと marker・ラベルは `issue-templates.md`。

---

## 共通ルール

- 本文の書き方 (日本語・`--body-file`・改行・footer・投稿済みコメントの扱い) は `issue-templates.md`「共通ルール」
- 見出し `残存リスク / follow-up` は op-scan `--from-merged-pr` がパースする。見出し名を変えない

---

## op-thread: PR テンプレ

読み手はコードを読まない人 (現場・運用・QA) とレビュアー。上から順に、利用者から見た話 → 技術の話の順に書く。

### PR タイトル

`<業務領域>: <利用者から見える変更> [#<issues>]` (例: `帳票出力: 保存先エラー時にアプリが落ちないよう修正 [#42]`)。
利用者に見える変化が無い変更 (リファクタ・依存更新等) だけ `<type>(<scope>): <summary> [#<issues>]` にする。

### PR 本文

```markdown
## ひとことで言うと

<専門用語を避けた 1〜2 文>

## なぜ

<困りごと・事故のリスク・Issue の目的>

## 何が変わったか

<利用者から見える変化 / 裏側の変更 / 変わらないこと。ファイル名だけで済ませない>

## 対象 Issue

Fixes #<N>

## 検証

- やったこと: <レベル (Static / Unit / Build / Integration / Manual、`project-profile.md`) ごとに pass / fail / skipped と、コマンドか skipped の理由>
- 人に確かめてほしいこと: <業務の操作で確かめること・人の作業の検証項目。無ければ「なし」>

## 残存リスク / follow-up

<1 項目 1 行の箇条書き。上限で止まったこと・post-check の Notes・やらなかったこと。無ければ節ごと省く>
```

- PR に `auto-fix` ラベルを付ける (op-cleanup が古い PR を探すのに使う)。
- 「残存リスク / follow-up」は op-scan `--from-merged-pr` が読む。expert の完了報告に `recommended_followup_experts` / `needs_human_decision` /
  未解消の `assumptions` / `blocked_actions` があれば、そのキー名のまま節に写す。

### body 末尾の op-review-state block (位置規約)

post-check を回した PR では、本文の末尾に `<!-- op-review-state -->` marker + JSON fence の state block が置かれる
(書き換えは `op review state push` だけ)。本文を書き直すときはこの block 以降を残し、marker 行を本文の説明に独立行として書かない。
field schema の正本は `markers/review-markers.md`「`<!-- op-review-state -->` body block」節。

---

## Security Post-check Result テンプレ (security-expert 出力)

apply 後の PR diff を security-expert が独立に issue 固有再監査した結果の人間向けコメント。機械記録は state 文書の
`post_checks["security-expert"]`、8 観点の semantics は expert-security skill の `post-check-policy.md`。

```markdown
## Security Post-check Result

### 判定
PASS | PASS_WITH_NOTES | BLOCK | NEEDS_HUMAN_DECISION (post-check head: <sha> / round: <N>)

### 評価サマリ
<2〜4 文で全体評価>

### 観点別チェック (8 観点)
| # | 観点 | 結果 | コメント |
|---|------|------|---------|
| 1 | 元 finding の解消 (Issue success_criteria 達成) | OK / NG | <NG なら未解消の挙動 + 該当ファイル> |
| 2 | 修正で別の露出面が増えていないか | OK / NG | <NG なら新規露出面 + 該当行> |
| 3 | 入力検証 (path / encoding / canonicalization / size limit) | OK / NG | <NG なら検証漏れ + 該当箇所> |
| 4 | 認可 / capability の境界 (IPC / shell / file IO) | OK / NG | <NG なら境界違反 + 該当箇所> |
| 5 | エラーパスでの情報漏洩 / 失敗時挙動 (TOCTOU / privilege drop) | OK / NG | <NG なら漏洩経路 + 該当箇所> |
| 6 | Issue scope_out 違反 (redesign の混入) | OK / NG | <NG なら scope_out 違反箇所> |
| 7 | 正当なユーザー操作維持 | OK / NG | <NG なら capability 削除 / 出力先固定 / UI 削除> |
| 8 | UX/UI auxiliary post-check 必要性 | NO / YES | <YES なら理由。ux-ui-audit-expert post-check が追加実行される> |

### Notes (PASS_WITH_NOTES 時)
- 後のレビューに伝えたい軽微な観点を箇条書き

### Required Changes (BLOCK 時)
- 実装で追加すべきコード / 修正すべき差分を具体的に記述
- 例: `src-tauri/src/commands/export.rs:export_report` の path canonicalization に `..` rejection を追加

### Needs Human Decision (NEEDS_HUMAN_DECISION 時)
- security risk と usable workflow のトレードオフが高く自動判断不能な場合
- needs_human_decision YAML block を本文に埋め込む (`worker-contract.md`「`needs_human_decision`」の schema)
```
