---
name: op-scan
description: 観点ごとの expert でコードベースを監査し、Critical/High だけを起票する。--from-issue で人の Issue を指示書に整える。scope を決めて一度見るときに使う。「スキャン」「監査」で起動。
---

# op-scan: 観点別 audit + Issue 起票

コードベースを観点別に audit し (大きい範囲は並列、小さい範囲は 1 本のループ)、Critical/High の問題だけを GitHub Issue にする。
scan はコードを変更しない。起票は人間承認後 (`--auto` は品質 gate を通過した分のみ)。

---

## Expert Runtime and Routing Metadata Contract

spawn 可否の正本は `_shared/runtime-contract.md` / `active-expert-registry.md` / `planned-experts.md`。
scan で spawn するのは active expert のみ (planned / scout / spec-expert は spawn しない)。

---

## expert 構成

デフォルト 6 expert:

- `debug-expert` — バグ・エッジケース・例外握りつぶし
- `refactor-expert` — 散乱 token / god function / 責務境界混線 / 依存逆流 / 重複 / dead code / architecture debt
- `optimize-expert` — ボトルネック・N+1・メモリリーク
- `security-expert` — 脆弱性・入力検証・認証バイパス・IPC / file IO / shell / capability
- `ux-ui-audit-expert` — 使いやすさ: UX 障害パス / 必須 state 欠如 / 復帰不能 / accessibility
- `designer-expert` — 美しさ: token bypass / 共通 component bypass / visual hierarchy / design system 負債

opt-in: `--include-test` (`test-expert`: ゴミテスト・カバレッジ穴)、`--include-feature` (`feature-expert`: silent fork / wrapper bypass /
implementation gap / spec divergence)、`--all-experts` (両方)。

---

## 実行モード

| モード | 起動 | 起票 |
|---|---|---|
| 対話 (デフォルト) | `/op-skill:op-scan [scope]` | op-intake の手順で承認後 |
| 自動 | `/op-skill:op-scan --auto [scope]` | 品質 gate + auto-policy 通過分のみ |
| 観点限定 | `/op-skill:op-scan --domain debug,security` | 通常通り |
| expert 拡張 | `/op-skill:op-scan --include-test` / `--all-experts` | 通常通り |
| Issue 正規化 | `/op-skill:op-scan --from-issue #N` | severity フィルタ無効、派生 Issue を起票 |
| merged PR follow-up | `/op-skill:op-scan --from-merged-pr <PR>` | op-intake の手順で承認後に follow-up Issue を起票 |

### `--domain` の値 / scope

- `--domain` は expert 名 (suffix `-expert` 省略可) のカンマ区切り: `debug, refactor, optimize, security, ux-ui, design, test, feature`。
  alias: `ux` / `ui` / `ux-ui-audit` → `ux-ui`、`designer` / `theme` / `token` → `design`。
- `scope` はディレクトリパス。省略時はリポジトリ全体。
- scope 省略時、対話モードでは 1 回だけ「full-repo で続行 / scope を絞る / op-patrol に切替」を確認する (full-repo は audit model が上がる。
  `model-selection.md` §5.2)。`--auto` / 非対話は確認せず警告ログのみ。

---

## read-only policy (op-patrol と共通)

audit 中 (フェーズ0〜3) は `severity-rubric.md`「scan 実行レベル」に従う (controller も同じ)。read-only な `op` CLI (`op issue list|view`、`op scan *`、`op core *` 等) は使ってよい。
書き込みは起票フェーズの `op issue create` (と `--from-issue` の元 Issue へのコメント / ラベル、`--from-merged-pr` の親 PR trace コメント) のみ。

---

## フェーズ0: 環境確認

- `_shared/common-setup.md`「フェーズ0 git/gh env check 標準手順」を実行する。gh が未認証なら中断する。
  Workflow の capability preflight は `--from-merged-pr` では skip する。
- controller は全フェーズで `read-economy.md` の Controller 規律に従う。

---

## フェーズ1: 観点別 audit (op-scan-audit Workflow)

controller の責務: expert list の決定 → installed check → model 確定 → shape の決定 → Workflow 呼び出し → 戻り値受領。
audit prompt 本文は `workflows/op-scan-audit.js` の `buildAuditPrompt()` (並列) / `buildLoopPrompt()` (ループ) が正本。

### 起動する expert の決定

