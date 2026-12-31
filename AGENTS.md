# Repository Guidelines

## Project Structure

MossTerm combines an Android host with a WebView. Start in `src/CodexShellXX.java` for Android lifecycle and bridge calls. Other classes in `src/` handle login, sessions, permissions, and project transfers.

Edit the shipped interface in `src/www/`. The entry point is `index.html`, shared state lives in `app.js`, and feature modules such as `picker.js` have matching stylesheets. Keep local SVGs alongside the UI. Register new packaged assets in `tools/repack.js` and check whether `tools/make-demo.js` needs to inline them.

## Build and Local Development

Use Node.js 22 to match CI. Run commands from the repository root.

- `node tools/make-demo.js out/MossTerm-demo.html` builds a standalone offline demo. Open it in a browser to exercise simulated sessions.
- `node --check src/www/picker.js` checks syntax. Repeat for each changed JavaScript file.
- `node tools/build-release.js --version "$VERSION" --code "$CODE" --unsigned` builds unsigned full and lite APKs. Set `BASE_APK` and `ANDROID_JAR` first. See `README.md` for the base package, JDK 21, SDK tools, and signing steps.

## Coding Style

Use two spaces in JavaScript and four in Java. Follow adjacent CSS formatting. Use camelCase for functions and element IDs, PascalCase for Java classes, and kebab-case for CSS classes. Keep user-facing strings consistent with the surrounding Chinese UI. Preserve bridge method names and engine-provided IDs.

## Testing

Add regression cases to the relevant `tools/test-<feature>.js` suite. Run `node tools/test-appjs.js` for session logic. For UI changes, install Playwright and Chromium, then run `WEB_DEMO=out/MossTerm-demo.html node tools/test-ui.js`. Check touch behavior with `node tools/test-motion.js` and system insets with `node tools/test-insets.js`.

Run `bash tools/test-native.sh` for Java changes. Set `ANDROID_JSON_JAR` to enable the additional protocol and integration checks. CI lists the suites in `.github/workflows/ci.yml`.

## Commits and Pull Requests

Use short, scoped subjects such as `fix(ui): preserve drafts on Back` or `test: cover mode cancellation`. Describe the behavior change, link related issues, and list tests run. Include before-and-after screenshots for visual changes. Keep credentials, signing keys, and generated APKs out of commits.
