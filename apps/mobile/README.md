# HERE · iOS app

Expo SDK 58, React Native 0.88, iOS 27.

## Run

You need Node 22, Xcode 27 with an iOS 27 simulator, CocoaPods, and a [Supabase](https://supabase.com) project with anonymous sign-ins turned on.

```bash
# database, from the repo root
supabase link
supabase db push
supabase/demo/run.sh    # demo venues and people

# app
cd apps/mobile
cp .env.example .env    # project URL and publishable key
npm install
npx expo run:ios
```

Check-in needs you within 30 m of a venue. To stand in Kadıköy on the simulator:

```bash
xcrun simctl location booted set 40.98936,29.02446
```

## Structure

```
src/app/          screens (Expo Router)
src/components/   glass surfaces, cards, pin slider, native SwiftUI controls
src/data/         database reads, app state, demo content
src/i18n/         English and Turkish strings
src/lib/          Supabase client, location, the 4 AM night cycle
scripts/          app icon, tab icon and grain generators
../../supabase/   migrations, demo world, database tests
```

## Check

```bash
npx tsc --noEmit
npx expo lint
../../supabase/tests/run.sh
```
