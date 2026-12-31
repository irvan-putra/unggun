# unggun

Unggun (Indonesian for bonfire) tracks the GitHub projects you have installed on your Android phone, tells you when a new release is out, and installs it through the stock Android installer with as little tapping as Android allows.

Unggun is a native Android app (Kotlin) that reimplements the GitHub-source semantics of [Obtainium](https://github.com/ImranR98/Obtainium) 1.7.4. This repository is forked from upstream; the original work is by Imran Remtulla and the Obtainium contributors, and the code remains GPL-3.0. See `NOTICE.md` for what changed and `docs/NATIVE-RECODE-SPEC.md` for the specification.

- Package: `com.vanipy.unggun`, launcher name `unggun`
- Source: the native app under `native/`
- Experimental. Installed outside Play, not affiliated with upstream; please do not file Unggun bugs in upstream's tracker

The roadmap is the [Roadmap ideas](#roadmap-ideas): one line per item, each pointing at its issue.

## What it does

- Tracks GitHub repositories you add (paste one URL per line)
- Checks for new releases on demand, with a per-app prerelease toggle
- Notifies you when an update is available; per-app "track only" mode notifies without installing
- Installs updates through the stock PackageInstaller; on Android 12+ installs skip the confirm dialog once unggun is the installer of record, including unggun updating itself
- Optional delete-after-install to keep the APK cache clean
- Respects GitHub rate limits: shows the retry time and stops early instead of hammering the API

Not yet: background update checks. Checks run when you tap. Silent updates depend on the Android build and were tested only on a Samsung A24.

## Background

Android decides how many taps an update costs and whether the signing key survives it. The five routes compared - an updater inside each app, a hub app like this one, an own F-Droid repo, Google Play tracks, and manual APKs - are in [Android app updates without the APK hunt](https://vanipy.com/kaji/android-app-updates/).

## Install

Download `unggun-vX.Y.Z.apk` from the [latest release](https://github.com/irvan-putra/unggun/releases) then open it. You can check it against the SHA-256 digest GitHub shows for the file. The release notes list the signing certificate to check. New versions install over old ones.

## Build

    git clone https://github.com/irvan-putra/unggun
    cd unggun/native
    ./gradlew assembleDebug

CI (`native-ci.yml`) builds, runs unit tests and an emulator smoke test. The manual `native-release.yml` builds and signs the release APK, checks package, version and certificate, and publishes a GitHub pre-release.

Icons: `pip install pillow==12.3.0 && python3 tools/badge_icon.py X.Y.Z` writes the launcher and notification icons with the version strip.

## Roadmap ideas

- **Update-run pill (idea).** While an update check or install run is active, show an Android 16 Live Update (promoted ongoing notification): how many repos have been checked, or the app being installed, as the status-bar chip, with one action that returns to the run. It shows only while a run is actually in progress and clears when it finishes; a finished run never leaves an "updates are waiting" nag behind. Below Android 16 it degrades to the normal ongoing notification. Background: [Continue Reading pill](https://vanipy.com/kaji/continue-reading-pill/). Nothing built. Tracked as issue #1.

- **The page's own script is measured in a browser (started).** `tools/coverage.mjs` loads `site/` in headless Chrome and drives the checker end to end with GitHub's API stubbed, so the page's script is measured by what it actually runs rather than by a unit test. 56 of 66 ranges today; the gap is the obtainium JSON failure path and the branches behind a release list with nothing in it. Tracked as issue #4.
- [Mutation testing: PIT on the JVM unit tests, the gate and the first measurement](https://github.com/irvan-putra/unggun/issues/5)

**The app**

- [Update-run pill](https://github.com/irvan-putra/unggun/issues/1)

**Coverage and checks**

- [Bring the native app to 100 on every counter](https://github.com/irvan-putra/unggun/issues/2)
- [Coverage: measure the page's script in a real browser, and close the gap](https://github.com/irvan-putra/unggun/issues/4)
- [Mutation testing: PIT on the JVM unit tests, the gate and the first measurement](https://github.com/irvan-putra/unggun/issues/5)

## License

GPL-3.0, see `LICENSE.txt`. Original work copyright Imran Remtulla and Obtainium contributors.

---

Built with AI assistance (Instinct and others). Not everything has been reviewed by Irvan.
