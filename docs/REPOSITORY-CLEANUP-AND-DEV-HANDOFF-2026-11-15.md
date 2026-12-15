# Repository cleanup and development handoff

Historical cleanup snapshot: 2026-11-15. Status reviewed: 2026-12-15.
This record is informational. It is not approval to delete branches, change
security alert dispositions, change default authentication settings, publish
packages, or merge into `main`.

## Current status at the review

- Default development branch: `develop`, observed at [ea6b4e5](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/commit/ea6b4e58bc0a51be811b2eb0e6acd62c183d48f6) before this documentation update.
- The 29 ticket PRs numbered #145–#173 are merged into `develop`. This is development-branch evidence, not release evidence. [Compare main and develop](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/compare/main...develop) before planning a release.
- [#82](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/82), [#83](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/83) and [#84](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/84) were still open as drafts at the review. Their live PR pages are authoritative if the status changes.
- [#39](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/39), [#47](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/47), [#48](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/48), [#49](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/49), [#60](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/60) and [#114](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/114) were open. Do not interpret local or component-level tests as live OAuth or end-to-end release acceptance.
- [#5](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/5) remains the place to reconcile historical package provenance. A matching local build is not evidence of the exact source of an existing published artifact.

## Historical branch cleanup

The November review used `b47d56b74df318c7c2694ef2a122f79dd0457873` as its baseline. It recorded 31 zero-ahead branch deletions after rechecking their references. It retained protected/default branches, `release/v0.1.0`, and `codex/issue-5-release-hygiene` for its role in documented release-artifact provenance. That inventory is an audit trail, not a current deletion list. See [the original branch inventory](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/blob/6a10a034285014490ba4abaeba36dd44afc59b33/docs/REPOSITORY-CLEANUP-AND-DEV-HANDOFF-2026-11-15.md) for the dated record.

## Remaining review and release gates

| Work | Acceptance |
| --- | --- |
| [#82](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/82) / [#55](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/55) | Confirm owner-auth storage validation and cleanup on current code. Document the remaining same-user filesystem trust boundary; do not claim SQLite pathname operations are atomic. |
| [#83](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/83) / [#56](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/56) | Confirm initialization fails closed, leaves prior artifacts intact and has safe interrupted-start handling. |
| [#84](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/84) / [#57](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/57) | Keep credential validation confined to disposable fixtures. Review the actual finding and associated review thread; a successful workflow run is not by itself an alert disposition. |
| [#60](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/60), [#47](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/47), [#48](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/48) | Keep the recorded OAuth limitations and acceptance criteria explicit. Do not change defaults merely because component tests pass. |
| [#49](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/49), [#114](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/114) and [#39](https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/issues/39) | Verify real-client flow and supported platform checks before claiming end-to-end acceptance or proposing a release. |

Recheck the current base, exact PR head, required CI and Security analysis before each merge. Do not treat a merged development PR as a release or as automatic closure of a separate alert or issue.
