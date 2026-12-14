# Search index construction and cost (#132)

The search service keeps the authorized document snapshot in either mode.
Scan, exact, filter-only and regex-only searches do not build a fuzzy index.
In indexed mode, the first unscoped fuzzy query builds a shared MiniSearch
instance; edits update that instance and a rebuild discards it. Scoped fuzzy
queries must still rank their own current allowed documents, building a fresh
private index per query. No authorization checks were skipped or cached.

## Method

Linux x64, Node v24.24.0, 9 available CPUs. From the repo root, use
`NODE_ENV=test node --expose-gc --import tsx test/benchmarks/searchIndexCost.ts <label>`.
For the baseline, copy only the benchmark runner from the optimized revision
into a disposable checkout of the baseline. Do not point it at a user vault.
The runner generates synthetic Markdown files in two directories and cleans up.

- Baseline: `79550ec37a2d5744b5a261df475819a1b4d2b729`.
  Optimized: `0b187e32daf2a0df3a93da280fa5b18ebe625eff`.
  The intervening health probe change is not called by the benchmark.
- Single client, watch off. Global is the filesystem backend. Scoped uses its
  request backend, a test principal and a fixed in-memory grant covering 80%
  of the notes; real filesystem and scope checks, no network or SQLite.
- Indexed queries match all visible notes and return the first 20. One warm-up
  (including first fuzzy construction) and three timed queries per cell.
  Numbers below are medians of elapsed ms and net JS heap usage in MiB
  immediately after the call relative to just after a pre-call GC. This is
  neither peak RSS nor retained memory. A GC during the call can lower it.
- Raw samples: [before](benchmarks/search-cost-before.jsonl) and
  [after](benchmarks/search-cost-after.jsonl). Each startup is measured once;
  startup `retainedMiB` is a process-wide delta that can include reclamation of
  the previous backend, so it is not an isolated per-index measurement.

| Notes | Scope | Query | Before ms | After ms | Before MiB | After MiB |
|---:|---|---|---:|---:|---:|---:|
| 1,000 | global | exact | 171.7 | 86.8 | 12.33 | 12.34 |
| 1,000 | global | fuzzy | 166.7 | 92.2 | 12.94 | 12.93 |
| 1,000 | scoped | exact | 798.2 | 253.5 | 43.03 | 11.12 |
| 1,000 | scoped | fuzzy | 598.1 | 201.2 | 42.66 | 13.92 |
| 10,000 | global | exact | 1379.2 | 1406.2 | 17.02 | 17.02 |
| 10,000 | global | fuzzy | 2040.1 | 1555.8 | 20.40 | 21.55 |
| 10,000 | scoped | exact | 4922.5 | 2414.7 | 69.51 | 44.92 |
| 10,000 | scoped | fuzzy | 3796.3 | 4582.5 | 70.86 | 72.93 |

Startup in ms (before → after): 1k scan 2881 → 1969.1, indexed 2331 →
1529.9; 10k scan 21960.9 → 12280.6, indexed 22745 → 19607.3. Lazy global
indexing moves work to the first fuzzy request, not included in the warm table.

These shared-host smoke runs are noisy, not an SLO or a uniform speedup.
10k scoped fuzzy was slower in this sample and 10k global exact was effectively
flat. The reproducible evidence is the construction count in
`test/searchIndexCost.test.ts`: neither scan nor exact/projection-only work
populates MiniSearch. The table illustrates costs on one host only.
