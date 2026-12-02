/**
 * The avatar as the image itself, in base64
 *
 * Fetched only from RSI's own hosts, where the page points, never following a redirect (a 3xx is not
 * ok, so it fails), and only up to MAX_BYTES. Any failure leaves base64 null: the rest of the profile
 * still answers.
 */

import { isRsiUrl, rsiFetch } from './rsi.js';

// RSI's avatars weigh tens of KB; the cap also bounds the CPU time base64 takes

const MAX_BYTES = 200_000;

export async function fetchAvatar (url)
{
	const avatar = { url, mime: null, base64: null };

	if (!url || !isRsiUrl(url))
		return avatar;

	try
	{
		const response = await rsiFetch(url, { redirect: 'manual' });
		const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() ?? '';
		const length = Number(response.headers.get('Content-Length') ?? 0);

		if (!response.ok || !mime.startsWith('image/') || length > MAX_BYTES)
		{
			await response.body?.cancel();
			return avatar;
		}

		const bytes = await readUpTo(response.body, MAX_BYTES);

		return bytes ? { url, mime, base64: toBase64(bytes) } : avatar;
	}
	catch
	{
		return avatar;
	}
}

/**
 * The whole body, or null as soon as it passes the limit, without reading the rest
 */

async function readUpTo (body, limit)
{
	const reader = body.getReader();
	const chunks = [];
	let size = 0;

	for (let read = await reader.read(); !read.done; read = await reader.read())
	{
		size += read.value.byteLength;

		if (size > limit)
		{
			await reader.cancel();
			return null;
		}

		chunks.push(read.value);
	}

	const bytes = new Uint8Array(size);
	let offset = 0;

	for (const chunk of chunks)
	{
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return bytes;
}

function toBase64 (bytes)
{
	let binary = '';

	for (let i = 0; i < bytes.length; i += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));

	return btoa(binary);
}
