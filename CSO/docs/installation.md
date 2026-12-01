# Installation & Building

How to get the Claude Session Organiser built, running, and (optionally) packaged
as a standalone exe.

## Prerequisites

### To run a published exe

- **Windows 10 or 11** (x64 or ARM64).
- **WebView2 Runtime.** The board UI is rendered by Microsoft Edge WebView2. The
  Evergreen runtime ships with Windows 11 and all recently-updated Windows 10
  machines. If the app opens to a blank window or fails to start, install it from
  <https://developer.microsoft.com/microsoft-edge/webview2/> (pick *Evergreen
  Bootstrapper*). A self-contained publish bundles the WebView2 *loader*, but the
  runtime itself is a per-machine install.

### To build from source

- **.NET 10 SDK** — <https://dotnet.microsoft.com/download/dotnet/10.0>. Verify with:

  ```powershell
  dotnet --version   # should print 10.x
  ```

- **Visual Studio 2026** (optional) — any edition, with the *.NET desktop
  development* workload, if you prefer an IDE over the CLI. VS Code with the C#
  Dev Kit also works.

- **Linux or macOS** can build it too, with the same SDK: `dotnet build
  SessionOrganiser.slnx` builds every project there (`EnableWindowsTargeting` in
  `Directory.Build.props` fetches the Windows Desktop targeting pack). The app is
  WPF, so running it, and the tests that reference it, still needs Windows.

### For the VS Code integration features

- **VS Code** with the **Claude Code extension** (`anthropic.claude-code`)
  installed. Without it the board still works fully as an organiser; only the
  "resume in VS Code", "new session" and "open at line" actions need it.
  See [VS Code Integration](vscode-integration.md).

## Dependencies

The project is deliberately tiny. The complete dependency list:

