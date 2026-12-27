# xgrab

Share or paste an X link and get the highest-quality MP4.

## Put it online (once, on your Mac)

Run these inside this folder. They need a Vercel account.

    openssl rand -hex 16                      # this is your key: copy it
    npx vercel link                           # accept the defaults
    npx vercel env add XGRAB_KEY production   # paste the key
    npx vercel --prod                         # prints your address

Set up each browser by opening `https://YOUR-ADDRESS/#key=YOUR-KEY` once.

### Keys for other devices or people

On a device unlocked with your main key, tap **Create a key**, then share the link or save the key.
These keys can download but can't create more keys. Changing `XGRAB_KEY` cancels all of them.

## Android

1. In Chrome, open the address with your key, then tap **Install** on the page (or menu > Add to Home screen > Install).
2. In X: Share > Share via… > xgrab. The video goes to Downloads.

## iPhone

In the Shortcuts app, make a new shortcut named xgrab:

1. Open its details (i) and turn on **Show in Share Sheet**. Set it to receive **URLs**.
2. Add **URL**: `https://YOUR-ADDRESS/api/best?url=` and insert the **Shortcut Input** variable right after `=`.
3. Add **Get Contents of URL**. Under Show More, add a header: `x-key` with your key as the value.
4. Add **Save to Photo Album**.

In X: Share > Share via… > xgrab. The video goes to Photos. If a post has several videos, this saves the
first; open the address in Safari for the rest.

## Mac

Open the address with your key, then drag "Grab video" to the bookmarks bar and click it while viewing a post.

Without going online (Node 18+, no key needed):

    node xgrab.mjs                                # web app at http://localhost:4321
    node xgrab.mjs https://x.com/name/status/123  # save to ~/Downloads

## Notes

- Lookups go to X's embed service first, then the post ID goes to FxTwitter's public API. Private posts won't work.
- Videos pass through your server, so they count towards your Vercel usage.
- To lock out every device, change XGRAB_KEY and deploy again.

## Tests

    npm test

They use simulated X responses. The app hasn't yet been checked against the live X service or a Vercel deployment.
