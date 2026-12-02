/**
 * RSI's citizen pages, HTML to plain data
 *
 * Read with HTMLRewriter, the runtime's own streaming parser: a DOM library in JavaScript took 10 to
 * 20 ms of CPU on a cold start, the whole of the Free plan's 10 ms. Every field is null when the page
 * doesn't show it. Each parser returns null when the page has no #public-profile at all, which means
 * RSI changed its markup.
 */

import { RSI_ORIGIN } from './rsi.js';

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

const VISIBILITY = { V: 'visible', H: 'hidden', R: 'redacted' };

const ORG_FIELDS = ['sid', 'name', 'rank', 'stars', 'members', 'logo', 'url'];

// HTMLRewriter hands over text and attributes as written, entities included
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

// Stands for a <br> inside a value until the text is cleaned
const BREAK = ' ';

export async function parseProfile (html)
{
	const page = { found: false, record: '', avatar: null, banner: null, info: [], details: [], mainOrg: [] };

	const rewriter = new HTMLRewriter()
		.on('#public-profile', { element: () => { page.found = true; } })
		.on('.limited-account-view', { element: () => { page.banner = { text: '', until: '' }; }, text: (chunk) => { page.banner.text += chunk.text; } })
		.on('.limited-account-view span', { text: (chunk) => { page.banner.until += chunk.text; } })
		.on('.citizen-record .value', { text: (chunk) => { page.record += chunk.text; } })
		.on('.profile .thumb img', { element: (img) => { page.avatar = img.getAttribute('src'); } });

	entries(rewriter, '.profile .info', () => page.info);
	entries(rewriter, '.profile-content > .left-col', () => page.details);
	entries(rewriter, '.profile-content > .right-col', () => page.details);
	boxes(rewriter, '.main-org', page.mainOrg);

	await read(rewriter, html);

	if (!page.found)
		return null;

	const badge = page.info.find((entry) => entry.icon);

	return {
		handle: clean(valueOf(page.info, 'Handle name')?.value),
		name: clean(page.info.find((entry) => !clean(entry.label))?.value),
		citizen_record: citizenRecord(clean(page.record)),
		badge: badge ? { name: clean(badge.value), icon: absolute(badge.icon) } : null,
		avatar: absolute(page.avatar),
		enlisted: isoDate(clean(valueOf(page.details, 'Enlisted')?.value)),
		location: location(clean(valueOf(page.details, 'Location')?.value)),
		languages: list(clean(valueOf(page.details, 'Fluency')?.value)),
		website: clean(valueOf(page.details, 'Website')?.href),
		bio: multiline(valueOf(page.details, 'Bio')?.value),
		probation: probation(page.banner),
		main_org: page.mainOrg.length ? organization(page.mainOrg[0]) : null,
	};
}

export async function parseOrganizations (html)
{
	const page = { found: false, boxes: [] };
	const rewriter = new HTMLRewriter().on('#public-profile', { element: () => { page.found = true; } });

	boxes(rewriter, '.org', page.boxes);

	await read(rewriter, html);

	if (!page.found)
		return null;

	const main = page.boxes.find((box) => /\bmain\b/.test(box.classes));

	return {
		main: main ? organization(main) : null,
		affiliations: page.boxes.filter((box) => /\baffiliation\b/.test(box.classes)).map(organization),
	};
}

async function read (rewriter, html)
{
	await rewriter.transform(new Response(html)).arrayBuffer();
}

/**
 * RSI lays each field out as .entry > .label + .value; a link or an icon may sit beside them
 */

function entries (rewriter, scope, list)
{
	let entry = null;

	rewriter
		.on(`${scope} .entry`, { element: () => { entry = { label: '', value: '', href: null, icon: null }; list().push(entry); } })
		.on(`${scope} .entry .label`, { text: (chunk) => { entry.label += chunk.text; } })
		.on(`${scope} .entry .value`, { text: (chunk) => { entry.value += chunk.text; } })
		.on(`${scope} .entry .value br`, { element: () => { entry.value += BREAK; } })
		.on(`${scope} .entry a`, { element: (a) => { entry.href ??= a.getAttribute('href'); } })
		.on(`${scope} .entry .icon img`, { element: (img) => { entry.icon = img.getAttribute('src'); } });
}

