import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';

const checkId = /^check-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sourcePath = /^[\w.-]+(?:\/[\w.-]+)*$/;
const sha256 = /^[a-f0-9]{64}$/;
const receiptLimit = 8_192;

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function shortText(value, limit) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function facts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.length <= 8 &&
    entries.every(
      ([key, item]) =>
        /^[A-Za-z][\w-]{0,39}$/.test(key) &&
        (typeof item === 'boolean' ||
          Number.isFinite(item) ||
          shortText(item, 180)),
    )
  );
}

function validIntervention(edit, expected) {
  return (
    shortText(edit?.file, 240) &&
    Number.isSafeInteger(edit.line) &&
    edit.line > 0 &&
    shortText(edit.before, 240) &&
    shortText(edit.after, 240) &&
    edit.before !== edit.after &&
    facts(edit.actual) &&
    Object.entries(expected).every(
      ([key, value]) =>
        Object.hasOwn(edit.actual, key) && edit.actual[key] === value,
    )
  );
}

export async function readWorkflowReproduction(file, env, event, baseSha) {
  if (!file) return undefined;
  const root = env.RUNNER_TEMP && (await realpath(env.RUNNER_TEMP));
  const requested = path.resolve(file);
  if (!root || !path.isAbsolute(file) || path.dirname(requested) !== root)
    throw Error(
      'reproduction-receipt must be an absolute file directly in RUNNER_TEMP.',
    );
  if ((await realpath(requested)) !== requested)
    throw Error('reproduction-receipt must be a regular file in RUNNER_TEMP.');
  const descriptor = await open(
    requested,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  let receipt;
  try {
    const stat = await descriptor.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > receiptLimit)
      throw Error('reproduction-receipt is not a bounded regular file.');
    const bytes = Buffer.alloc(receiptLimit + 1);
    const { bytesRead } = await descriptor.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size)
      throw Error('reproduction-receipt changed during read.');
    receipt = parse(bytes.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await descriptor.close();
  }
  if (
    receipt?.version !== 1 ||
    receipt.repo !== event.repo ||
    receipt.issue !== event.issueNumber ||
    receipt.commit !== baseSha ||
    !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') ||
    receipt.runId !== env.GITHUB_RUN_ID ||
    !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT ?? '') ||
    receipt.attempt !== env.GITHUB_RUN_ATTEMPT ||
    !shortText(receipt.input, 240) ||
    !facts(receipt.expected) ||
    !facts(receipt.actual) ||
    (receipt.comparison !== undefined && !facts(receipt.comparison)) ||
    (receipt.intervention !== undefined &&
      !validIntervention(receipt.intervention, receipt.expected)) ||
    !Object.entries(receipt.expected).some(
      ([key, value]) =>
        Object.hasOwn(receipt.actual, key) && receipt.actual[key] !== value,
    )
  )
    throw Error(
      'reproduction-receipt must describe a mismatch bound to this Issue, commit and run attempt.',
    );
  const { input, expected, actual, comparison, intervention } = receipt;
  return {
    input,
    expected,
    actual,
    comparison,
    intervention,
    origin: 'workflow',
  };
}

function nativeReproduction(report, ref, repository) {
  if (typeof ref !== 'string' || !checkId.test(ref)) return undefined;
  const section =
    report.split('\n## 本轮执行观测\n')[1]?.split('\n## ')[0] ?? '';
  for (const match of section.matchAll(
    /^ {4}(\{[^\n]+\})\n((?: {4}[^\n]*(?:\n|$))+)/gm,
  )) {
    const binding = parse(match[1]);
    if (
      binding?.receipt !== ref ||
      typeof binding.receiptSha256 !== 'string' ||
      !sha256.test(binding.receiptSha256) ||
      !Number.isInteger(binding.exitCode) ||
      !Array.isArray(binding.sourceVersions) ||
      !binding.sourceVersions.some(
        (source) =>
          source?.repoKey === repository.repoKey &&
          source.baseSha === repository.baseSha,
      )
    )
      continue;
    const output = parse(match[2]);
    if (!shortText(output?.input, 240) || !facts(output.actual))
      return undefined;
    return {
      origin: 'analysis',
      input: output.input,
      actual: output.actual,
      exitCode: binding.exitCode,
    };
  }
}

