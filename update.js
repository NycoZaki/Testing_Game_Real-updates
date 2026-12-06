// Discord update bot: a new version of the game is out (GitHub Actions, when a release is published:
// .github/workflows/discord-update.yml)
//
// Posts the version and explains its patch notes in the bot's voice (voice.js): the part of the server's patch notes
// (patchnotes.txt, the PATCH NOTES tab of the game) that starts with the version's line, like "V40". The server may
// still be deploying the new patchnotes.txt when the release goes out, so it waits for that part up to 10 minutes;
// without it, the text of the release is used.
//
// Only what matters to the players is told: the nerfs and buffs of the characters, and the changes marked important.
// Other fixes and changes are left out, and an update with none of those isn't posted at all. In patchnotes.txt:
//   - a heading with NERF, BUFF, BALANCE or CHARACTER in it (like BALANCE, NERFS, RYU BUFFS): all its lines are told
//   - a line with nerf or buff in it is told, whatever its heading
//   - a line starting with "- !" (like "- ! Fixed a crash in King of the Hill") is important: it is told too
//   DISCORD_UPDATES_ALL=1 (variable) tells everything again, like before.
//
// With a Gemini API key (free at https://aistudio.google.com/apikey), each change is explained in the voice by the AI,
// in its own words; without one (or if the AI fails), the bot's own lines are used around the notes.
//
// Settings (GitHub: Settings > Secrets and variables > Actions):
//   DISCORD_UPDATES_WEBHOOK  secret: the webhook URL of the updates channel (it can be the status one)
//   GEMINI_API_KEY           secret (optional): to explain the notes with the AI
//   LOBBY_URL                variable (optional): the server, https://testing-game-real-lobby.onrender.com by default
//   DISCORD_UPDATES_ROLE     variable (optional): the ID of a role to ping with each update
//   GEMINI_MODEL             variable (optional): gemini-2.5-flash by default

const voice = require('./voice');

const HOOK = String(process.env.DISCORD_UPDATES_WEBHOOK || '').trim();
const LOBBY = String(process.env.LOBBY_URL || 'https://testing-game-real-lobby.onrender.com').trim().replace(/\/+$/, '');
const TAG = String(process.env.RELEASE_TAG || '').trim();
const BODY = String(process.env.RELEASE_BODY || '');
const RELEASE_URL = String(process.env.RELEASE_URL || '');
const ROLE = String(process.env.DISCORD_UPDATES_ROLE || '').replace(/\D/g, '');
const AI_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const AI_MODEL = String(process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim().replace(/[^\w.-]/g, '');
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
function balanceOnly(notes) {
	const isHeading = (t) => /[A-Z]/.test(t) && t === t.toUpperCase() && !/^-/.test(t);
	const balanceHeading = (t) => /NERF|BUFF|BALANCE|CHARACTER/.test(t);
	const balanceLine = (t) => /\b(nerf|nerfs|nerfed|buff|buffs|buffed)\b/i.test(t);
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

// The notes explained by the AI, in the voice. '' when there is no key, or the answer can't be used
async function aiExplain(notes) {
	if (!AI_KEY || !notes) return '';
	const prompt = [
		'Write a Discord announcement for a new update of an online fighting game.',
		'Speak as a cold, ancient, godlike being who looks down on humans: calm, arrogant, theatrical, short sentences.',
		'Call the players "mortals" or "humans". Never say any name: not yours, not a character, a game or a company.',
		'Never say that you are a character or that you are playing a role.',
		'The changes are mostly nerfs and buffs of characters: say clearly which character got stronger or weaker and how.',
		'Explain EVERY change below so players understand it. Do not invent anything, do not leave anything out, and',
		'keep the facts exact (numbers, names of modes, characters and items).',
		'Format with Discord markdown: each section heading in bold, then one line starting with "• " per change.',
		'Start with one short in-character opening line, end with one short in-character closing line in italics.',
		'No @ mentions, no links. Under 1700 characters.',
		'',
		'Version: ' + TAG.toUpperCase(),
		'Patch notes (a line in capital letters is a section heading, a line starting with - is a change):',
		notes,
	].join('\n');
	try {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), 60000);
		const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}:generateContent`, {
			method: 'POST', signal: ctl.signal,
			headers: { 'Content-Type': 'application/json', 'x-goog-api-key': AI_KEY },
			body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.8 } }),
		});
		clearTimeout(timer);
		if (!r.ok) {
			console.log('the AI answered ' + r.status + ': using the bot\'s own lines');
			return '';
		}
		const j = await r.json();
		const parts = ((((j.candidates || [])[0] || {}).content || {}).parts) || [];
		const text = parts.map((p) => p.text || '').join('').trim();
		if (!text || voice.FORBIDDEN.test(text) || /@everyone|@here|<@/.test(text) || text.length > 3800) {
			console.log('the AI\'s answer was not usable: using the bot\'s own lines');
			return '';
		}
		return text;
	} catch (e) {
		console.log('the AI failed (' + e.message + '): using the bot\'s own lines');
		return '';
	}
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
	let text = (await aiExplain(notes)) || voice.tellNotes(notes, TAG);
	if (text.length > 3800) text = text.slice(0, 3790) + '\n…';
	const embed = {
		title: '🆕  ' + TAG.toUpperCase() + ' HAS DESCENDED',
		color: 0x7c3aed,
		description: text,
		fields: [{ name: 'How to update', value: voice.updateHow }],
		...(RELEASE_URL ? { url: RELEASE_URL } : {}),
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