1. デフォルト 6 expert
2. `--domain` 指定時はそのリストのみ (alias は上記)
3. `--include-test` / `--include-feature` / `--all-experts` で追加
4. scope に UI が無ければ `ux-ui-audit-expert` と `designer-expert` を外す (`--domain` で名指しされたときは外さない)。
   次の 2 つがどちらも 0 件なら UI が無い。外したことは完了報告に書く:
   ```bash
   git ls-files -- <scope> | grep -Ec '\.(html|htm|css|scss|sass|less|vue|svelte|jsx|tsx|astro|erb|hbs|ejs|xaml|dart|swift|kt)$'
   git grep -lIE '<(html|body|div|span|button|input|form|style|template)[ >/]|</[A-Za-z][A-Za-z0-9.]*>' -- <scope> ':!*.md' | wc -l
   ```

### installed check

```bash
op core registry-verify --lens registry-agent
```

`effective_severity == "error"` の agent を spawn list から除外する (`workflow-calling.md` §3)。grep 等で代替しない。
`--domain` に planned expert だけが指定された場合 (例: `--domain env`) は、司令官が grep ベースの fallback scan を行い、
fallback した事実をフェーズ3 サマリと最終報告に明示する (結果が空なら空で正常終了)。

### shape の決定

scope のテキストファイルの合計が 150,000 バイト以下なら `shape: "loop"` (1 本の監査役が観点の skill を順に読み込む)、それ以外と scope 省略・`--from-issue` は
`"parallel"` (expert ごとに並列):

```bash
git grep -zIl '' -- <scope> | xargs -0 -r cat -- | wc -c
```

0 なら scope にファイルが無いので、scope を見直す。

### op-scan-audit Workflow 呼び出し

```
const auditOut = await Workflow({
  name: "op-skill:op-scan-audit",
  args: {
    mode: "normal",                        // --from-issue は references/from-issue-mode.md
    scope: "<対象スコープ>",
    shape: "<parallel | loop>",            // 省略は parallel
    experts: [ { name: "<expert-name>", model: "<model>" } /* , ... */ ],
    today: "<YYYY-MM-DD>",
  },
});
// auditOut.result.findings — 全 expert の scan-finding (detected_by / finding_ref 付き)
// auditOut.result.verdicts — High/Critical に対する refute verdict (フェーズ1.5)
// auditOut.result.failed_audits / .refute_missing — 結果を返さなかった expert / refute (フェーズ1.5)
```

- `experts[].name` は prefix なしの素の agent 名 (`debug-expert`)。`op-skill:` prefix は workflow が付ける。
- model は `model-selection.md` §5.2。unwrap / args 規約は `workflow-calling.md` §2 / §4。

### 各 expert の出力

- `expert-report-schemas.md` の canonical schema に従う。`domain: refactor` / `domain: security` の domain extension field は
  `expert-report-schemas.md`「domain extension」に従って Issue 本文へ転写する。必須 field が欠けていれば再 spawn するか `manual_review_bucket` に回す。
- `security.attack_path.reachable: false`、または `usable_security.legitimate_workflow_preserved: false` の mitigation を提案する security finding は起票しない。
- `finding_type: needs_spec_decision` かつ `needs_human_decision.can_continue_without_decision: true` の refactor finding は不完全 finding として reject する。

---

## フェーズ1.5: refute 適用

`auditOut.result.verdicts` を `finding_ref` で finding に突合して適用する。適用順・verdict の扱い・表示ルールは `_shared/refute-contract.md` §7。

`failed_audits` の expert は完了報告に「未監査」と書き、その観点を 0 件として扱わない。`refute_missing` の finding は refute 未実施として、`--auto` では起票せず `manual_review_bucket` に回し、対話では「要確認」として見せる。

### trust model

`refute-contract.md` §7.2 に従う。

---

## フェーズ2: 結果統合・重複除外

順序は `refute-contract.md` §7.1。severity gate は `_shared/severity-rubric.md` で Critical/High 以外を落とす。

### 2-1. 統合

- 同一ファイル + 行範囲 ±5 行以内、または title が意味的に同じものを重複候補とする。
- 重複は severity の高い方を採用し、別 expert の指摘は本文に補足として追加する。
- ux-ui と design: 同一ファイルでも観点が違えば (使いやすさ vs 美しさ) 両方起票する。
  同一観点の重複は ux-ui-audit-expert を採用し designer の指摘は補足にする。

### 2-1-b. バッチ起票判定 (bulk_group)

```bash
op scan bulk-group --findings-json findings.json --json
```

### 2-2. fingerprint 生成 + 重複・衝突チェック

fingerprint は `op core fingerprint` / `op core fingerprint-bulk` で生成する。dedup は対話モードでは op-intake 手順 3、
`--auto` では `op scan dedup --findings-json drafts.json --json` で行う (扱いは `filing-gate.md` §2)。`--auto` で `matched_existing` も
`matched_draft` も無い `block` は `manual_review_bucket` へ入れる。

