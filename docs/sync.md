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
- **Your own website**: the same file as cloud sync ([relay/](../relay/README.md)). Each device has a box of its own, named after the log's key and its device id, and everything in it is encrypted with that key. A device learns of a new one from `devices`: the code it scans to join already holds the id it will use.

Reference photos are sent by the device that took them. Scans, edits and their folders are never sent.
