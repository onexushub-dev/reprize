# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

The app is one design language on iPhone and Android (Expo, React Native), always dark. The iPhone is the reference;
Android follows it. The events site (`reprize-lp`, Astro) and Reprize Studio (Mac) are separate surfaces in other
repositories.

## Users

- **Players of sand and court sports** (beach tennis, padel, vôlei, basquete, futevôlei), mostly in Brazil, some in the
  US. They record their own games on a phone on a tripod and save the best plays ("lances") during the game, hands-free.
- **Athletes at an event** (and their parents). They did not record; the organizer's team did. They want their own
  game's clips right after playing, usually on their phone, at the court, often without the app.
- **The event team** (organizer or Reprize staff) who record courts with the app and edit and publish in Reprize Studio.

## Product Purpose

Record a game, keep only the plays worth keeping, and share them as clips with sound and Modo Foco (the frame follows the
ball). Success: the player leaves the court with their best plays already saved, and athletes at an event find their own
game in seconds.

## Positioning

The camera keeps only a short recent window and saves a clip the moment a play happens (voice, gesture, remote, Apple
Watch), so a whole game becomes a handful of clips, not an hour of video. Modo Foco follows the ball on the phone.

## Operating Context

- At the court: bright sun, sweat, one hand, short attention. The phone is often on a tripod far away.
- At an event: a fixed QR code at the venue opens the event page on the site; athletes scan it between games, often on
  mobile data.
- Events pages sell clips (Pix or card); the Studio publishes games during the event; links to recordings open in the
  app.

## Capabilities and Constraints

- Free plan: unlimited recordings, 15 s clips, HD export without sound or Modo Foco. PRO (monthly or annual): 4K, longer
  clips, export with sound and Modo Foco, compile, Apple Watch, share by link. Passe Avulso unlocks one recording.
- A received recording: anyone watches everything in the app; saving or sending needs PRO, the Passe, or the **one
  courtesy per account** (the whole recording free, Full HD, sound, Modo Foco).
- Updates over the air (EAS Update) reach installed builds of the same app version; native changes need a store release.
- Terms: **gravação** is the session, **clipe** the saved video, **lance** the play.

## Brand Commitments

- Name: Reprize. Palette "Placar": Ink ground, Branco text, Âmbar accent (`#FFB000`); red only ever means recording.
- Type: Barlow Condensed (display, uppercase) and Manrope (body).
- Voice: professional pt-BR, short and concrete. Say "clipe", not "vídeo". Avoid slang such as "sai", "vira", "direto".

## Evidence on Hand

- Real event pages on reprizeapp.com/eventos, paywall copy in `docs/marca/paywall-reprize.md`, business rules in
  `docs/produto/modelo-de-negocio-e-pagamentos.md`.
- No testimonials, user counts or conversion numbers may be invented.

## Product Principles

1. Never surprise the player with a lock: show what PRO adds before it matters.
2. The play comes first: fewer steps between the moment and the saved clip.
3. One way in: a link, a QR code or the app should all land on the same recording.
4. Free must still feel complete inside the app; plans change only what leaves it.
