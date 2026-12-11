# Signing and notarizing the macOS build

Until the secrets below exist, the release workflow still builds the macOS `.dmg`, but it is only
**ad-hoc signed**. It runs on Apple Silicon, but macOS shows "can't be opened because Apple cannot
check it for malicious software". Once the secrets are added, the next release is signed with your
Apple Developer ID and notarized, and that warning goes away. No code or workflow change is needed.

Needs: an Apple Developer Program membership, a Mac (to create the certificate), and admin access
to the GitHub repository. The account holder creates the certificate.

## 1. Create the certificate (on a Mac)

1. Open **Keychain Access > Certificate Assistant > Request a Certificate From a Certificate
   Authority**. Enter your email and name, choose **Saved to disk**, and save the `.certSigningRequest`.
2. Go to <https://developer.apple.com/account/resources/certificates/add>, choose
   **Developer ID Application** (not "Apple Development" or "Mac App Distribution"), upload the
   request file and download the `.cer`.
3. Double-click the `.cer` so it is installed in Keychain Access (**login** keychain, **My Certificates**).
4. In Keychain Access, find **Developer ID Application: Your Name (TEAMID)**. Right-click it,
   **Export**, format `.p12`, and choose a password. Remember it: it becomes
   `APPLE_CERTIFICATE_PASSWORD`.
5. Turn the `.p12` into one line of base64 and copy it:

       base64 -i certificate.p12 | pbcopy

6. Copy the exact certificate name. This lists it:

       security find-identity -v -p codesigning

   Use the text in quotes, for example `Developer ID Application: Your Name (ABCDE12345)`.

## 2. Notarization credentials

Create an app-specific password (the normal Apple ID password does not work):

1. Sign in at <https://appleid.apple.com>.
2. **Sign-In and Security > App-Specific Passwords > +**, name it `nuha-portal-ci`, and copy the
   `xxxx-xxxx-xxxx-xxxx` value (shown once).

Your **Team ID** is the 10-character code at <https://developer.apple.com/account> under
**Membership details**.

## 3. Add the GitHub secrets

Repository **Settings > Secrets and variables > Actions > New repository secret**
(`aprp19/nuha-desktop-portal`). Create all six:

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE` | The base64 text from step 1.5 |
| `APPLE_CERTIFICATE_PASSWORD` | The `.p12` password from step 1.4 |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Your Name (TEAMID)` from step 1.6 |
| `APPLE_ID` | The Apple ID email |
| `APPLE_PASSWORD` | The app-specific password from step 2 |
| `APPLE_TEAM_ID` | The Team ID |

The existing `TAURI_SIGNING_PRIVATE_KEY` and its password are separate (they sign updates) and stay
as they are.

Afterwards delete the `.p12` file and any copy of the password or base64 text. Do not commit them
or paste them into chat or issues.

## 4. Check it worked

1. Push a pre-release tag, for example `git tag v0.1.2-rc1 && git push origin v0.1.2-rc1`.
2. In **Actions**, open the **Release** run, then the macOS job, and its **Choose macOS signing**
   step. It should print "Signing with the Developer ID certificate." and "Notarizing." If it shows
   a warning instead, a secret is missing or misnamed.
3. Download the `.dmg` from the pre-release on a Mac and open it. There should be no security
   warning. To inspect the result:

       spctl -a -vv "/Applications/Nuha Portal.app"      # accepted, source=Notarized Developer ID
       codesign -dv --verbose=4 "/Applications/Nuha Portal.app"

Notarization can take a few minutes; the build waits for it.

## Troubleshooting

- **"no identity found"**: `APPLE_SIGNING_IDENTITY` does not match the certificate name exactly,
  or the `.p12` was exported without the private key. Export the certificate from **My Certificates**
  so the key comes with it.
- **Notarization rejected**: the run's log links to Apple's report. Common causes are an app-specific
  password that was revoked, or a wrong Team ID.
- **Cert expired**: Developer ID certificates last 5 years. Repeat step 1 and update the secrets.

## Without the certificate (what testers do now)

Open the `.dmg`, drag Nuha Portal to Applications, then either right-click it and choose **Open**
(twice if needed), or run:

    xattr -cr "/Applications/Nuha Portal.app"
