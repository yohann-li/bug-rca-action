import { appendFile, mkdtemp, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGitHubApi } from './github-api.mjs';
import { buildAnalysis, input, parseGitHubEvent } from './github-event.mjs';
import { formatComment, redact } from './comment-formatter.mjs';

async function loadCore(env) {
  const workspace = path.resolve(env.GITHUB_WORKSPACE || '.');
  const configured = input(env, 'core-package-path');
  const require = createRequire(path.join(workspace, 'package.json'));
  if (configured) {
    const entry = require.resolve(path.resolve(workspace, configured));
    return import(pathToFileURL(entry).href);
  }
  const bundled = new URL(
    '../vendor/node_modules/@bug-rca/core/dist/index.js',
    import.meta.url,
  );
  if (await exists(bundled)) return import(bundled.href);

  let entry;
  try {
    entry = createRequire(import.meta.url).resolve('@bug-rca/core');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  if (!entry) {
    try {
      entry = require.resolve('@bug-rca/core');
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
  if (entry) return import(pathToFileURL(entry).href);
  const local = new URL('../../packages/core/dist/index.js', import.meta.url);
  if (await exists(local)) return import(local.href);
  throw new Error(
    'Bug RCA core is unavailable. Install @bug-rca/core or set core-package-path to a built package or entry file.',
  );
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function writeOutputs(env, values) {
  if (!env.GITHUB_OUTPUT) return;
  const lines = Object.entries(values).map(([name, value]) => {
    if (/[\r\n]/.test(String(value)))
      throw new Error(`Invalid multiline output: ${name}.`);
    return `${name}=${value}\n`;
  });
  await appendFile(env.GITHUB_OUTPUT, lines.join(''));
}

export async function main(env = process.env, dependencies = {}) {
  const secrets = [
    input(env, 'api-key'),
    input(env, 'github-token'),
    env.GITHUB_TOKEN,
  ];
  const event = await parseGitHubEvent(env);
  if (event.skipped) {
    await writeOutputs(env, {
      skipped: true,
      status: 'skipped',
      'should-upload-artifacts': false,
    });
    console.log('Bug RCA skipped. ' + event.reason);
    return event;
  }

  const api = createGitHubApi({
    baseUrl: env.GITHUB_API_URL || undefined,
    token: secrets[1] || secrets[2],
    repo: event.repo,
    fetchImpl: dependencies.fetchImpl,
  });
  const issue = event.issue?.title
    ? event.issue
    : await api.getIssue(event.issueNumber);
  if (issue.number !== event.issueNumber || issue.pull_request)
    throw new Error('The requested number must identify a repository issue.');
  const { config, analysisInput } = buildAnalysis(event, issue, env);
  const { createAnalyzer } = dependencies.core ?? (await loadCore(env));
  if (typeof createAnalyzer !== 'function')
    throw new Error('The core package must export createAnalyzer.');

  const archiveRoot = await mkdtemp(
    path.join(env.RUNNER_TEMP || tmpdir(), 'bug-rca-'),
  );
  const run = await createAnalyzer({ archiveRoot, config }).analyze(
    analysisInput,
  );
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(run.id))
    throw new Error('The analyzer returned an invalid run ID.');
  const archive = path.join(archiveRoot, run.id);
  const replay = path.join(archiveRoot, 'replay');
  const reportFile = path.join(archive, 'evidence', 'report.md');
  const [archiveReady, replayReady, reportReady] = await Promise.all(
    [archive, replay, reportFile].map(exists),
  );
  const report = reportReady
    ? await readFile(reportFile, 'utf8')
    : run.result?.reportText;
  const shouldUploadArtifacts =
    event.shouldUploadArtifacts && (archiveReady || replayReady);
  const outputs = {
    'run-id': run.id,
    status: run.status,
    'stop-reason': run.stopReason ?? '',
    'report-path': reportReady ? reportFile : '',
    'archive-dir': archiveReady ? archive : '',
    'replay-dir': replayReady ? replay : '',
    'should-upload-artifacts': shouldUploadArtifacts,
    skipped: false,
  };
  const comment = formatComment({
    run,
    report,
    ...event,
    shouldUploadArtifacts,
    secrets,
  });
  await writeOutputs(env, outputs);
  if (env.GITHUB_STEP_SUMMARY)
    await appendFile(env.GITHUB_STEP_SUMMARY, comment + '\n');
  if (event.postComment) await api.postComment(event.issueNumber, comment);
  return outputs;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    const secrets = [
      input(process.env, 'api-key'),
      input(process.env, 'github-token'),
      process.env.GITHUB_TOKEN,
    ];
    console.error('Bug RCA failed. ' + redact(error.message, secrets));
    process.exitCode = 1;
  });
}
