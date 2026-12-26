export async function providerJson(fetchImpl, url, headers, provider) {
  let response;
  try {
    response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch {
    // Transport errors can include credential headers. Never copy them into batch logs.
    throw new Error(`${provider} network error`);
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`${provider} answered ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${provider} returned unreadable JSON`);
  }
}
