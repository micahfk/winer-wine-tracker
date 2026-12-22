# Setting up Winer

This guide works two ways. You can follow it yourself, or you can open this folder in an AI coding assistant (Claude Code, Cursor, Copilot and similar) and say **"set this app up for me"**. The assistant reads this file and walks you through it, running the commands for you.

Plan on about 20 minutes. You need a computer with [Node.js](https://nodejs.org) 18 or newer, and a phone to use the app on.

At any point, `node setup.mjs status` shows what's done and what's left.

## What you'll need

| Account | Needed? | Cost |
|---|---|---|
| Cloudflare | Yes. It runs the app and stores your data | Free plan is enough. Cloudflare may ask for a card when you first turn on storage or the login lock |
| Anthropic (Claude) | Optional. Turns on "Go deeper" research | Pay as you go, charged per lookup |
| Apify | Optional. Turns on critic scores | Free plan works, about half a cent per bottle |

## Steps

0. **Get the code.** On this repo's GitHub page click **Code → Download ZIP** and unzip it, or run `git clone https://github.com/micahfk/winer-wine-tracker`. Then open that folder in a terminal (or in your AI assistant).
1. **Sign in to Cloudflare.** Run `npx wrangler login`. A browser opens; sign in, or create a free account, and click Allow.
2. **Create the database and photo bucket.** Run `node setup.mjs create`. If it says R2 needs turning on, open **R2 Object Storage** in the Cloudflare dashboard, enable it, and run the step again.
3. **Say who's allowed in.** Run `node setup.mjs config --email you@example.com` with your own email. Use commas for more than one person.
4. **Describe your taste.** Copy `profile.example.json` to `profile.json` and change it to fit you (the fields are explained in the README), then run `node setup.mjs config --profile profile.json`. You can skip this and come back later.
5. **Deploy.** Run `node setup.mjs deploy`. It prints your app's address, ending in `workers.dev`. If Cloudflare asks you to choose a workers.dev name first, open **Workers & Pages** in the dashboard, pick one, and run the step again.
6. **Turn on the login lock** so only you can open the app. In the Cloudflare dashboard:
   - Open **Workers & Pages**, then **winer**, then **Settings**, then **Domains & Routes**.
   - On the `workers.dev` row, turn on **Cloudflare Access**. If this is your first time, Cloudflare asks you to pick a team name and the Free plan.
   - Go to **Zero Trust**, then **Access**, then **Applications**, and open the app it just made. Make sure its policy allows only your email address.

   Then run `node setup.mjs access`. It finds the lock's two settings and fills them in. Run `node setup.mjs deploy` once more.

   *Cloudflare's dashboard changes from time to time. If a label doesn't match, the goal is to add a "self-hosted" Access application for your workers.dev address that allows only your email.*
7. **Optional keys.** Each command asks for the key, checks that it works, and saves it to Cloudflare. Keys never go in a file.
   - Anthropic: get a key at [console.anthropic.com](https://console.anthropic.com) under API keys, then run `node setup.mjs secret ANTHROPIC_API_KEY`.
   - Apify: sign up at [apify.com](https://apify.com), copy your token from **Settings → API & Integrations**, then run `node setup.mjs secret APIFY_TOKEN`.
8. **Check and install.** Run `node setup.mjs status`; everything should show ✓. Open the address on your phone, sign in with your email (Cloudflare usually emails you a one-time code), and use **Add to Home Screen**.

If you see a "Locked" page after signing in, the email you used isn't the one from step 3, or the lock settings didn't save. Run `node setup.mjs access` and `node setup.mjs deploy` again. If that doesn't fix it, copy the **Application Audience (AUD) Tag** from the Access app's overview page and run `node setup.mjs config --aud <tag>`, then deploy.

---

## For AI assistants

When someone asks you to set up, install or deploy this app, walk them through the steps above. How to do it well:

- **Run the commands yourself** and read their output. `setup.mjs` explains each failure in plain words; tell the person what it means and what to do. Run `node setup.mjs status` at the start, to pick up where things stand, and again at the end.
- **Go one step at a time** and keep messages short. Most people doing this are not developers. Say what a step is for in one sentence before asking them to do anything in a browser.
- **Never ask for a key, token or password in the chat.** For step 7, have the person run the `secret` command in their own terminal. In Claude Code they can type `! node setup.mjs secret ANTHROPIC_API_KEY` in the prompt; it asks for the key with the typing hidden. Don't pipe a key into the command yourself.
- **Steps 1, 6 and the key sign-ups happen in a browser** and you can't do them. Tell the person exactly where to click, wait for them to say they're done, then run the next command to check.
- **Build the taste profile by asking**, not by handing them JSON. Ask a few questions: what they usually enjoy, what they avoid, their typical rating out of 5 and what rating means "loved it", and any regions they rate higher or lower than usual. Write `profile.json` from their answers in the shape of `profile.example.json`, show it back in plain words, then run `node setup.mjs config --profile profile.json`.
- **Don't edit `worker.js`** or change other Cloudflare settings during setup. Don't commit `wrangler.toml`, `profile.json` or `.setup.json`; `.gitignore` already skips them.
- If they skip the optional keys, tell them the app works without them and which features stay off.
