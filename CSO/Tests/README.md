# SessionOrganiser.Tests

Run `dotnet test` from the app folder (the whole solution), or `dotnet test --project Tests\SessionOrganiser.Tests.csproj`.
They are xUnit v3 tests run through Microsoft.Testing.Platform, which `global.json` switches `dotnet test` to; in
that mode a project is named with `--project`, not as a bare path.

The fixtures build Claude Code transcripts (`TranscriptBuilder`), git plumbing (`FakeGitRepo`) and fully
populated model instances (`Sample`) by hand, so no real Claude session or `git` binary is needed.

Nothing here touches your real store. `Store` is an instance built over a temp folder per test, and
`Fixtures\TestLog.cs` points the process-wide diagnostic log at a scratch folder before the first test runs, so
a test that exercises a failure path (a locked transcript, a bad reflog) logs there rather than beside your
real `%APPDATA%\ClaudeSessionOrganiser\organiser.json`.

Tests that read live data skip themselves (`Assert.SkipWhen`) unless these environment variables are set:

| Variable | Points at |
| --- | --- |
| `CSO_LIVE_TRANSCRIPTS` | a Claude projects folder, e.g. `%USERPROFILE%\.claude\projects\C--build` (or a copy of one) |
| `CSO_LIVE_STORE` | a **copy** of `%APPDATA%\ClaudeSessionOrganiser` |

They never write to either location.

## What is covered

| File | Covers |
| --- | --- |
| `SessionReaderScanTests`, `SessionReaderExchangeTests`, `ReaderEquivalenceTests`, `CleanPromptTests`, `ParseCacheTests`, `IncrementalScanTests`, `ScanFoldersTests` | transcript parsing: titles, activity, spans, prompt cleaning, exchanges, fast vs slow reader; the per-file cache and its file, resuming a grown file, several folders |
| `GitTreesReflogTests`, `GitTreesClaimsTests`, `GitTreesResolveTests`, `GitTreesAttachTests`, `GitTreesMergeTests` | reflog parsing, branch placement, span claims, tree resolution, the worktree registry, `Attach` end to end |
| `GitInventoryTests` | the branches and worktrees report and the delete script |
| `StoreTests`, `SnapshotRetentionTests`, `MigrationsAndUsageTests`, `SaveQueueTests`, `StoreStatsTests` | persistence, recovery, tiered snapshots, schema migration, usage totals, the background writer, measuring the store folder |
| `SessionWriterTests`, `AzureDevOpsTests`, `SearcherAndBridgeTests` | renaming a session, resolving an Azure DevOps remote and its finder script, find-in-files, message-name sync |
| `SessionLocatorTests`, `ShellTests`, `SessionForkerTests` | id safety, session file resolution, working directory and scratchpad lookup; allowed URLs, Explorer arguments, VS Code URIs, the CLI command line, the app-window browser and its `--app` launch; fork by copy |
| `HostHelperTests`, `LogAndUsageTests`, `SessionImagesTests` | zoom clamping and usage formatting, the log, the image cache |
| `BoardHostTests`, `HostLoopTests` | the board's host as both shells run it (every handler through the JSON the board sends, the scan pushes and when they are held back, the watchers, saves and their notices, hand edits, shutdown's emergency copy, the usage poll's pacing, the title), on a real loop with a fake shell (`Fixtures\HostRig.cs`); the loop thread and the debouncer |
| `BoardServerTests` | the web host: loopback only, the token link and its strict cookie, the Host and Origin checks, guard headers, what the image route will and won't serve, the socket bridge end to end, one tab at a time, the stop handshake, the token file, `--serve`'s arguments |
| `WebBoardShellTests` | the web shell's hold on the board, without a server: the newest tab wins and the one it replaced is closed as superseded, messages reach the holder only, and many tabs attaching at once leave one holder with every other closed once |
| `BridgeRouterTests`, `BridgeContractTests` | every message name parses to its record and reaches its handler; the payloads carry every key the board reads; `Snapshots\state.json` is the golden copy |
| `JsTests` + `js\*.test.js` | the board script under Node (below) |

`BridgeContractTests` compares the serialised state payload with `Tests\Snapshots\state.json`. After a
deliberate change to the payload, regenerate it with `CSO_UPDATE_SNAPSHOTS=1` set for one run, and review the
diff before committing.

## JavaScript tests

`Tests\js` holds `node --test` suites for the board script (`webbridge.test.js` covers the browser's bridge, with
the page loaded the way the web host serves it and a fake WebSocket). `harness.js` loads the board script — the
`wwwroot\js\*.js` files, in the order `wwwroot\index.html` lists them, each as its own script so a load-order
slip fails here as it would in the browser — into a Node `vm` context with a permissive fake DOM (no rendering,
no bridge unless asked for), so the card-state, filter, cache and Markdown logic can be exercised directly. Run them with
`node --test Tests\js`, or let `dotnet test` run them for you (`JsTests.cs` shells out to Node and skips when it
is not installed).
