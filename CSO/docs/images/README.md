# Screenshots

The pictures of the app in the manual. All but one are taken by a script, on a
made-up board, so they can be retaken whenever the UI changes.

## Retaking them

Build the app, then run the driver's `docs-shots` command from the folder that
holds `SessionOrganiser.csproj`:

```bash
dotnet build SessionOrganiser.csproj
node .claude/skills/run-session-organiser/driver.mjs docs-shots
```

It starts the app twice, each time on a throwaway board in `%TEMP%` (your own
board is never opened), stages each scene, and overwrites the eight scripted PNGs
in this folder; `vscode-resume.png` is left alone. It takes about a minute. Add `--out <folder>` to write them somewhere
else, so you can compare them before replacing these.

- **The boards** are in
  [`demo-board.mjs`](../../.claude/skills/run-session-organiser/demo-board.mjs):
  a first run on an empty folder, and a team's board for an imaginary
  photo-sharing app, MyApp. Edit the demo board there to change what the screenshots show. Its
  times are relative to when it is seeded, so "12 minutes ago" stays true.
- **The scenes** are `shootFirstLaunch` and `shootDemo` in
  [`driver.mjs`](../../.claude/skills/run-session-organiser/driver.mjs).
- **Consistency**: dark theme, 100% zoom, and a fixed window size (1440×900 for
  the full-window shots) at one image pixel per CSS pixel, whatever your screen
  scaling. The card close-up is taken at twice that.
- **The folders label** reads `C:\Users\you\.claude\projects\C--build-MyApp` in
  every shot. The script writes that over the real scratch path, which has your
  Windows user name in it.
- Rebuild after retaking them so the built-in manual shows the new ones: it reads
  the copy under `bin\`.

## The screenshots

| File | Used in | Scene |
|---|---|---|
| `install-first-launch.png` | installation.md | First run on an empty folder: five empty columns and the "No session files here yet" banner. |
| `quickstart-folder-bar.png` | quick-start.md | The folder bar alone. |
| `quickstart-board.png` | quick-start.md | The whole window with one card open, at the top of **Follow up**. |
| `guide-board-overview.png` | user-guide.md | The whole window: six buckets in five columns, **In progress** and **Waiting on others** stacked. |
| `guide-bucket-stacking.png` | user-guide.md | **Follow up** held mid-drag over the top half of **Waiting on others**, with the blue drop line showing. The drag is a real one, sent through WebView2's drag interception. |
| `guide-card-anatomy.png` | user-guide.md | One open card with its parts numbered 1–13. The numbers are drawn onto the page for the shot; the list under the picture in the user guide explains them, in the order of `ANATOMY` in `driver.mjs`. |
| `guide-filters.png` | user-guide.md | The toolbar's second row, with **Today** and **Yesterday** picked and **15m** caught mid-flash. |
| `guide-find-in-files.png` | user-guide.md | Find in files for "idempotency" over the last fortnight. |
| `vscode-resume.png` | vscode-integration.md | The organiser beside VS Code with the Claude Code panel open. **Taken by hand**, not by the script: see below. |

## Taken by hand: `vscode-resume.png`

The script can't arrange VS Code on screen, so this one is a manual capture: the
organiser running the demo board (`driver.mjs launch --demo`) on the left, and
VS Code with the Claude Code panel open on the right. To retake it, launch the
demo board, put VS Code beside it, and capture both with **Win+Shift+S**.

Before saving it here, check the VS Code half for anything that names a real
project or person: the workspace name in the title bar, file chips above a chat
message, paths in tool output. Paint over anything that does, with the colour
beside it. Three such spots were painted over in the current one.
