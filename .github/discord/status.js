// Discord status bot: is the lobby server up? (GitHub Actions: .github/workflows/discord-status.yml)
//
// GitHub runs scheduled workflows late, or skips them, when it is busy: a 5 minute schedule can stay still for an hour.
// So one run checks every minute for almost 6 hours (LOOP_MINUTES; public repositories don't pay for it), and the
// schedule only starts a new run when one isn't going on.
//
// Keeps ONE message in a Discord channel up to date (a webhook can edit its own messages): online or down, how many
// players are online and searching, the version of the game, and when it was checked. When the server goes down, or
// comes back, it also posts a short message.
//
// Settings (GitHub: Settings > Secrets and variables > Actions):
//   DISCORD_STATUS_WEBHOOK  secret: the webhook URL of the status channel
//   LOBBY_URL               variable (optional): the server, https://testing-game-real-lobby.onrender.com by default
// What it remembers (the message to edit, up or down since when) is in state.json next to this file: it is committed
// to the repository when it changes, so the next run edits the same message.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
// What the messages say
const V = {
	upTitle: '🟢  Servers are UP',
	upText: 'Online play is working.',
	downTitle: '🔴  Servers are DOWN',
	downText: 'Online play is not working right now (matches, King of the Hill, friends). Offline modes still work.',
	fields: { online: 'Players online', searching: 'Searching for a match', rooms: 'Open rooms', version: 'Version',
		upSince: 'Up since', downSince: 'Down since' },
	footer: 'Checked every minute',
	eventTitle: '🏆 Event going on',
	eventPrizeTitle: '🏆 Prize event going on',
	prize: '🎁 Prize',
	eventJoin: 'Join it: ONLINE > KING OF THE HILL',
	wentDown: '🔴 **The servers are down.** Online play is not working right now.',
	cameBack: '🟢 **The servers are back up.** Online play is working again.',
};

const HOOK = String(process.env.DISCORD_STATUS_WEBHOOK || '').trim();
const LOBBY = String(process.env.LOBBY_URL || 'https://testing-game-real-lobby.onrender.com').trim().replace(/\/+$/, '');
const REPO = process.env.GITHUB_REPOSITORY || '';
const STATE = path.join(__dirname, 'state.json');
// (Tests: DISCORD_ALLOW_LOCAL=1 accepts a webhook on this computer)
const validHook = (u) => /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u) ||
	(process.env.DISCORD_ALLOW_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+\/api\/webhooks\/\d+\/[\w-]+$/.test(u));

