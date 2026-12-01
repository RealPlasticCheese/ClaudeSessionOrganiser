# Build and release

Build packages with the .NET 10 SDK. Windows also needs Node for the JavaScript tests and Inno Setup 6 for the installer. Ubuntu and Debian builds use Bash and `dpkg-deb`.

From the repository root, choose a version and run the command for the target platform.

```powershell
.\scripts\build-windows.ps1 -Version 0.1.0
```

```bash
bash scripts/build-linux.sh 0.1.0
```

The scripts write packages to `artifacts/packages/`. Windows users can extract the ZIP or run the installer. WebView2 Evergreen is required. On Ubuntu or Debian x64, install the package with `sudo apt install ./claude-session-organiser_0.1.0_amd64.deb` and run `session-organiser --serve`. The board opens in the default browser. Press **Ctrl+C** in the terminal to stop it.

Run the **Build packages** workflow on the default branch with a new version to publish the tested installers and ZIP to GitHub Releases.
