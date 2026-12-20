# Signing and notarizing the Mac app

Release builds are signed with a Developer ID certificate and notarized by Apple as soon as five repository secrets exist. Until then, releases are ad-hoc signed and users need **Open Anyway** on first launch. Nothing else in the repo needs to change.

This is a one-time setup, about 20 minutes once your Apple Developer membership is active.

## 1. Join the Apple Developer Program

Enroll at [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll/) as an individual ($99 a year). Approval can take up to two days.

## 2. Create a Developer ID Application certificate

On your Mac:

1. Open **Xcode → Settings → Accounts**, add your Apple ID if it isn't there, select your team and click **Manage Certificates…**
2. Click **+** and choose **Developer ID Application**.

(No Xcode? Create a certificate signing request in **Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority**, upload it at [developer.apple.com/account/resources/certificates](https://developer.apple.com/account/resources/certificates/list) as a *Developer ID Application* certificate, then double-click the downloaded `.cer`.)

## 3. Export it as a .p12

1. Open **Keychain Access → login → My Certificates**.
2. Right-click **Developer ID Application: Your Name (TEAMID)** → **Export…**, save as `glassine.p12` and choose a strong password.
3. Copy it as base64 for GitHub:
   ```sh
   base64 -i glassine.p12 | pbcopy
   ```

Keep the `.p12` somewhere safe (a password manager) and delete any other copies.

## 4. Make an app-specific password

Sign in at [account.apple.com](https://account.apple.com), open **Sign-In and Security → App-Specific Passwords**, and create one called "Glassine notarization". Apple uses it to accept the upload for notarization.

Your **Team ID** is the 10-character code in brackets on the certificate's name, also shown under **Membership details** at [developer.apple.com/account](https://developer.apple.com/account).

## 5. Add the secrets to GitHub

In the repository, go to **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret | Value |
|---|---|
| `CSC_LINK` | the base64 text from step 3 |
| `CSC_KEY_PASSWORD` | the `.p12` password from step 3 |
| `APPLE_ID` | your Apple ID email |
| `APPLE_APP_SPECIFIC_PASSWORD` | the password from step 4 |
| `APPLE_TEAM_ID` | your Team ID |

## 6. Release

Tag a release as usual. In the Release workflow's macOS job, the **Check the Mac app is signed and notarized** step should pass, and the draft release notes will no longer include the Open Anyway steps. Notarization usually adds a few minutes to the Mac build.

Only the Release workflow signs. The CI builds on every push stay unsigned, so they don't use notarization requests or need the secrets.

## Renewing

The membership renews yearly. A Developer ID certificate lasts five years: when it's replaced, export the new one and update `CSC_LINK` and `CSC_KEY_PASSWORD`. Apps signed and notarized before then keep working.
