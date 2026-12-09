# Read Economy 原則 (read-economy)

全 active expert と OP skill controller に適用する Read 最小化ルール。

## ルール一覧

- 大きなファイルは全文を読まず、構造は `op read outline --file <file>` (シンボル一覧 + 行範囲)、特定の関数・型は `op read symbol --file <file> --symbol <name>` で読む。未対応言語は warning が出るので `grep` で行番号を探して `offset` / `limit` で読む。

## Controller への適用

- Issue / PR は `op issue list` / `op issue view` / `op pr view` の meta (number / title / labels / state) で扱い、full body は真に必要なフェーズでのみ取得する。
- subagent の completion_report は要点に圧縮して保持する (producer 側の長さ制約は `expert-report-schemas.md`「修正完了報告 schema」節)。
