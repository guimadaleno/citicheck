/**
 * Citicheck: GET /citizens/{handle} answers with the citizen's public RSI profile as JSON
 *
 * Callers prove themselves with the API_KEY secret, so the Worker never becomes an open scraper under
 * the name RSI sees. Every call leaves one line in Workers Logs.
 */

import { fetchAvatar } from './avatar.js';
import { parseOrganizations, parseProfile } from './parse.js';
import { RSI_ORIGIN, RsiError, fetchCitizenPages } from './rsi.js';

const ROUTE = /^\/citizens\/(.*?)\/?$/;

const HANDLE = /^[A-Za-z0-9_-]{1,60}$/;

export default
{
	async fetch (request, env)
	{
		const started = Date.now();
		const log = { handle: null, status: null, outcome: null, rsi_status: null, ms: null };
		let response;

		try
		{
			response = await answer(request, env, log);
		}
		catch (error)
		{
			// Whatever went wrong still answers in JSON and leaves its log line; Workers Issues gets the error
			console.error(error);
			log.outcome = 'error';
			response = json(500, { error: 'internal' });
		}

		log.status = response.status;
		log.ms = Date.now() - started;
		console.log(log);

		return response;
	},
};

async function answer (request, env, log)
{
	if (!env.API_KEY)
	{
		log.outcome = 'error';
		return json(500, { error: 'not_configured' });
	}

	if (!await isAuthorized(request, env.API_KEY))
	{
		log.outcome = 'unauthorized';
		return json(401, { error: 'unauthorized' });
	}

	const url = new URL(request.url);
	const route = ROUTE.exec(url.pathname);

	if (!route)
	{
		log.outcome = 'invalid';
		return json(404, { error: 'unknown_route' });
	}

	if (request.method !== 'GET')
	{
		log.outcome = 'invalid';
		return json(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
	}

	const handle = decoded(route[1]);

	if (!HANDLE.test(handle))
	{
		log.outcome = 'invalid';
		return json(400, { error: 'invalid_handle' });
	}

	log.handle = handle;

	try
	{
		const citizen = await lookUp(handle);

		log.rsi_status = 200;
		log.outcome = citizen.probation.active ? 'probation' : 'found';

		return json(200, citizen);
	}
	catch (error)
	{
		if (!(error instanceof RsiError))
			throw error;

		log.rsi_status = error.rsiStatus;
		log.outcome = error.code === 'not_found' ? 'not_found' : 'error';

		return json(error.status, { error: error.code, handle });
	}
}

/**
 * The whole answer for one handle; RsiError when RSI can't give it
 */

async function lookUp (handle)
{
	const pages = await fetchCitizenPages(handle);
	const [profile, organizations] = await Promise.all([parseProfile(pages.profile), parseOrganizations(pages.organizations)]);

	if (!profile?.handle || !organizations)
		throw new RsiError('rsi_changed', 502, 200);

	// The Organizations tab leaves out a hidden main organization; the profile still says there is one

	return {
		handle: profile.handle,
		name: profile.name,
		citizen_record: profile.citizen_record,
		url: `${RSI_ORIGIN}/en/citizens/${encodeURIComponent(profile.handle)}`,
		badge: profile.badge,
		avatar: await fetchAvatar(profile.avatar),
		enlisted: profile.enlisted,
		location: profile.location,
		languages: profile.languages,
		website: profile.website,
		bio: profile.bio,
		probation: profile.probation,
		organizations: { ...organizations, main: organizations.main ?? profile.main_org },
		checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
	};
}

/**
 * Bearer token against API_KEY, compared as SHA-256 digests so the comparison takes the same time
 * whatever the token
 */

async function isAuthorized (request, key)
{
	const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1] ?? '';
	const [given, expected] = await Promise.all([digest(token), digest(key)]);

	return crypto.subtle.timingSafeEqual(given, expected);
}

function digest (value)
{
	return crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
}

function decoded (value)
{
	try
	{
		return decodeURIComponent(value);
	}
	catch
	{
		return '';
	}
}

function json (status, body, headers = {})
{
	return new Response(JSON.stringify(body),
	{
		status,
		headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
	});
}
