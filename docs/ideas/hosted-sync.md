# Idea: hosted cloud sync

**Status: not planned yet.** Cloud sync today means putting one small file on a website of your own (see [relay/](../../relay/README.md)). If enough people would rather not do that, Glassine could offer a shared relay they can switch on instead. This page is the plan for that, kept here so it's ready if it's asked for. Say so in the [Discussions](https://github.com/lukey-morris/Glassine/discussions) topic if you'd use it.

## What it stores

Each paired phone has its own box of encrypted files:

| File | What it is | Size |
|---|---|---|
| `computer` | The computer's summary for the phone: gear, film stocks, loaded and in-stock rolls with their frames, stats. Replaced when something changes. | about 16 KB for an empty library, roughly 30 to 100 KB for a typical one |
| `phone` | Changes the phone hasn't had confirmed yet | a few KB |
| `photo-….jpg` | Reference photos on their way to the computer, up to 1600 px | 300 to 600 KB each, deleted once collected |

So about 100 KB a person at rest, plus a few MB in transit on photo-heavy days. When nothing has changed, a check gets an empty answer.

## What would change

The relay file (`relay/glassine-relay.php`) only accepts the one key it was saved with, so today it serves one person. A shared relay needs:

1. **Any key, with an invite.** Accept any key (each key already gets its own folder), but only after a one-time sign-up or invite code, so the relay can't be used as free file storage.
2. **Limits.** Space and requests per key, and a cap on the total.
3. **Cleanup.** Remove boxes nobody has touched for about 30 days.
4. **A choice in the app.** Settings → iPhone → Cloud sync offers "Use Glassine's sync" beside "Use your own website". Nothing else in the apps changes: the encryption, box names and messages stay as they are.

## Where it would run

Shared web hosting isn't a good fit. Hosts limit how often one address can ask, and each person's phone and computer make a few hundred requests a day. A small serverless setup, such as Cloudflare Workers with R2 storage, fits better: its free tier covers about 100,000 requests a day, which is a few hundred people, and it costs a few dollars a month past that. It would be a rewrite of the same small protocol, not of the apps.

## Running it for other people

- **Privacy.** Everything is encrypted with a key only the person's phone and computer have, so whoever runs the relay can't read anyone's log or photos. They would still see IP addresses and how much each box holds, so a short privacy page is needed.
- **Expectations.** People will expect it to stay up. The apps already cope with the relay being away (changes wait and are sent again), and "your own website" stays available.
- **Cost.** Small, but ongoing. It could be a supporter perk.
