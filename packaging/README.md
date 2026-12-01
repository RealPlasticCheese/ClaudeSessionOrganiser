# Build and release

Build packages with the .NET 10 SDK. Windows also needs Node for the JavaScript tests and Inno Setup 6 for the installer. Linux builds use Bash, tar, dpkg-deb, and rpmbuild.

From the repository root, choose a version and run the command for the target platform.

```powershell
.\scripts\build-windows.ps1 -Version 0.1.1
```

```bash
bash scripts/build-linux.sh 0.1.1
```

The scripts write packages to `artifacts/packages/`. Windows users can extract the ZIP or run the installer. WebView2 Evergreen is required.

- **Ubuntu or Debian x64**. install the package with `sudo apt install ./claude-session-organiser_0.1.1_amd64.deb` and run `session-organiser --serve`.
- **Fedora x64**. install the RPM with `sudo dnf install ./claude-session-organiser-0.1.1-1.x86_64.rpm` and use the same command.
- **Portable Linux x64**. extract the `.tar.gz` and run `./session-organiser --serve` from the extracted folder.

The RPM is unsigned. The portable archive requires system libraries, including OpenSSL 3, and a desktop browser opener such as `xdg-open`. The board opens in the default browser. Press **Ctrl+C** in the terminal to stop it.

Run the **Build packages** workflow on the default branch. It picks the next patch version from the Git tags and publishes the tested Windows and Linux packages to GitHub Releases.
