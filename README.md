<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.webp">
  <img src="docs/media/hero-light.webp" alt="HERE: map, home, check-in, venue chat and profile screens">
</picture>

**HERE** is a social app for nights out, built around places instead of people. See which venues are alive around you, check in when you get there, and talk to everyone in the room.

An iOS design and product prototype, in English and Turkish.

## Tonight

The home screen answers one question: where is everyone? Fuchsia is saved for what is live and for the one thing to do next.

![Home, map and venue screens](docs/media/tonight.webp)

## Check in

No button. You slide a pin down until it sticks, then land in the venue's chat. It only works when you are really there, and the chat clears itself at 4 AM.

![Composing a check-in, sliding the pin and landing in the chat](docs/media/check-in.webp)

## The morning after

Chats disappear, nights don't. Each night leaves a photo on your calendar, and the places you still want to go wait in your To‑HERE list.

![Memories calendar, a post and the To-HERE list](docs/media/memories.webp)

## Look and feel

Two colors, one typeface, and a soft gradient that gives Liquid Glass something to bend.

![Logo, colors, type, tab bar and backdrops](docs/media/system.webp)

It adapts to the foldable iPhone too: a sidebar when open, a vertical tab bar when closed.

![HERE on iPhone Duo, open and closed](docs/media/foldable.webp)

## Under the hood

Expo and React Native with native SwiftUI controls, on Supabase (Postgres, row-level security, realtime). [Run it yourself](apps/mobile/README.md).

<sub>People and venues in the demo are fictional. Photos from [Unsplash](https://unsplash.com), portraits from [Random User](https://randomuser.me).</sub>
