// Discord update bot: a new version of the game is out (GitHub Actions, when a release is published:
// .github/workflows/discord-update.yml)
//
// Posts the version and its patch notes, as they are written: the part of the server's patch notes
// (patchnotes.txt, the PATCH NOTES tab of the game) that starts with the version's line, like "V40". The server may
// still be deploying the new patchnotes.txt when the release goes out, so it waits for that part up to 10 minutes;
// without it, the text of the release is used.
//
// Only what matters to the players is told: the nerfs and buffs of the characters, and the changes marked important.
// Other fixes and changes are left out, and an update with none of those isn't posted at all. In patchnotes.txt:
//   - a heading with NERF, BUFF, BALANCE or CHARACTER in it (like BALANCE, NERFS, RYU BUFFS): all its lines are told
//   - a line with nerf or buff in it is told, whatever its heading
//   - a line starting with "- !" (like "- ! Fixed a crash in King of the Hill") is important: it is told too
//   - a line with a mark (⬆️ a buff, ⬇️ a nerf, 💀 something removed, like "- ⬇️ Goku: ...") is told, with its mark in
//     front instead of a dot
//   DISCORD_UPDATES_ALL=1 (variable) tells everything again, like before.
//
// Settings (GitHub: Settings > Secrets and variables > Actions):
//   DISCORD_UPDATES_WEBHOOK  secret: the webhook URL of the updates channel (it can be the status one)
//   LOBBY_URL                variable (optional): the server, https://testing-game-real-lobby.onrender.com by default
//   DISCORD_UPDATES_ROLE     variable (optional): the ID of a role to ping with each update


const HOOK = String(process.env.DISCORD_UPDATES_WEBHOOK || '').trim();
const LOBBY = String(process.env.LOBBY_URL || 'https://testing-game-real-lobby.onrender.com').trim().replace(/\/+$/, '');
const TAG = String(process.env.RELEASE_TAG || '').trim();
const BODY = String(process.env.RELEASE_BODY || '');
const ROLE = String(process.env.DISCORD_UPDATES_ROLE || '').replace(/\D/g, '');
const WAIT_MS = Number(process.env.NOTES_WAIT_MS) || 10 * 60 * 1000;
const TELL_ALL = String(process.env.DISCORD_UPDATES_ALL || '') === '1';
const validHook = (u) => /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u) ||
	(process.env.DISCORD_ALLOW_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+\/api\/webhooks\/\d+\/[\w-]+$/.test(u));

// The part of the patch notes for this version: from its line ("V40", "v40" or "V40 - something") to the next
// version's line
function section(text, tag) {
	const num = tag.replace(/^v/i, '');
	const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
	const isVersion = (l) => /^\s*v\d+(\.\d+)*\b/i.test(l);
	const start = lines.findIndex((l) => new RegExp('^\\s*v' + num.replace(/\./g, '\\.') + '\\b', 'i').test(l));
	if (start < 0) return '';
	const out = [];
	for (let i = start + 1; i < lines.length && !isVersion(lines[i]); i++) out.push(lines[i]);
	return out.join('\n').trim();
}

// Only the nerfs and buffs of the characters, and the changes marked important ("- !"). A heading is kept when one of
// its lines is. '' when there is nothing of the kind
// The marks of a change: ⬆️ buff, ⬇️ nerf, 💀 removed
const MARK = /^(\u2B06|\u2B07|\u{1F480})/u;

function balanceOnly(notes) {
	const isHeading = (t) => /[A-Z]/.test(t) && t === t.toUpperCase() && !/^-/.test(t);
	const balanceHeading = (t) => /NERF|BUFF|BALANCE|CHARACTER/.test(t);
	const balanceLine = (t) => /\b(nerf|nerfs|nerfed|buff|buffs|buffed)\b/i.test(t) || MARK.test(t.replace(/^-\s*/, ''));
	const out = [];
	let heading = '', headingAll = false, headingDone = false, keepItem = false;
	for (const raw of String(notes || '').split('\n')) {
		const t = raw.trim();
		if (!t) continue;
		if (isHeading(t)) {
			keepItem = false;
			heading = t;
			headingAll = balanceHeading(t);
			headingDone = false;
			continue;
		}
		if (/^-/.test(t)) {
			const important = /^-\s*!/.test(t);
			keepItem = headingAll || important || balanceLine(t);
			if (!keepItem) continue;
			if (heading && !headingDone) {
				out.push(heading);
				headingDone = true;
			}
			out.push(important ? '- ' + t.replace(/^-\s*!\s*/, '') : t);
			continue;
		}
		// A line that goes on from the change before it
		if (keepItem) out.push(t);
	}
	return out.join('\n').trim();
}

async function notesFromServer() {
	try {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), 75000);
		const r = await fetch(LOBBY + '/patchnotes', { signal: ctl.signal, headers: { 'User-Agent': 'discord-update-bot' } });
		clearTimeout(timer);
		if (!r.ok) return '';
		return section((await r.json()).text, TAG);
	} catch (e) {
		return '';
	}
}

// The notes for Discord: each heading in bold, each change on its own line
function tellNotes(notes) {
	return String(notes || '').split('\n').map((l) => {
		const t = l.trim();
		if (!t) return '';
		if (/^-\s*/.test(t)) {
			const b = t.replace(/^-\s*/, '');
			// (A change with its mark: the mark instead of the dot)
			return MARK.test(b) ? b : '• ' + b;
		}
		if (/[A-Z]/.test(t) && t === t.toUpperCase()) return '\n**' + t + '**';
		return t;
	}).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

(async () => {
	if (!validHook(HOOK)) {
		console.log('DISCORD_UPDATES_WEBHOOK is not set (or is not a Discord webhook URL): nothing to do');
		return;
	}
	if (!/^v?\d/i.test(TAG)) {
		console.log('not a version tag: ' + TAG);
		return;
	}
	let notes = '';
	const until = Date.now() + WAIT_MS;
	while (!(notes = await notesFromServer()) && Date.now() < until) {
		console.log('no notes for ' + TAG + ' on the server yet, waiting...');
		await new Promise((r) => setTimeout(r, 60000));
	}
	if (!notes) notes = section(BODY, TAG) || BODY.trim();
	if (!TELL_ALL) {
		notes = balanceOnly(notes);
		if (!notes) {
			console.log(TAG + ': no nerfs, buffs or important changes in the notes: nothing posted');
			return;
		}
	}
	let text = tellNotes(notes);
	if (text.length > 3800) text = text.slice(0, 3790) + '\n…';
	const embed = {
		title: '🆕  Game updated: ' + TAG.toUpperCase(),
		color: 0x7c3aed,
		description: text,
		fields: [{ name: 'How to update', value: 'Open the game: it updates by itself. You need the update to play online.' }],
		timestamp: new Date().toISOString(),
	};
	const r = await fetch(HOOK + '?wait=true', { method: 'POST', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ content: ROLE ? `<@&${ROLE}>` : undefined, embeds: [embed],
			allowed_mentions: ROLE ? { roles: [ROLE] } : { parse: [] } }) });
	if (!r.ok) throw new Error('Discord answered ' + r.status + ' ' + (await r.text()).slice(0, 200));
	console.log('posted ' + TAG + ':\n' + text);
})().catch((e) => {
	console.log('error: ' + e.message);
	process.exit(1);
});
