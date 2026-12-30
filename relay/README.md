# Glassine relay

Cloud sync is optional and off by default. Glassine works fully on one computer without it, and the iPhone app syncs over your own Wi-Fi without it. Turn it on if you want your phone and computer to stay in step when they're on different networks, or aren't on at the same time.

There's no Glassine account or service. You put one small file on a website of your own, and your phone and computer leave messages for each other there. They're encrypted with a key that only the paired phone and computer have, so the website and its host can't read your log. What passes through is your log, film stock, gear, stats and the phone's reference photos. Scans stay on your computer.

## Set it up

You need a website with `https://` that runs PHP 8 or later, which most web hosting does.

1. In Glassine on your computer, open **Settings → iPhone**, turn on **Cloud sync**, and choose **Save the website file**. The file it saves has your own key in it, so don't share it.
2. Upload `glassine-relay.php` to your website, for example with your host's file manager into `public_html`. A folder of its own is fine too.
3. Enter its address in Glassine, like `https://example.com/glassine-relay.php`, and choose **Connect**.
4. Open Glassine on your phone once while it's on the same Wi-Fi as the computer. It picks up the address by itself.

## One log on all your devices

The same file also serves **Sync**, where every device keeps the whole log and the computer doesn't have to be on. In Glassine on your computer, open **Settings → Sync**, choose **Turn on** beside **Your own website** and follow the steps there. Then choose **Add a device** and scan the code with each phone or tablet. Turning Sync off on a device leaves its last encrypted copy on the website, so the others keep everything. Only your devices can read it.

## Good to know

- The computer has to be on with Glassine open to file what the phone sent, but not at the same moment. The phone's changes wait on the website.
- To check the file is in the right place, open its address in a browser.
- There's nothing to back up. If the website's copy is lost, the phone and computer send it again.
- Turning cloud sync off, or removing a phone, takes the messages off the website. To remove it completely, delete `glassine-relay.php` and the hidden folder beside it that starts with `.glassine-`.
- Web hosts limit how often they can be asked, so Glassine asks sparingly: changes usually arrive within a few minutes (choose **Sync iPhone** in the sidebar to fetch them now), and a day with many photos can take half an hour. If your host still says it's busy, Glassine waits and tries again by itself.
- If photos don't arrive, raise `post_max_size` in your host's PHP settings to 16 MB.
