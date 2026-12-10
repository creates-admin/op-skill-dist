---
name: op-merge
description: open PR を監査してマージ順を決め、人が名指しした PR だけをマージする (積み重ねは一番上からまとめて)。「マージ」「PR 整理」で起動。
effort: high
---

# op-merge: PR 監査 → 順序決定 → 直列マージ

open PR を、人が名指しで選べる計画にまとめ、名指しされた PR を安全に main へ入れる。

## 不変則

- 名指しされた PR だけをマージする。フェーズ3 で人が PR 番号を名指しして「マージして」と言ったものだけを、その順で実行する。
  積み重ねは一番上の番号で名指しをもらう。マージの決まりの正本は op-thread の `references/github-rest.md`「マージ」。
- 履歴を書き換えない。rebase / force-push / reset はしない。base の取り込みとコンフリクト解消は merge commit で行う。
- CI red のままマージしない。
- 保留を黙って飛ばさない。保留した PR は理由と人間がやることを完了報告に載せる。
- remote branch は削除しない (op-sweep の担当)。
- Agent に渡すのは `_shared/expert-spawn.md`「spawn するか」に当たるときだけ。渡すときは `spawn-prompt-common.md` のブロックを入れ、`subagent_type` は `op-skill:<name>`。

## 起動

```
/op-skill:op-merge                   # open PR のうち head が auto/*・claude/* か pro-reviewed ラベル付き
/op-skill:op-merge #210 #212         # 指定 PR のみ
/op-skill:op-merge --label <name>    # ラベルで絞る
/op-skill:op-merge --all             # 人間の PR を含む open PR すべて
/op-skill:op-merge --strategy merge  # 単独の PR のマージ方式 (squash | merge)。既定は op-thread の references/github-rest.md「マージ」。積み重ねは常に merge。それ以外の値は受け付けない
```

## フェーズ0: 環境確認

`_shared/common-setup.md`「フェーズ0 git/gh env check 標準手順」。GitHub I/O は `_shared/github-channel.md`。

## フェーズ1: 対象 PR の収集

終わりの条件: 対象の PR (積み重ねは段をまとめて 1 つ) が決まっている。0 件なら「マージ対象の PR はありません」で終える。

```bash
gh api 'repos/{owner}/{repo}/pulls?state=open&per_page=100' --paginate \
  --jq '.[] | {number, title, head: .head.ref, base: .base.ref, draft, labels: [.labels[].name], author: .user.login, stack}'
```

- 対象は起動の引数どおり。`--label` は `op pr list --label <name>`。
- 積み重ね: `stack` が null でない PR は `gh api 'repos/{owner}/{repo}/stacks/<stack number>'` で全段を読む。
  stack が無くても、base が他の open PR の head ブランチになっている PR は同じ鎖の段にする。

## フェーズ2: 監査 (read-only)

目的: 各 PR を `merge 可` / `要修正` / `保留` に分け、根拠を 1 行で添える。判定はこのセッションが diff と事実を読んで下す。

材料 (`git fetch origin` と `git fetch origin "+refs/pull/<N>/head:refs/remotes/origin/pr/<N>"` の後):

- `op pr view <N> --include meta` (draft・mergeable・head の sha・head の repo の owner)、`--include files`、`--include body-comments-commits` (`Fixes #M`)
- CI: head の sha の check-runs を緑 / 赤 / 実行中 / CI なし に分ける (見分け方は op-thread の `references/github-rest.md`「チェック」)
- review: ラベル (`pro-reviewed` / `pro-review-blocked` / `pro-review-needs-fix` / `needs:human-decision`) と `op review state pull --pr <N>` の最新 `review_result` と、`reviewed_head_sha` が今の head の sha と同じか。`found: false` は「review 記録なし」
- Issue: `op issue view <M> --include meta` の成功条件を diff が満たすか
- conflict: `git merge-tree --write-tree origin/<base> origin/pr/<N>` (exit 1 = conflict)。積み重ねは段ごとに、その段の base (一番下は default branch、それ以外は 1 つ下の段の head ブランチ) に対して見る
- 他の対象 PR と変更ファイルが重なるか