### 2-3. 並び替え

1. severity (critical > high)
2. expert (security > debug > refactor > optimize > ux-ui > design > feature > test)
3. ファイル名昇順

---

## フェーズ3: ユーザー承認

### 対話モード (デフォルト)

op-intake skill の手順 0 の作業ディレクトリを作り、フェーズ2 まで通した finding を canonical schema で `<INTAKE_DIR>/findings.json` に書いて、`--findings` の入口として手順 2〜6 で一覧の確認・承認・起票を行う。
一覧の前に expert ごとの Critical / High の件数と、要確認 (`manual_review_bucket`・類似 Issue あり) を書く。

### 自動モード (`--auto`)

`--auto` は人間承認だけを skip する (`refute-contract.md` §7.4)。各 finding を評価する:

```bash
op scan eligibility --finding-json finding.json   # auto-policy #1〜#7
```

#8 (重複) はフェーズ2-2 の `op scan dedup`。いずれかを満たさない finding は起票せず `manual_review_bucket` に入れ、
次の対話提示で「要確認」として見せる。`--auto` は完了報告まで完遂する。途中で止まってよいのは gh 認証失敗 / Workflow 利用不可のときだけ。

---

## フェーズ4: Issue 起票

対話モードは op-intake 手順 5、`--auto` は `_shared/filing-gate.md` §3 (marker-lint → `op issue create` を 1 件ずつ直列) で起票する。本文・marker・ラベルはどちらもこの節に従う。

- 本文は `issue-templates.md`「Issue 本文 (指示書フル版)」。同一 bulk_group 5 件以上 (bulk-group 判定 pass) は「Issue 本文 (バッチ版)」。
- additive 検出 (test 不足・機能追加): `recommendation` の実装計画 (`expert-report-schemas.md`「実装計画の埋め込み」) を指示書節に貼る。
- UI を含む Issue: `filing-gate.md` §4。

### Issue 本文 hidden marker (op-patrol と共通)

marker とラベルは `issue-templates.md`「Issue 本文 hidden marker」/「domain → marker / ラベル表」。値は canonical schema の
`recommended_runner` / `post_check_expert` を転写し、欠けていれば同表で補完する。

#### domain=refactor 固有のラベル付与ルール

refactor finding は以下を追加で付与する (op-patrol も同じ表を使う)。finding_type はラベルで表現する。

| 条件 | 追加ラベル |
|---|---|
| `finding_type == architecture_debt` | `op:architecture-debt` (op-patrol が既存 debt Issue を探す正本ラベル。付け忘れると重複起票) |
| `finding_type == staged_refactor` | `op:staged-refactor` |
| `finding_type == needs_spec_decision` または `needs_human_decision.decision_type == spec` | `needs:spec-decision` |
| `blocking == true` | `op:blocking-finding` (最優先・単独で実装する) |
| `needs_human_decision.required == true` | `needs:human-decision` (block 全体を本文に転写) |
| 上記かつ `can_continue_without_decision == true` かつ `finding_type != needs_spec_decision` | `needs:human-decision-followup` (実装側は safe_first_step のみ apply し、blocked_actions を守る) |
| `needs_human_decision.decision_type == boundary` | `needs:boundary-decision` (単独では apply を止めない) |
| `seen_count >= 3` または `affected_paths` 増加 | `needs:triage` (op-patrol のみ) |

#### Marker Publish Validate

各 `op issue create` の直前に `expert-spawn.md`「Marker Publish Validate」を行う
(`op core marker-lint --body-file <本文> --source-hint issue-body --strict`)。block なら起票せず、`--auto` は `manual_review_bucket` へ (対話は op-intake 手順 5 で失敗に記録する)。

---

## フェーズ5: 完了報告

```
## op-scan 完了

### 起票結果
(対話モードは op-intake 手順 6 の表。`--auto` は | # | Issue | severity | expert | title |)

### 統計
- 起票: N 件 / スキップ (重複): N 件 / manual_review_bucket: N 件
- refute: confirmed N / refuted N / downgrade N
- 検出 0 件: <expert>
- UI が無く外した: <expert> (なければ省く)
- SKIPPED_PLANNED / fallback scan: <あれば>

### refute で偽陽性/過大判定 (起票しない)
- [refuted] <expert> / "<title>" — evidence_excerpt: `<再 Read したコード片>` (<file:line-line>)
- (なければ「なし」)
```

refute の限界の明示は `refute-contract.md` §7.2。

---

## 特殊モード

- `--from-issue #N`: `references/from-issue-mode.md` を読む。
- `--from-merged-pr <PR>`: `references/from-merged-pr-mode.md` を読む。
