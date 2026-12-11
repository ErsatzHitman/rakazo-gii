# Mobile emulator smoke test

This opt-in [Maestro](https://maestro.mobile.dev/) flow exercises sign-in, bot creation,
thread messaging, and computer takeover/release on a real Android emulator or iOS simulator. It
expects a running Rakazo stack and deliberately stays out of ordinary pull-request CI.

## Prerequisites

1. Install the Maestro CLI and start an Android emulator or iOS simulator.
2. Start Rakazo's database, API, worker, and sandbox supervisor. The computer portion requires a
   working sandbox provider (the normal local Docker provider is sufficient).
3. Create a disposable test account through the mobile or web sign-up screen. Never use a
   production account or put credentials in this repository.
4. Build/install the native app with an API URL that the emulator can reach. For the standard local
   ports, use `http://10.0.2.2:3100` on the Android emulator and `http://127.0.0.1:3100` on the iOS
   simulator. For example:

   ```sh
   EXPO_PUBLIC_API_URL=http://10.0.2.2:3100 pnpm --filter @rakazo/mobile android
   ```

## Run

Pass all fixture values at invocation time so credentials never land in source control:

```sh
pnpm --filter @rakazo/mobile test:e2e -- \
  -e RAKAZO_E2E_EMAIL=mobile-smoke@example.test \
  -e RAKAZO_E2E_PASSWORD='replace-with-the-disposable-password' \
  -e RAKAZO_E2E_MESSAGE=mobile-smoke-message
```

`clearState` resets the app's local session and endpoint data; it does not delete server-side bots.

## Screenshot catalog

Run **Actions → mobile Android screenshots → Run workflow** to build the app, seed an isolated fake
workspace, capture light and dark Android emulator views, upload diagnostics for seven days, and publish a
persistent gallery beside the Playwright reports.

## Foldables and large screens

Create the emulators with `avdmanager create avd -n <name> -k <system image> -d <device id>` using the
device ids `pixel_9_pro_fold`, `7.6in Foldable` (vertical hinge), `6.7in Foldable` (horizontal hinge),
`pixel_tablet` and `resizable`. Install a development build made after a fresh `expo prebuild`, so it
includes the fold module and the manifest plugin: Metro alone cannot change `configChanges`.

- Posture: `adb shell cmd device_state print-states`, then `adb shell cmd device_state state <n>`. Also `adb emu fold`, `adb emu unfold` and `adb emu sensor set hinge-angle0 <degrees>` (0 to 30 closed, 30 to 150 half-open, 150 to 180 open). Rotate with `adb emu rotate`.
- Window size: `adb shell wm size <w>x<h>` and `adb shell wm density <dpi>`, undone with `wm size reset` and `wm density reset`. Divide pixels by `density / 160` to get dp. Inner displays: about 690x829 dp (`1812x2176` at 420), exactly 841x701 dp (`2208x1840` at 420).
- Activity survival: run `adb shell wm density 480` then `adb shell wm density reset` with a draft typed and a screen pushed. The app must keep its process id and `adb logcat -b events -d | grep -E 'wm_(create|destroy|relaunch|restart)_activity'` must show no new entries.
- Stable captures: enable demo mode (`settings put global sysui_demo_allowed 1`, then the `com.android.systemui.demo` broadcasts) and use `adb exec-out screencap -p`.
- Layout rules live in pure functions with unit tests: `lib/layout/window-class.test.ts`, `shell-layout.test.ts` and `fold-layout.test.ts`; the manifest change is covered by `plugins/with-android-fold-config-changes.test.js`.
- A wide side system column (84 pt in the unit tests) cannot be reproduced on Android, and iOS needs a Mac.