判定の決まり:

- `要修正`: CI fail・review needs-fix・Issue の成功条件の未達。
- `保留`: `needs:human-decision`・判断材料の不足・fork (head の repo の owner が origin と違う) で conflict・積み重ねの段の conflict。
- conflict と draft はそれだけでは理由にしない (フェーズ4 で解消・ready にする)。
- 積み重ねは全段の判定を合わせて 1 つにする (1 段でも `要修正` / `保留` ならそれ)。
- 判断に迷う大きな diff には `Skill({skill: "code-review", args: "medium <PR 番号>"})` を read-only で回してよい。

## フェーズ3: 順序決定 + 名指し

`merge 可` を次の優先順で並べ (積み重ねは 1 まとまり)、`references/report-templates.md`「計画」の形で見せて、名指しの「マージして」をもらう。

1. `op:blocking-finding` の Issue を直す PR
2. 紐づく Issue の依存 (`op issue dep-graph --numbers <M...>` の層順、`op-depends-on`) で依存先を先
3. 他の PR が依存する基盤・共有ファイルを触る PR を先
4. 変更ファイルが重なる PR 同士は差分の小さい方を先

- AskUserQuestion が使えるなら選択肢の文に PR 番号を書く。番号の無い返事 (「この計画で」「全部」) は名指しではないので聞き直す。
- 名指しされなかった PR と、それに依存する PR は計画から外す。積み重ねの途中の段で名指しされたら、どこまでかを人に確かめる。
- 名指しは、計画に書いた draft の ready 化・stack の作成・base の取り込みとコンフリクト解消の commit を含む。それ以外で head が動いた PR (フェーズ2 の head とこのセッションの commit で説明できない) は 4-4 で保留にする。名指しの後は追加の確認をしない。

## フェーズ4: 実行 (名指しされた PR を 1 本ずつ直列)

各 PR は、最新の base の上でマージできる状態にしてからマージする。PR を保留にしたら、それに依存する後続も保留にして次へ進む。
積み重ねは 4-0〜4-3 を全段について下から行い、4-4 は一番上に 1 回。各 PR の開始時に `git fetch origin` と PR の head の fetch をやり直す。

### 4-0. draft の ready 化

draft なら op-thread の `references/github-rest.md`「draft / ready の切り替え」で ready にする。

### 4-1. base との整合

- 積み重ねの段が conflict → 積み重ね全体を保留 (人がやること: op-thread の `references/stack.md`「下の段が変わったとき」)。積み重ねでは update-branch もしない。
- conflict → 4-2。
- conflict は無いが、この run で直前にマージした PR と変更ファイルが重なる → `gh api -X PUT 'repos/{owner}/{repo}/pulls/<N>/update-branch'` で取り込み 4-3。
- どちらでもなければ 4-3。

### 4-2. コンフリクト解消

終わりの条件: 両側の意図が残った merge commit が検証を通り、PR の head ブランチに fast-forward で push されている。できなければ保留。

- fork PR は保留。それ以外は PR の head から worktree を作る (`_shared/worktree-ops.md`):
  `op run worktree create --task-prefix merge-pr<N> --base-ref <head ブランチ> --base-sha <head sha>` (details の `worktree_path` / `task_id` を控える)。
- worktree で `git merge --no-ff origin/<base>` し、このセッションが解消する。PR の本文・Issue の成功条件と、この run でマージした PR の変更を両方残す。
  一方を捨てる・仕様判断が要る衝突は解消せず保留。解消に要る箇所以外は編集しない。
