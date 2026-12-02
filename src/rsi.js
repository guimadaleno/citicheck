/**
 * Requests to robertsspaceindustries.com: always fresh, always under a name RSI can recognize
 */

export const RSI_ORIGIN = 'https://robertsspaceindustries.com';

export const USER_AGENT = 'Citicheck/1.0 (+https://github.com/guimadaleno/citicheck)';

const TIMEOUT_MS = 10_000;

export class RsiError extends Error
{
	constructor (code, status, rsiStatus = null)
	{
		super(code);
		this.code = code;
		this.status = status;
		this.rsiStatus = rsiStatus;
	}
}

export function isRsiUrl (url)
{
	try
	{
		const { protocol, hostname } = new URL(url);
		return protocol === 'https:' && (hostname === 'robertsspaceindustries.com' || hostname.endsWith('.robertsspaceindustries.com'));
	}
	catch
	{
		return false;
	}
}

/**
 * GET with no cache anywhere on the way; network failures and timeouts become rsi_unavailable
 */

export async function rsiFetch (url, init = {})
{
	try
	{
		return await fetch(url,
		{
			...init,
			cache: 'no-store',
			headers: { 'User-Agent': USER_AGENT },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	}
	catch
	{
		throw new RsiError('rsi_unavailable', 502);
	}
}

/**
 * A citizen's two public pages, the profile and its Organizations tab, as HTML
 */

export async function fetchCitizenPages (handle)
{
	const base = `${RSI_ORIGIN}/en/citizens/${encodeURIComponent(handle)}`;
	const responses = await Promise.all([rsiFetch(base), rsiFetch(`${base}/organizations`)]);
	const failed = responses.find((response) => response.status !== 200);

	if (failed)
	{
		await Promise.all(responses.map((response) => response.body?.cancel().catch(() => {})));

		if (responses[0].status === 404)
			throw new RsiError('not_found', 404, 404);

		if (failed.status === 429)
			throw new RsiError('rsi_rate_limited', 429, 429);

		throw new RsiError('rsi_unavailable', 502, failed.status);
	}

	try
	{
		const [profile, organizations] = await Promise.all(responses.map((response) => response.text()));
		return { profile, organizations };
	}
	catch
	{
		throw new RsiError('rsi_unavailable', 502, 200);
	}
}