| Dependency | Version | Purpose |
|---|---|---|
| `Microsoft.Web.WebView2` (NuGet) | 1.0.4258.31 | Hosts the HTML/JS board UI inside the WPF window |
| .NET 10 (`net10.0-windows`, WPF) | 10.x | Application framework |
| ASP.NET Core (`Microsoft.AspNetCore.App`, part of .NET 10) | 10.x | Kestrel, for serving the board to a browser (`--serve`); see [Using it in a browser](user-guide.md#using-it-in-a-browser) |

The web UI (`wwwroot/index.html` and `wwwroot/js/`) has **zero** external dependencies — no npm, no
frameworks, no CDN. It's one self-contained HTML file with inline CSS and JS.

## Build and run from source

```powershell
git clone <this-repo>
cd <the folder holding SessionOrganiser.csproj>
dotnet restore
dotnet run
```

`dotnet run` builds Debug and launches the app. Equivalent explicit steps:

```powershell
dotnet build -c Release
.\bin\Release\net10.0-windows\SessionOrganiser.exe
```

In Visual Studio: open `SessionOrganiser.slnx` (or the `.csproj`) and press **F5**.

> Note: `wwwroot\index.html` and `wwwroot\js\*.js` are copied next to the exe at build time
> (`CopyToOutputDirectory=PreserveNewest` in the csproj). If you ever see a blank
> window after moving binaries around by hand, check that a `wwwroot` folder with
> `index.html` sits beside `SessionOrganiser.exe`.

## Trying it on made-up data

To try a change without touching your own board, the driver in
`.claude/skills/run-session-organiser/` starts the Debug build on a throwaway one.
It needs **Node 22 or later**. Build first, since it launches what's in `bin\Debug`:

```powershell
dotnet build SessionOrganiser.csproj
node .claude/skills/run-session-organiser/driver.mjs launch --demo --rich
```

There are three boards to choose from:

| Command | The board |
|---|---|
| `launch` | One short session and one non-Claude item: the smallest board that works. |
| `launch --demo` | The board the docs screenshots are taken on: 14 sessions and 3 items for an imaginary photo-sharing app, with tags, notes, a fork and branch history. |
| `launch --demo --rich` | The same 17 cards with deep conversations (one over the report's size limit), pasted screenshots, and notes with checklists, tables, code, links and pictures. The report opens on **Show Max**. |

`quit` closes it again:

```powershell
node .claude/skills/run-session-organiser/driver.mjs quit
```

- **Your real board is never opened.** The driver points the app at a scratch
  store in `%TEMP%\session-organiser-run\` (see
  [Running against a different store folder](configuration.md#running-against-a-different-store-folder)),
  so it runs beside your own copy of the app.
- **Every launch starts fresh.** The scratch store and sessions folder are wiped and
  seeded again, and every time on the board is relative to the launch, so the
  dates are always current. Anything you change there is gone on the next launch.
- **One at a time.** If a launch says `already running`, run `quit` first.

The boards are defined in `demo-board.mjs` and `demo-rich.mjs` beside the driver.
`SKILL.md` in the same folder covers the rest: driving the app from the command
line, screenshots, the smoke test and running the tests. To retake the docs
screenshots, see [`images/README.md`](images/README.md).

## Publish a single-file exe

To produce a portable, self-contained build (no .NET install needed on the target
machine):

```powershell
dotnet publish SessionOrganiser.csproj -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
```

The output lands in:

```
bin\Release\net10.0-windows\win-x64\publish\
```

Copy that folder anywhere (network share, another PC, a USB stick) and
double-click `SessionOrganiser.exe`. The target machine still needs the WebView2
Runtime (see prerequisites) — practically every up-to-date Windows box has it.

The ASP.NET Core runtime the web host (`--serve`) runs on is bundled too, which
is about 28 MB of the exe. A *framework-dependent* publish (without
`--self-contained`) needs both the .NET Desktop Runtime and the ASP.NET Core
Runtime on the target machine, even for the window: the app references both. The
.NET SDK includes them, so building from source needs nothing more.

For ARM64 Windows, substitute `-r win-arm64`.

## First launch

1. The window opens centred, with the default board: **Backlog · To do ·
   In progress · Follow up · Done**.
2. The folder bar at the top points at a default sessions path
   (`%UserProfile%\.claude\projects\C--build`). Unless that happens to be your
   project, the board will be empty and an info banner explains why.
3. Click the folder label, then **Add folder…**, and select your project's session
   folder (or **Add all projects** to watch every Claude Code project at once):

   ```
   %UserProfile%\.claude\projects\<project-slug>
   ```

   Claude Code creates one folder per project; the slug is the project's absolute
   path with `\`, `:` and `.` replaced by dashes. For example, a project at
   `C:\build\MyApp` stores its sessions in
   `%UserProfile%\.claude\projects\C--build-MyApp`. If you're unsure, open
   `%UserProfile%\.claude\projects\` in Explorer and look at the folder names.
4. Cards appear immediately, newest activity first, all in **Backlog**. From
   here, see the [Quick Start](quick-start.md) or the [User Guide](user-guide.md).

![First launch on an empty folder: five empty columns under a blue banner reading No session files here yet](images/install-first-launch.png)

*First launch on a folder with no sessions in it yet: five empty columns, and a
banner saying so under the folder bar.*

Your folder choice, window size/position, zoom, theme and everything else you do
in the app persist in `%AppData%\ClaudeSessionOrganiser\organiser.json` — see
[Configuration](configuration.md).

## Updating

The app has no auto-update. Pull the repo and rebuild, or re-publish and replace
the exe. Your data is unaffected: `organiser.json` lives in `%AppData%`, entirely
outside the build output, and old stores are forward-compatible (missing fields
get sensible defaults on load).

## Uninstalling

1. Delete the build/publish folder (or wherever you copied the exe).
2. Optionally delete `%AppData%\ClaudeSessionOrganiser\` — this removes your
   board organisation, backups, and the WebView2 browser cache the app keeps
   there. Your Claude sessions are untouched either way.
