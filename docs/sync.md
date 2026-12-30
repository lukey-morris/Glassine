# How devices share one log

With **Sync** on, every device keeps the whole log and none is in charge. This page is for anyone working on it: `server/src/sync/log.js`, `ios/Core/…/SharedLog.swift` and `android/core/…/SharedLog.kt` follow it and have to agree. `scripts/sync-cases.json` holds cases all three are tested with.

Pairing a phone with a computer is separate, and still what sends contact sheets to a tablet.

## The records

A log is a set of items. Each has an id that never changes (`uid`), a type, and fields. Every field remembers when it was set and by which device:

```json
{ "v": 1, "device": "9f2c…", "name": "iPhone", "at": 1798667194000,
  "devices": { "9f2c…": { "name": "iPhone", "added": 1798667194000 } },
  "items": { "41ab…": { "t": "frame", "s": [[1798667194000, "9f2c…", { "roll": "77d0…", "number": 4, "aperture": 5.6 }]] } } }
```

`s` groups the fields that were set at the same moment. The file is raw deflate.

- **Joining two logs** takes the newest of every field. Order, repeats and gaps don't matter, so nothing has to be confirmed.
- **Times** are milliseconds, and always later than any the device has seen, so an edit made after reading another device's edit wins even if the clocks differ. The device's id settles a tie.
- **Unknown types and fields are kept** and passed on, so an older version doesn't lose what a newer one added. `v` goes up only for a change older versions must not touch, and they then stop and ask for an update.
- **A deletion** is the field `_x`. It counts only while it's the newest thing about the item, or, for a roll, about any of its frames. A camera, lens or film that something still uses stays.
- References (`roll`, `frame`, `camera`, `lens`, `default_lens`, `stock`) hold uids. `segments` is `uid:start,uid:start`.
- A film's uid is `stock:` and its name in lower case; barcodes, formats, and filters and accessories work the same way (`barcode:`, `format:`, `extra:`). A frame's is its `client_id`. The rest are random.

## What a device shows

`view` turns the records into what's shown. It's worked out the same way everywhere, so devices with the same records show the same log:

1. **The same camera or lens added on two devices** becomes one: same name (and format), and the same serial number, or one of them has none and it's the only one of that name on its device. The smaller uid stays. The other gets `_in`, so they stay one even if it's renamed.
2. **Two rolls in one camera** without film backs: the one put in last stays. The others become part-shot rolls. With film backs, a letter used twice goes to the roll put in first and the other gets the next one free.
3. **Two frames with one number**: all are kept. The run of frames that no longer fits is put in the order they were taken and numbered on from where it starts.
4. **A roll code used twice** stays with the smaller uid. A computer gives the other a new one.

What was settled this way (2 to 4) is then stamped as an ordinary change, or a roll would go back into its camera when the other one comes out. The roll gets `check`, the frame numbers to look at, until the user has.

## Noticing changes

A device doesn't record each edit. It compares its own library with `view` of its records, and stamps what differs. That runs right after every change, so the time is the time of the edit, not of the next sync. After joining, `view` is written to the library, so the two are equal again. The library is saved before the records: if the app stops in between, the worst case is that another device's change is stamped again.

An item that isn't in the library counts as deleted only if this device had it.

## Where it's kept

Each device writes only its own file, with everything it knows, and reads the others'. No file has two writers.

- **iCloud**: `Sync/<device>.glassine` in Glassine's folder in iCloud Drive, and reference photos in `Photos/`.
- **Your own website**: the same file as cloud sync ([relay/](../relay/README.md)). Each device has a box of its own, named after the log's secret and its device id, and everything in it is encrypted with a key from the same two. Web hosts block whoever asks too often, so a device asks 20 seconds after a change, otherwise after a minute, then less and less often, up to every 5 minutes.

A device that's in both passes things on, so a phone in iCloud and one on the website keep the same log.

**When** is in `server/src/sync/group.js`, `ios/Core/…/Group.swift` and `android/core/…/Group.kt`. Nothing is written while nothing changes.

**Reference photos** in iCloud stay in `Photos/`, and are removed there once no frame has used them for a week. On the website, the device that took one leaves it until every other device says it has it (`photos` in its file), then takes it off. Scans, edits and their folders are never sent.

## Joining and leaving

- **A code** (`glassine://share?…`) holds the website's address and key, the log's secret, the device that showed it, and a one-use "door": a box where the new device leaves its first file. Only the device that made the code looks there, for a day. That's how the others learn of one they've never heard of. The code opens the log, so the apps don't keep it and don't offer to send it.
- **In `devices`**, `left` later than or the same as `added` means the device is gone. A device that finds itself gone turns Sync off. Everything logged so far stays on it.
- **Off and on again**: the records and uids are kept, so nothing ends up twice.
- **A paired phone** has its log from the computer, under the computer's ids. It can only join a log the computer is in (`pair`, the fingerprint of its certificate), and once the computer has everything from it. It then starts empty and takes the whole log from the records. A tablet stays paired for contact sheets alone.
- **A phone set up from another's backup** is a new device: the file with the device id (`sync.json`) isn't in the backup, so Sync is off there until it joins again.
- **Restoring a backup on the computer** turns Sync off there and gives it a new device id. When it joins again, what the backup brought back is back everywhere, and edits made since win.

## On a Mac

The folder is `~/Library/Mobile Documents/iCloud~com~lukeymorris~glassine/Documents`. Only the iPhone and iPad app can make it, so the desktop app asks for Sync to be turned on there first. macOS asks once whether Glassine may use iCloud Drive files. For tests, `ICLOUD_DIR` (desktop) and `SYNC_DIR` (debug builds of the iPhone app) use a plain folder instead.