- 方法論は紐づく Issue の apply expert の skill を読み込む (その skill の自己検証の code-review は行わない。`op run expert-resolve --stdin` に `{issue_number, body, labels}` を渡し、`.payload.apply_expert // "feature-expert"`。
  skill は `op-skill:expert-<名前>`、`designer-expert` は `expert-design`、plugin が無い環境では repo の `skills/expert-<名前>/SKILL.md`)。
- 対象 repo の CLAUDE.md の検証コマンド (無ければ `_shared/project-profile.md`) が通ってから merge commit を作る。その後 `git show --cc <merge sha>` と `git diff <head sha> <merge sha>` で base 側の変更に取りこぼし・巻き戻しが無いことを確かめる。
- worktree のブランチに `/code-review` (effort `medium`、read-only) を 1 回回す。base が default branch でないときは PR の差分の外の指摘を外す。解消で入った不具合は直して検証をやり直し、追加のコミットにする。関係の無い既存の指摘は完了報告に書く。
- `git -C <worktree_path> status --porcelain --untracked-files=no` が空になってから `git -C <worktree_path> push origin HEAD:<head ブランチ>` (拒否されたら PR が更新されているので保留)。
- 保留にしたら `op run worktree cleanup --task-id <task_id> --failure` で隔離し、隔離先と理由を完了報告に載せる。
- 互いに重ならない大きな解消を並べるときだけ Agent に渡してよい。`isolation` は付けず作業ディレクトリに `<worktree_path>` を渡し、prompt は `_shared/expert-spawn.md`「パターン2: apply 用」。両側の変更の確かめと `/code-review` はこのセッションが行う。

### 4-3. CI 待ち

終わりの条件: マージする head (積み重ねは全段の head) の CI の結果が分かっている。

- `references/ci-wait.md` を `run_in_background` で起動して完了通知を待つ。積み重ねは段ごとに起動し、一番悪い結果をとる (`fail` > `error` > `pending` > `none` > `pass`)。
- update-branch の後は、head の sha がフェーズ2 から変わったのを確かめてから読む。
- `pass` → 4-4。`none` → 4-4 (完了報告に「CI が走らなかった」)。`fail`・`pending` → 保留。`error` → 1 回だけやり直し、続けば保留。
- CI が無い repo でフェーズ3 に「CI なし」と見せて名指しをもらったなら読まない。

### 4-4. マージ

op-thread の `references/github-rest.md`「マージ」の書き方で、`sha` に 4-3 で確かめた head を渡す。

- `merge_method`: 単独は `--strategy` (無ければ github-rest.md の既定)、積み重ねは `merge` を一番上の PR に 1 回 (op-thread の `references/stack.md`「まとめてマージ」)。
  stack の無い鎖は先に stack.md「作る」の 2 で stack にする。作れなければ鎖ごと保留。
- 呼ぶ前に今の head が 4-3 で確かめた head と同じかを見る (積み重ねは全段)。違えば保留。
- merge-async は受け付けた時点で返る。`gh api 'repos/{owner}/{repo}/pulls/<N>' --jq '{merged, state, head: .head.sha}'` を数秒おきに読み、`merged` が true になってから次へ (積み重ねは全段)。
- GitHub が拒否した → 保留にして理由を記録。5 分たっても true にならない → 「受け付け済み・未確定」として次へ進み、依存する後続は保留。フェーズ5 の前にもう一度読み、merged なら 4-5 を行う。

### 4-5. 後片付け

- 紐づく Issue (積み重ねは各段) が OPEN なら `op issue close --issue <M> --comment "PR #<N> のマージで解決"`。
- 4-2 の worktree と、head が `auto/<task-id>` で `~/cwork/worktrees/<repo>/<task-id>/` が残る worktree を `op run worktree cleanup --task-id <id> --success`。

次の PR は新しい base に対して 4-1 から行う。

## フェーズ5: 完了報告

`references/report-templates.md`「完了報告」の形で、マージした PR・解消したコンフリクト・保留した PR (理由と人間がやること)・計画から外した PR を載せる。
