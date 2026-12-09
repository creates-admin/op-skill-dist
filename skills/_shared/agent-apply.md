# Agent の apply (agent-apply)

OP skill が expert を Agent で呼んで apply させるときの契約。Agent に渡すかどうかは `expert-spawn.md`「spawn するか」。
読むだけの spawn (investigation / post-check / review) には使わない。
人が expert を直接起動して apply を許したときも「Agent 側」の 1〜4 を行い、終わったら人に `/code-review` を勧める。

## Agent 側

1. 「触ってよいファイル」の中で実装する。
2. Static 検証と、該当する unit test を通す (`project-profile.md`「検証コマンド (スタック別)」)。
3. commit する (`commit-convention.md`)。push しない。自己検証の code-review はしない (controller が差分全体に `/code-review` を 1 回回す)。
4. 返す前に次を確かめる。
   - `git status --porcelain` が空 (untracked な新規ファイルも含む)
   - `commits_added` に `${BASE_SHA}..HEAD` の全 SHA がある (SHA 文字列の配列、1 件以上)
5. 下の完了報告を返す。hidden marker や完了報告の block を publish するときは、先に `expert-spawn.md`「Marker Publish Validate」を通す。

```bash
: "${BASE_SHA:?spawn prompt の base SHA}"
git log --format='%H' "${BASE_SHA}..HEAD"   # 件数 == commits_added の要素数 (1 以上)
git status --porcelain                       # 空であること
```

## 完了報告

```json
{
  "issue": 42,
  "status": "completed | blocked | partial",
  "modified_files": ["src/auth/login.rs"],
  "commits_added": ["<SHA1>", "<SHA2>"],
  "verification_executed": ["<実行した検証ステップ>"],
  "verification_results": {
    "level1_lint_type": "pass | fail | skip",
    "level2_unit_test": "pass | fail | skip",
    "level3_build": "pass | fail | skip"
  },
  "assumptions": [],
  "needs_human_decision": { "required": false },
  "blocked_actions": [],
  "delegated_test_issue_request": []
}
```

| フィールド | 必須 | 備考 |
|-----------|------|------|
| `issue` / `status` | ✓ | |
| `modified_files` | `status: completed` のとき | |
| `commits_added` | ✓ | SHA 文字列の配列。object で包まない。短縮 SHA (7 桁以上) 可 |
| `verification_executed` / `verification_results` | ✓ | Verification Ladder の Level 1〜3 |
| `assumptions` / `needs_human_decision` | 推奨 | schema は `worker-contract.md`「`needs_human_decision`」 |
| `blocked_actions` | `needs_human_decision.required: true` のとき | |
| `delegated_test_issue_request` | 任意 | 本 Issue の外のテスト不足 (`{title, files, reason}`)。起票は controller が `filing-gate.md` で行う |

各項目は短く書く (summary は 2〜4 文、`assumptions` は 1 項目 1 文で 5 項目まで)。diff・ファイル全文・ログ全文を貼らない。

## controller 側 (push の前)

```bash
op apply verify-commit --worktree "${WT_PATH}" --base-ref "${BASE_REF}" \
  --reported-json "${COMMITS_ADDED_JSON}"
# exit 0 = pass / 1 = block (blocking_reasons) / 99 = 内部エラー (fail-closed)
```

完了報告に `commits_added` が無ければ `--reported-json '[]'` で実行する。

| 判定 | 次にすること |
|------|------|
| pass (exit 0) | `/code-review` へ進む。報告が実際より少ないだけなら warning で許す |
| `COUNT_ZERO` | `<base>..HEAD` に実コミットがあれば実 SHA で進む。0 件なら retry |
| `FABRICATED_SHA` / `NOT_IN_COMMIT_SET` | retry を 1 回 |
| `UNCOMMITTED_CHANGES` | `details.uncommitted_files` を添えて retry を 1 回 (意図した変更は commit、生成物は削除か `.gitignore`)。再検証が pass するまで push しない |
| exit 99 | 入力 (worktree / base / commits_added) を確かめて再実行 |

- retry は SendMessage で、観測した事実 (`git log <base>..HEAD` の件数・一致しない SHA・`git status --porcelain`) と、上の「Agent 側」を満たして報告し直すことを求める。修正が要らないなら `status: blocked` か `partial` と `needs_human_decision` で返させる。
- retry の後は verify-commit をもう一度実行し、pass なら `/code-review` へ進む。直らなければ、`worktree-ops.md`「cleanup コマンド」節の「失敗時の隔離」を行う。
- `status` が `blocked` / `partial` のときは `commits_added: []` でよい。`needs_human_decision` と `blocked_actions` を確かめて人に上げ、PR は作らない。
