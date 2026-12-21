# Notes for AI assistants

If the person wants to set up, install or deploy this app, follow **SETUP.md**. The "For AI assistants" section at the end of it covers how to guide them. In short: run `node setup.mjs status` first, go one step at a time, and never ask for keys in the chat.

The whole app is `worker.js`, a single Cloudflare Worker. `schema.sql` creates the database. `setup.mjs` is the setup helper.