/**
 * Organization boxes: the Organizations tab's, or the profile's main one
 */

function boxes (rewriter, scope, list)
{
	let box = null;

	rewriter
		.on(scope, { element: (element) => { box = { classes: element.getAttribute('class') ?? '', empty: false, members: '', logo: null, stars: 0, entries: [] }; list.push(box); } })
		.on(`${scope} .empty`, { element: () => { box.empty = true; } })
		.on(`${scope} .members`, { text: (chunk) => { box.members += chunk.text; } })
		.on(`${scope} .thumb img`, { element: (img) => { box.logo = img.getAttribute('src'); } })
		.on(`${scope} .ranking .active`, { element: () => { box.stars++; } });

	entries(rewriter, scope, () => box.entries);
}

/**
 * One organization; null when the box says there is none. A hidden or redacted one shows only that,
 * so its fields stay null.
 */

function organization (box)
{
	if (box.empty)
		return null;

	const visibility = VISIBILITY[/\bvisibility-(\w)\b/.exec(box.classes)?.[1]] ?? 'unknown';
	const org = { visibility, ...Object.fromEntries(ORG_FIELDS.map((field) => [field, null])) };

	if (visibility !== 'visible')
		return org;

	const title = box.entries.find((entry) => !clean(entry.label));

	return {
		...org,
		sid: clean(valueOf(box.entries, 'Spectrum Identification (SID)')?.value),
		name: clean(title?.value),
		rank: clean(valueOf(box.entries, 'Organization rank')?.value),
		stars: box.stars,
		members: Number((clean(box.members) ?? '').replace(/\D/g, '')) || null,
		logo: absolute(box.logo),
		url: absolute(title?.href),
	};
}

function valueOf (entries, label)
{
	return entries.find((entry) => clean(entry.label) === label) ?? null;
}

/**
 * Text on one line; hidden fields are filled with &nbsp;, which this turns into null
 */

function clean (raw)
{
	return raw == null ? null : decode(raw).replace(/\s+/g, ' ').trim() || null;
}

/**
 * The bio keeps its line breaks, taken from its <br>s alone, as a browser shows it
 */

function multiline (raw)
{
	if (raw == null)
		return null;

	return decode(raw).split(BREAK).map((line) => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() || null;
}

function decode (value)
{
	return value.replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (entity, name) =>
	{
		if (name[0] !== '#')
			return ENTITIES[name.toLowerCase()] ?? entity;

		const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));

		return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : entity;
	});
}

function absolute (src)
{
	const value = clean(src);

	if (!value)
		return null;

	try
	{
		return new URL(value, RSI_ORIGIN).href;
	}
	catch
	{
		return null;
	}
}

function list (value)
{
	return value ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];
}

function citizenRecord (value)
{
	const match = /^#?(\d+)$/.exec(value ?? '');
	return match ? Number(match[1]) : null;
}

/**
 * "Oct 18, 2012" to "2012-10-18"
 */

function isoDate (value)
{
	const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(value ?? '');

	if (!match || !MONTHS[match[1]])
		return null;

	return `${match[3]}-${String(MONTHS[match[1]]).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

/**
 * "United States , California": the country, then the region when there is one
 */

function location (value)
{
	if (!value)
		return null;

	const [country, region] = list(value);

	return { country: country ?? null, region: region ?? null };
}

/**
 * The banner over a restricted account. Probation says until when; another kind keeps its text, so a
 * restriction RSI adds later still shows.
 */

function probation (banner)
{
	if (!banner)
		return { active: false, until: null, text: null };

	const until = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(clean(banner.until) ?? '');

	return {
		active: true,
		until: until ? `${until[1]}T${until[2]}:00Z` : null,
		text: clean(banner.text),
	};
}
