import { httpUrl } from './github-event.mjs';

export function createGitHubApi({
  baseUrl = 'https://api.github.com',
  token,
  repo,
  fetchImpl = fetch,
  timeoutMs = 15_000,
}) {
  const base = httpUrl(baseUrl, 'GITHUB_API_URL');
  if (base.protocol !== 'https:' && base.hostname !== '127.0.0.1')
    throw new Error(
      'GITHUB_API_URL requires HTTPS or a 127.0.0.1 test endpoint.',
    );
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repo) ||
    /\/\.{1,2}$/.test(repo)
  )
    throw new Error('Invalid GitHub API repository.');
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2_147_483_647
  )
    throw new Error('Invalid GitHub API timeout.');
  if (token && /[\r\n\0]/.test(token)) throw new Error('Invalid github-token.');

  async function request(method, issue, comment) {
    if (!Number.isSafeInteger(issue) || issue < 1)
      throw new Error('Invalid GitHub issue number.');
    const url = new URL(base);
    url.pathname = `${base.pathname.replace(/\/$/, '')}/repos/${repo}/issues/${issue}${method === 'POST' ? '/comments' : ''}`;
    const headers = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    if (method === 'POST') {
      if (!token)
        throw new Error(
          'Set github-token with issues: write to post a comment.',
        );
      headers['content-type'] = 'application/json';
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        ...(method === 'POST'
          ? { body: JSON.stringify({ body: comment }) }
          : {}),
      });
    } catch (error) {
      const reason =
        error?.name === 'TimeoutError'
          ? 'timed out'
          : 'could not connect or received a redirect';
      throw new Error(`GitHub API ${method} ${reason}.`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `GitHub API ${method} returned HTTP ${response.status}. Check the issue number and token permissions.`,
      );
    }
    if (method === 'GET') {
      try {
        return await response.json();
      } catch {
        throw new Error('GitHub API returned an invalid issue response.');
      }
    }
    await response.body?.cancel().catch(() => {});
  }

  return {
    getIssue: (issue) => request('GET', issue),
    postComment: (issue, body) => request('POST', issue, body),
  };
}