// A name or a prize, without Discord formatting
const clean = (s) => String(s || '').replace(/[*_`~|>]/g, '').slice(0, 80);

const readState = () => {
	try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return {}; }
};

async function getJson(url, ms) {
	const ctl = new AbortController();
	const t = setTimeout(() => ctl.abort(), ms);
	try {
		const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'discord-status-bot' } });
		if (!r.ok) throw new Error('HTTP ' + r.status);
		return await r.json();
	} finally {
		clearTimeout(t);
	}
}

// The events going on (King of the Hill events of the owner), or [] when the server can't tell
async function events() {
	try {
		return (await getJson(LOBBY + '/events/live', 20000)).events || [];
	} catch (e) {
		return [];
	}
}

// The server, asked twice. A free Render server that was asleep can take up to a minute to wake up: that is not down
async function check() {
	for (let i = 0; i < 2; i++) {
		try {
			return { up: true, live: await getJson(LOBBY + '/stats/live', 75000) };
		} catch (e) {
			if (i === 1) return { up: false, error: e.name === 'AbortError' ? 'no answer' : e.message };
			await new Promise((r) => setTimeout(r, 15000));
		}
	}
}

// The newest version of the game: the newest release of this repository
async function gameVersion() {
	if (!REPO) return '';
	try {
		const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: {
			'User-Agent': 'discord-status-bot', Accept: 'application/vnd.github+json',
			...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) } });
		if (!r.ok) return '';
		return String((await r.json()).tag_name || '');
	} catch (e) {
		return '';
	}
}

async function send(method, url, body) {
	const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }) });
	if (!r.ok) {
		const err = new Error('Discord answered ' + r.status + ' ' + (await r.text()).slice(0, 200));
		err.status = r.status;
		throw err;
	}
	return r.status === 204 ? {} : r.json();
}

// The state goes in the repository (only when it changed), so the next run edits the same message
function commitState() {
	if (!process.env.GITHUB_ACTIONS) return;
	try {
		execSync('git add .github/discord/state.json', { stdio: 'ignore' });
		try {
			execSync('git diff --cached --quiet', { stdio: 'ignore' });
			return;
		} catch (e) {
			// (Something to commit)
		}
		execSync('git commit -m "Discord status"', { stdio: 'ignore' });
		execSync('git pull --rebase --quiet', { stdio: 'ignore' });
		execSync('git push --quiet', { stdio: 'ignore' });
		console.log('state saved');
	} catch (e) {
		console.log('could not save the state: ' + e.message);
	}
}

// One check: the status message edited (or posted), and the short message when it changed
async function once() {
	const st = readState();
	const before = JSON.stringify(st);
	const now = Math.floor(Date.now() / 1000);
	const res = await check();
	const version = await gameVersion();
	const evs = res.up ? await events() : [];
	const was = st.up;
	if (st.up !== res.up) {
		st.up = res.up;
		st.since = now;
	}
	const since = st.since || now;
	const embed = res.up ? {
		title: V.upTitle,
		color: 0x22c55e,
		// (The same line all day: the message doesn't change its words every 5 minutes)
		description: V.upText,
		fields: [
			{ name: V.fields.online, value: String(res.live.online ?? 0), inline: true },
			{ name: V.fields.searching, value: String(res.live.searching ?? 0), inline: true },
			{ name: V.fields.rooms, value: String(res.live.rooms ?? 0), inline: true },
			...(version ? [{ name: V.fields.version, value: version, inline: true }] : []),
			{ name: V.fields.upSince, value: `<t:${since}:R>`, inline: true },
			// An event going on: its name, mode, players and prize
			...(evs.length ? [{ name: evs.some((e) => e.prize) ? V.eventPrizeTitle : V.eventTitle,
				value: evs.slice(0, 3).map((e) => `**${clean(e.name)}**: ${e.mode}, ${e.players}/${e.max}` +
					(e.prize ? `\n${V.prize}: ${clean(e.prize)}` : '')).join('\n') + '\n' + V.eventJoin }] : []),
		],
		footer: { text: V.footer },
		timestamp: new Date().toISOString(),
	} : {
		title: V.downTitle,
		color: 0xef4444,
		description: V.downText,
		fields: [
			{ name: V.fields.downSince, value: `<t:${since}:R>`, inline: true },
			...(version ? [{ name: V.fields.version, value: version, inline: true }] : []),
		],
		footer: { text: V.footer },
		timestamp: new Date().toISOString(),
	};
	console.log(res.up ? `up: ${JSON.stringify(res.live)}, events: ${JSON.stringify(evs)}` : `down: ${res.error}`);

	// The status message: edited, or posted again when it was deleted
	const post = async () => {
		const m = await send('POST', HOOK + '?wait=true', { embeds: [embed] });
		st.message = m.id || '';
	};
	if (st.message) {
		try {
			await send('PATCH', `${HOOK}/messages/${st.message}`, { embeds: [embed] });
		} catch (e) {
			if (e.status !== 404) throw e;
			await post();
		}
	} else {
		await post();
	}
	// It changed: a short message too (not the first time the bot runs)
	if (was !== undefined && was !== res.up) {
		await send('POST', HOOK, { content: res.up ? V.cameBack : V.wentDown });
	}
	if (JSON.stringify(st) !== before) {
		fs.writeFileSync(STATE, JSON.stringify(st, null, '\t') + '\n');
		console.log('state changed');
		commitState();
	}
}

(async () => {
	if (!validHook(HOOK)) {
		console.log('DISCORD_STATUS_WEBHOOK is not set (or is not a Discord webhook URL): nothing to do');
		return;
	}
	// Every minute until LOOP_MINUTES are over (once without it). A failed check doesn't stop the others
	const until = Date.now() + (Number(process.env.LOOP_MINUTES) || 0) * 60 * 1000;
	let fails = 0;
	do {
		const started = Date.now();
		try {
			await once();
			fails = 0;
		} catch (e) {
			console.log('error: ' + e.message);
			if (++fails >= 10 || !process.env.LOOP_MINUTES) process.exit(1);
		}
		const wait = 60 * 1000 - (Date.now() - started);
		if (Date.now() + wait >= until) break;
		if (wait > 0) await new Promise((r) => setTimeout(r, wait));
	} while (Date.now() < until);
})();