function verifySource(source, repository, workspace, expectedLine) {
  const { file, startLine, endLine } = source ?? {};
  if (
    !shortText(file, 240) ||
    !sourcePath.test(file) ||
    file.split('/').some((part) => ['.', '..'].includes(part)) ||
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine ||
    endLine - startLine > 30
  )
    return undefined;
  try {
    const contents = execFileSync(
      'git',
      ['show', `${repository.baseSha}:${file}`],
      {
        cwd: workspace,
        timeout: 5_000,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).split(/\r?\n/);
    if (
      endLine > contents.length ||
      (expectedLine !== undefined &&
        contents[startLine - 1] !== expectedLine) ||
      !contents
        .slice(startLine - 1, endLine)
        .join('')
        .trim()
    )
      return undefined;
  } catch {
    return undefined;
  }
  return { file, startLine, endLine };
}

function interventionCause(reproduction, repository, workspace) {
  const edit = reproduction?.intervention;
  if (!edit) return undefined;
  const source = verifySource(
    { file: edit.file, startLine: edit.line, endLine: edit.line },
    repository,
    workspace,
    edit.before,
  );
  if (!source) return undefined;
  let prefix = 0;
  const addedLength = edit.after.length - edit.before.length;
  if (addedLength > 0) {
    while (
      prefix < edit.before.length &&
      edit.before[prefix] === edit.after[prefix]
    )
      prefix++;
    if (edit.before.slice(prefix) === edit.after.slice(prefix + addedLength)) {
      const addition = edit.after.slice(prefix, prefix + addedLength).trim();
      return {
        text: `The original line omits ${addition}. Adding it made the same reproduction match the expected outcome.`,
        sources: [source],
        baseSha: repository.baseSha,
      };
    }
  }
  return {
    text: 'The behavior originates in the cited source line. Changing that line alone made the same reproduction match the expected outcome.',
    sources: [source],
    baseSha: repository.baseSha,
  };
}

export function issueFinding(
  report,
  repository,
  workspace,
  workflowReproduction,
) {
  const text = String(report ?? '').replace(/\r\n/g, '\n');
  // The host indents all ACP output. Only read the entry handoff section.
  const entry = text.split('\n### 主会话复核\n')[1]?.split(/\n### /)[0] ?? '';
  const blocks = [
    ...entry.matchAll(
      /^ {4}```bug-rca-finding[ \t]*\n((?: {4}[^\n]*\n){1,48}) {4}```[ \t]*$/gm,
    ),
  ];
  const candidate = parse(blocks.at(-1)?.[1]);
  const reproduction =
    workflowReproduction ??
    nativeReproduction(text, candidate?.receipt, repository);
  const sources =
    Array.isArray(candidate?.sources) && candidate.sources.length <= 3
      ? candidate.sources.map((source) =>
          verifySource(source, repository, workspace),
        )
      : [];
  const selectedReceipt =
    reproduction?.origin === 'workflow'
      ? candidate?.receipt === 'workflow'
      : typeof candidate?.receipt === 'string' &&
        checkId.test(candidate.receipt);
  const candidateCause =
    reproduction &&
    selectedReceipt &&
    shortText(candidate?.cause, 480) &&
    sources.length > 0 &&
    sources.every(Boolean)
      ? { text: candidate.cause, sources, baseSha: repository.baseSha }
      : undefined;
  const cause =
    interventionCause(workflowReproduction, repository, workspace) ??
    candidateCause;
  return { reproduction, cause };
}
