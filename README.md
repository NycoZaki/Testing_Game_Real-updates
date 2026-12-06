# Discord status and update bot

Two automatic posts in your Discord, run for free by GitHub (GitHub Actions) in the **updates repository**
(NycoZaki/Testing_Game_Real-updates). Nothing to host, nothing to keep running.

- **Server status** (every 5 minutes): one message that stays up to date: 🟢 SERVERS ONLINE (players online,
  searching, open rooms, game version, up since) or 🔴 SERVERS DOWN (down since). When the servers go down or come
  back, a short message is posted too.
- **Game updates**: when you publish a release (v41...), it posts "GAME UPDATED: V41" with that version's patch
  notes, taken from the server's patch notes (the `V41` part of patchnotes.txt). If the server doesn't have them yet,
  it waits up to 10 minutes for the deploy, then uses the release's text.
  **Only character nerfs and buffs are explained** (plus changes you mark important). Fix-only updates post nothing.
  See "Writing the patch notes" below.
- **Events**: the status message shows an event going on (its name, players and prize). The instant posts when an
  event starts, gets a winner and ends come from the lobby server itself (see Events below).
- **The voice**: everything is said by a cold, ancient being who looks down on "mortals" (voice.js). It never says
  who it is. With a free Gemini key (`GEMINI_API_KEY`), each patch note is explained in that voice in its own words;
  without one, the bot's own lines are used around the notes.

## Setup (once)

1. **Make the webhooks in Discord** (Server Settings > Integrations > Webhooks > New Webhook, pick the channel,
   Copy Webhook URL). One for a `#server-status` channel, one for `#updates` (or the same one for both).
2. **Copy the files into the updates repository** (keep the folders):
   - `.github/workflows/discord-status.yml`
   - `.github/workflows/discord-update.yml`
   - `.github/discord/status.js`
   - `.github/discord/update.js`
   - `.github/discord/voice.js`

   On github.com: open the repository > Add file > Upload files, and drag the `.github` folder in. Commit.
3. **Add the secrets**: repository > Settings > Secrets and variables > Actions > New repository secret:
   - `DISCORD_STATUS_WEBHOOK` = the status webhook URL
   - `DISCORD_UPDATES_WEBHOOK` = the updates webhook URL
4. **Optional variables** (same page, Variables tab):
   - `DISCORD_UPDATES_ROLE` = the ID of a role to ping with each update (right-click the role > Copy Role ID, with
     Developer Mode on in Discord)
   - `DISCORD_UPDATES_ALL` = `1` to post every patch note again (fixes too), not only nerfs and buffs
   - `LOBBY_URL` = only if the server moves (default https://testing-game-real-lobby.onrender.com)
   - Secret `GEMINI_API_KEY` (free at https://aistudio.google.com/apikey): the patch notes explained by the AI in the
     bot's voice
5. **Start it**: repository > Actions > "Discord status" > Run workflow. The status message appears in a minute.
   After that it runs by itself every 5 minutes.

To announce an update again (or an old one): Actions > "Discord update" > Run workflow, type the tag (like v40).

## Writing the patch notes

The bot keeps only these lines from a version's notes:

- Everything under a heading with **NERF**, **BUFF**, **BALANCE** or **CHARACTER** in it (like `BALANCE`, `NERFS`,
  `CHARACTER CHANGES`).
- Any `- ` line elsewhere that says nerf / nerfed / buff / buffed (like `- Mr X got a small buff: more life.`).
- Lines starting with `- !` : an important change (the `!` is not shown). Example:
  `- ! Online play needs this update: the old version can't connect anymore.`

Everything else (fixes, menus, small stuff) is skipped. If nothing is left, nothing is posted. The in-game PATCH
NOTES tab still shows everything.

## Good to know

- Write the patch notes (patchnotes.txt, a `V41` line then the notes) and push the server **before or right after**
  publishing the release: the bot waits up to 10 minutes for them.
- GitHub can run the 5-minute check a few minutes late when it is busy. So "down" can show up to ~10 minutes late.
- Checking every 5 minutes also keeps the free Render server awake (no slow first connection for players). That
  uses about 744 of Render's 750 free hours a month: fine for one server.
- The bot saves which message it edits in `.github/discord/state.json` (it commits that file when the status
  changes). If you delete the status message in Discord, it posts a new one.
- GitHub turns off scheduled workflows in a repository with no activity for 60 days; publishing releases counts as
  activity. If it ever stops, Actions > Discord status > Enable workflow.

## Events (on the lobby server, Render)

When you make a King of the Hill with the gold EVENT look or a PRIZE (HILL OPTIONS in the game), the server posts it
right away: when it starts (with the prize), when you name the winner (TAB > MAKE WINNER), and when it ends. Set on
Render > Environment:

- `DISCORD_EVENT_WEBHOOK` = the webhook URL of the channel for events (it can be the status or updates one)
- `DISCORD_EVENT_ROLE` (optional) = the ID of a role to ping when an event starts
