# HERE · iOS app

The HERE prototype: an iOS-first [Expo](https://expo.dev) app built for iOS 27 and Liquid Glass with Expo SDK 58 and React Native 0.88 (New Architecture, React Compiler). Data comes from the HERE Supabase project ([docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) §5.0.1): copy `.env.example` to `.env` and fill in the project URL and publishable key.

## Run

You need:

- Node 22
- Xcode 27 with the iOS 27 simulator
- CocoaPods

On the simulator it runs as a development build. For a quick look on a phone, Expo Go works too: same Wi-Fi as the Mac, `npx expo start`, scan the QR code. Expo Go opens the project only when it and the CLI (`npx expo login`) are signed in to the same Expo account. The custom app icon and iOS 27 SDK features need a development build.

```bash
npm install
npx expo run:ios --device "iPhone 18 Pro"
```

Once the build is installed, `npx expo start` is enough for JavaScript changes.

Rebuild after any change to `app.json`, the config plugins or native packages:

```bash
npx expo prebuild -p ios --clean && npx expo run:ios
```

Checks (CI runs both):

```bash
npx tsc --noEmit
npx expo lint
```

## Structure

```
src/app/          screens (Expo Router)
                  (tabs): home · explore · here · messages · profile
                  venue/[id] · chat/[id] · check-in sheet · settings · edit-profile · …
src/components/   shared UI: glass surfaces, cards and rows, pin slider, profile parts,
                  native controls (SwiftUI on iOS through @expo/ui)
src/data/         database reads (db.ts), app state (store.tsx), types and the demo seed source (mock.ts, mock.en.ts)
src/i18n/         strings per area (common, home, messages, profile, settings), Turkish and English
src/lib/          Supabase client, device location, the 04:00 night cycle, Turkish name grammar, profile rules
plugins/          config plugin that copies the tab icons into the iOS asset catalog
scripts/          generate-brand.py · generate-tab-icons.swift · generate-noise.swift · build-media-kit.py
```

## Notes

- **Data.**
  - Each phone signs in anonymously (no password), then picks a name and username. "Admin girişi" under the terms on the welcome screen does the same; it goes before the store release.
  - The demo world (`supabase/demo/`) has 46 venues in Istanbul, New York, Los Angeles, London and Barcelona (two of them by Alkent 2000 in Büyükçekmece, for on-site tests), and demo people who check in, chat and post through the day.
  - Location is real. Check-in works within 30 m of a venue (100 m in open spaces). On the simulator: `xcrun simctl location booted set 40.98936,29.02446` (Kadıköy).
  - Appearance, language, read chats and mutes stay on the device.
- **Languages.** Pick one in Settings › Language: System, Türkçe or English.
  - To add a string, put it in the matching module under `src/i18n/strings/` in both `tr` and `en`; TypeScript enforces the same shape.
  - Read strings with `useT()`.
  - Helpers like `formatDistance(m, t)` and `minutesAgo(ts, t)` take the dictionary so they update the moment the language changes.
- **Brand.**
  - `python3 scripts/generate-brand.py` (Pillow, numpy) regenerates:
    - the app icon (Icon Composer)
    - the splash and Android icons
    - the favicon
    - the pull-to-refresh spin sprite
  - The balloon letters come from a Poisson-inflated glyph mask, shaded like latex.
- **Messages tab dot.** iOS draws this tab icon itself: a Swift script runs in the simulator and writes it to `assets/xcassets/`, and `plugins/with-xcassets.js` copies it into the asset catalog at prebuild. That keeps the dot red while the icon follows light and dark mode.
- **Media kit.** `scripts/build-media-kit.py` builds [`docs/media-kit/here-media-kit.jpg`](../../docs/media-kit/README.md) from English screenshots.
- **Design rules.** Liquid Glass usage, colors, type and every design decision (T-xx) are in [docs/TASARIM.md](../../docs/TASARIM.md) (Turkish).
