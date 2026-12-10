/**
 * 機能概要:
 *   op-scan-audit.js (op-scan フェーズ1 audit + 起票前 refute、C2) の純関数 logic harness。
 *   Issue #608: provenance index-zip (detected_by / finding_ref 付与) の回帰を決定的に検出する。
 *
 * 注意点:
 *   - 本体 op-scan-audit.js は改変しない (_extract.mjs が runtime 非干渉でソースから切り出す)。
 *   - refute 適用 (refuted drop) は controller (op-scan SKILL.md フェーズ1.5) 側ロジックのため
 *     本 script の純関数には含まれない (verdicts はそのまま戻り値に載るだけ)。ここでは audit 集約の
 *     index-zip 整合を守る。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPureFns, loadNormalizeArgs } from "./_extract.mjs";

const fns = loadPureFns("op-scan-audit.js", {
  functions: [
    "flatWithProvenance",
    "missingResults",
    "hasFindings",
    "splitLoopResult",
    "loopModel",
    "expertSkill",
    "buildLoopPrompt",
  ],
  consts: ["MODEL_RANK", "DATA_LINE"],
});

// ---- missingResults: 結果を返さなかった spawn を 0 件と区別して返す ----
test("missingResults は null と findings の無い結果のラベルだけを返す", () => {
  const results = [{ findings: [] }, null, { note: "x" }, { findings: [{ summary: "a" }] }];
  const labels = ["debug-expert", "refactor-expert", "optimize-expert", "security-expert"];
  assert.deepEqual(fns.missingResults(results, labels, fns.hasFindings), ["refactor-expert", "optimize-expert"]);
});

test("missingResults は既定で falsy な結果 (refute の失敗) だけを返す", () => {
  assert.deepEqual(fns.missingResults([{ verdict: "confirmed" }, null], ["debug-expert#0", "debug-expert#1"]), ["debug-expert#1"]);
});

// RVW-004 準拠: loadNormalizeArgs はトップレベルで一度だけ呼ぶ (副作用なし・純評価なので毎回構築する必要がない)
const na = loadNormalizeArgs("op-scan-audit.js");

// ---- flatWithProvenance: experts と index zip、detected_by + finding_ref 付与 ----
test("flatWithProvenance は detected_by と finding_ref を expert#idx 形で付与する", () => {
  const experts = [{ name: "debug-expert" }, { name: "security-expert" }];
  const auditResults = [
    { findings: [{ summary: "a" }, { summary: "b" }] },
    { findings: [{ summary: "c" }] },
  ];
  const out = fns.flatWithProvenance(auditResults, experts);
  assert.equal(out.length, 3);
  assert.deepEqual(
    out.map((f) => f.finding_ref),
    ["debug-expert#0", "debug-expert#1", "security-expert#0"]
  );
  assert.equal(out[0].detected_by, "debug-expert");
  assert.equal(out[2].detected_by, "security-expert");
  // 元 finding フィールドを保持
  assert.equal(out[1].summary, "b");
});

test("flatWithProvenance は auditResults[i] が null (expert 失敗) を空 batch 扱いし index ずれを起こさない", () => {
  const experts = [{ name: "debug-expert" }, { name: "refactor-expert" }, { name: "optimize-expert" }];
  // 中央の refactor が null = expert 失敗
  const auditResults = [{ findings: [{ summary: "a" }] }, null, { findings: [{ summary: "z" }] }];
  const out = fns.flatWithProvenance(auditResults, experts);
  assert.equal(out.length, 2);
  // optimize の ref は optimize-expert#0 (refactor が空でも index ずれない)
  assert.deepEqual(
    out.map((f) => f.finding_ref),
    ["debug-expert#0", "optimize-expert#0"]
  );
});

test("flatWithProvenance は findings が非配列の result を空 batch 扱いする", () => {
  const experts = [{ name: "debug-expert" }];
  const auditResults = [{ findings: "not-an-array" }];
  const out = fns.flatWithProvenance(auditResults, experts);
  assert.equal(out.length, 0);
});

// ---- normalizeArgs: 必須フィールドの fail-fast ----
test("normalizeArgs は mode 不正 / experts 空 / scope 欠落 / today 欠落で throw する", () => {
  assert.throws(() => na.run({}), /mode must be 'normal' or 'from-issue'/);
  assert.throws(() => na.run({ mode: "normal" }), /experts must be a non-empty array/);
  assert.throws(
    () => na.run({ mode: "normal", experts: [{ name: "debug-expert", model: "sonnet" }] }),
    /scope is required/
  );
  assert.throws(
    () => na.run({ mode: "normal", experts: [{ name: "debug-expert", model: "sonnet" }], scope: "src/" }),
    /today.*required/
  );
});

test("normalizeArgs は from-issue mode で from_issue_body 欠落を検出する", () => {
  assert.throws(
    () =>
      na.run({
        mode: "from-issue",
        experts: [{ name: "debug-expert", model: "sonnet" }],
        scope: "src/",
        today: "2026-06-02",
      }),
    /from-issue mode requires args.from_issue_body/
  );
});

test("normalizeArgs は正しい normal mode args をそのまま返す", () => {
  const out = na.run({
    mode: "normal",
    experts: [{ name: "debug-expert", model: "sonnet" }],
    scope: "src/",
    today: "2026-06-02",
  });
  assert.equal(out.mode, "normal");
  assert.equal(out.scope, "src/");
});

// ---- fable guard (model-selection.md §7.2 F3: read-only 経路は fable 禁止) ----
test("normalizeArgs は audit expert の fable 指定を opus へ矯正し矯正記録を残す", () => {
  const out = na.run({
    mode: "normal",
    experts: [
      { name: "debug-expert", model: "fable" },
      { name: "security-expert", model: "sonnet" },
    ],
    scope: "src/",
    today: "2026-06-02",
  });
  assert.equal(out.experts[0].model, "opus", "audit は read-only ゆえ fable を受理してはならない");
  assert.equal(out.experts[1].model, "sonnet", "fable 以外の指定は素通しする");
  assert.deepEqual(out.fable_guard_corrections, ["expert:debug-expert"]);
});

// ---- shape=loop: 1 本の結果を観点ごとに分ける (#566) ----
test("splitLoopResult は detected_by で観点ごとに分け、頼んでいない観点の finding は数だけ返して捨てる", () => {
  const experts = [{ name: "debug-expert" }, { name: "security-expert" }];
  const result = {
    audited: ["debug-expert", "security-expert"],
    findings: [
      { title: "a", domain: "debug", detected_by: "security-expert" },
      { title: "b", domain: "debug", detected_by: "debug-expert" },
      { title: "c", domain: "design", detected_by: "designer-expert" },
    ],
  };
  const { batches, outOfScope } = fns.splitLoopResult(result, experts);
  assert.equal(outOfScope, 1);
  assert.deepEqual(batches.map((b) => b.findings.map((f) => f.title)), [["b"], ["a"]]);
  const flat = fns.flatWithProvenance(batches, experts);
  assert.deepEqual(flat.map((f) => f.finding_ref), ["debug-expert#0", "security-expert#0"]);
  assert.deepEqual(flat.map((f) => f.detected_by), ["debug-expert", "security-expert"]);
});

test("splitLoopResult はループの失敗を全観点の失敗にし、audited に無く 0 件の観点だけを失敗にする", () => {
  const experts = [{ name: "debug-expert" }, { name: "test-expert" }, { name: "refactor-expert" }];
  const labels = experts.map((e) => e.name);
  const failed = fns.splitLoopResult(null, experts).batches;
  assert.deepEqual(fns.missingResults(failed, labels, fns.hasFindings), labels);
  const partial = fns.splitLoopResult(
    { audited: ["debug-expert"], findings: [{ title: "x", detected_by: "refactor-expert" }] },
    experts
  ).batches;
  assert.deepEqual(fns.missingResults(partial, labels, fns.hasFindings), ["test-expert"]);
});

test("loopModel は experts のうち一番強い model を返す", () => {
  assert.equal(fns.loopModel([{ model: "sonnet" }, { model: "opus" }]), "opus");
  assert.equal(fns.loopModel([{ model: "haiku" }, { model: "sonnet" }]), "sonnet");
  assert.equal(fns.loopModel([{ model: "sonnet" }, { model: "haiku" }]), "sonnet");
});

test("buildLoopPrompt は観点ごとの skill 名と detected_by の指示を入れる", () => {
  const p = fns.buildLoopPrompt({
    scope: "src/",
    today: "2026-12-10",
    experts: [{ name: "debug-expert" }, { name: "designer-expert" }, { name: "ux-ui-audit-expert" }],
  });
  assert.match(p, /- debug-expert: `op-skill:expert-debug`/);
  assert.match(p, /- designer-expert: `op-skill:expert-design`/);
  assert.match(p, /- ux-ui-audit-expert: `op-skill:expert-ux-ui-audit`/);
  assert.match(p, /detected_by/);
  assert.match(p, /audited/);
  assert.match(p, /worker-contract\.md/);
  assert.match(p, /src\//);
});

test("normalizeArgs は shape の既定を parallel にし、不正値と from-issue の loop を拒む", () => {
  const base = { mode: "normal", experts: [{ name: "debug-expert", model: "sonnet" }], scope: "src/", today: "2026-12-10" };
  assert.equal(na.run({ ...base }).shape, "parallel");
  assert.equal(na.run({ ...base, shape: "loop" }).shape, "loop");
  assert.throws(() => na.run({ ...base, shape: "single" }), /shape must be 'parallel' or 'loop'/);
  assert.throws(
    () => na.run({ ...base, mode: "from-issue", from_issue_body: "x", shape: "loop" }),
    /normal mode only/
  );
});
