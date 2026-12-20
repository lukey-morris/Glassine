## Download

| System | File |
|---|---|
| macOS (Apple silicon) | `Glassine-{{VERSION}}-mac-arm64.dmg` |
| Windows (64-bit) | `Glassine-{{VERSION}}-win-x64.exe` |
| Linux (64-bit) | the `.AppImage` (any distro) or the `.deb` (Debian, Ubuntu) |

ExifTool is bundled, so there's nothing else to install.

### First launch

<!-- signed-mac -->
**macOS**: open the `.dmg` and drag **Glassine** to **Applications**. The app is signed and notarized by Apple, so it opens like any other app.

The Windows build isn't signed with a Microsoft certificate yet, so Windows may ask you to confirm the first time.
<!-- /signed-mac -->
<!-- unsigned-mac -->
These builds aren't signed with an Apple or Microsoft developer certificate yet, so your computer will ask you to confirm the first time.

**macOS**
1. Open the `.dmg` and drag **Glassine** to **Applications**.
2. Open Glassine. macOS says it can't verify the developer. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down to **Security** and click **Open Anyway** next to Glassine, then confirm with your password.

You only need to do this once per version. (Or in Terminal: `xattr -dr com.apple.quarantine /Applications/Glassine.app`)
<!-- /unsigned-mac -->

**Windows**: if SmartScreen says "Windows protected your PC", click **More info → Run anyway**.

**Linux**: make the AppImage executable (`chmod +x Glassine-*.AppImage`) and run it, or install the `.deb` with `sudo apt install ./Glassine-*.deb`.

Your library (`glassine.db`) lives in the app's data folder, so upgrading keeps all your rolls. `SHA256SUMS.txt` lists checksums for every file.

