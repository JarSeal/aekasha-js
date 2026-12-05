import fs from 'fs/promises';
import path from 'path';
import { randomBytes } from 'crypto';
import { validateGatheredJson } from '../gather/gatheredJson';
import { formatDevFileJson, formatDevFileText } from './format';
import { DevFilesError } from './http';
import { checkImageBytes } from './imageCheck';
import { getCreatedFileLayoutError } from '../layout/layoutRules';
import { checkTemplateWrite, renderTemplate, type DevFilesTemplate } from './templates';
import { resolveDevFilePath, type DevFilePath } from './paths';
import {
  applySaveDataToJson,
  applySaveDataWrite,
  checkSaveDataRequest,
  readSaveDataStamp,
  type SaveDataStamp,
} from './saveData';
import type {
  DevFilesCommitBody,
  DevFilesConflicts,
  DevFilesLayoutIssues,
  DevFilesSaveDataWrite,
  DevFilesSchemaIssues,
  DevFilesWriteStatus,
} from '../../src/_engine/debug/DevFilesProtocol';
import { sha256 } from '../files';
import { ROOT } from '../paths';
import { DEV_FILES_CACHE_DIR, type DevFilesStage } from './stage';

/**
 * `POST commit` (p342 §2.3): a batch of writes that all land or none does.
 * 1. Every write is checked before anything is written: its path, its content (a JSON value is
 *    validated against its gathered schema, a font JSON's font file checked as `yarn importFont`
 *    checks it (`devTools/fonts/fontChecks.ts`), and formatted with Prettier and the repo root's
 *    config, `devFiles/format.ts`; a staged file must not have expired and must start like its
 *    image format, `devFiles/imageCheck.ts`; a save entry is put into the file's JSON,
 *    `devFiles/saveData.ts`, which is then a JSON value; with `json` too, into that value; a
 *    template write's file is rendered from its template, `devFiles/templates.ts`, and formatted
 *    too), the sizes, the `expectedHash`es, and a created file's place in the repo's layout
 *    (`LAYOUT`, `devTools/layout/layoutRules.ts`: only a created one, so an existing file is
 *    never refused). A write whose bytes equal the file's is `unchanged` and
 *    isn't written (no file event, no gather).
 * 2. Each write goes to a temporary file next to its target, then each existing target is copied
 *    to `.cache/dev-files/backup/<commit>/`, then the temporaries are renamed into place. A
 *    failure before the renames removes the temporaries and the folders the batch created; one
 *    during them also restores the renamed targets from the backups (or removes the new ones).
 * The backups of the last `backupsKept` commits are kept (`AEK_DEV_FILES_BACKUPS`), for undoing a
 * write by hand. A dry run (`dryRun: true`, p355 §2.4) does step 1 only: the results tell what the
 * commit would do, and each file's hash before it, which the commit it confirms sends as its
 * `expectedHash`es.
 */

export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_BATCH_BYTES = 128 * 1024 * 1024;
const BACKUP_DIR = path.join(DEV_FILES_CACHE_DIR, 'backup');
/** The backup folder, repo-relative (`GET status`) */
export const DEV_FILES_BACKUP_DIR = `${path.relative(ROOT, BACKUP_DIR).split(path.sep).join('/')}/`;
export const DEFAULT_BACKUPS_KEPT = 20;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * `AEK_DEV_FILES_BACKUPS`: how many commits' backups are kept, -1 all, 0 none (a commit's backups
 * are removed once it landed; a failed one still restores from them). Unset or empty: 20.
 * @returns null when the value isn't an integer from -1 up
 */
export const parseBackupsKept = (value: string | undefined) => {
  if (value === undefined || value.trim() === '') return DEFAULT_BACKUPS_KEPT;
  const count = Number(value);
  return Number.isInteger(count) && count >= -1 ? count : null;
};

/** Test faults (`AEK_DEV_FILES_FAULTS=true`, the self-check): the rename at this index throws */
export type CommitFaults = { failRenameAt?: number };

type PlannedWrite = {
  target: DevFilePath;
  data: Buffer;
  sha256: string;
  /** The file on disk now, null when there is none */
  currentHash: string | null;
  status: DevFilesWriteStatus;
  stageId?: string;
};

type RequestedWrite = {
  path: string;
  expectedHash?: string | null;
  json?: unknown;
  hasJson: boolean;
  stageId?: string;
  /** Its save entries, one per scene (`checkSaveDataRequest`'s list) */
  saveData?: DevFilesSaveDataWrite[];
  /** A template write's template and vars (`checkTemplateWrite`'s) */
  template?: { template: DevFilesTemplate; vars: Record<string, string> };
};

// A declaration, not an arrow: a call of a `never` function narrows only then (p619 K2)
function badRequest(message: string): never {
  throw new DevFilesError('BAD_REQUEST', message);
}

const parseRequest = (body: unknown) => {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { writes?: unknown }).writes)) {
    badRequest('The body must be { writes: [...], dryRun? }');
  }
  const { writes, dryRun } = body as { writes: unknown[]; dryRun?: unknown };
  if (dryRun !== undefined && typeof dryRun !== 'boolean') badRequest('dryRun must be a boolean');
  if (!writes.length) badRequest('The batch has no writes');
  const paths = new Set<string>();
  const requested = writes.map((write, index): RequestedWrite => {
    if (!write || typeof write !== 'object') badRequest(`Write ${index} isn't an object`);
    const w = write as Record<string, unknown>;
    if (typeof w.path !== 'string') badRequest(`Write ${index} has no path`);
    const writePath = w.path;
    if (paths.has(writePath)) badRequest(`${writePath} is in the batch twice`);
    paths.add(writePath);
    const hasJson = 'json' in w;
    const hasStage = 'stageId' in w;
    const hasSaveData = 'saveData' in w;
    const hasTemplate = 'template' in w || 'vars' in w;
    // `json` and `saveData` together: the entries go into that value (p355 §2.6)
    if (Number(hasJson || hasSaveData) + Number(hasStage) + Number(hasTemplate) !== 1) {
      badRequest(`${writePath}: give json, saveData (or both), stageId, or template and vars`);
    }
    if (hasStage && typeof w.stageId !== 'string') badRequest(`${writePath}: bad stageId`);
    const expectedHash = w.expectedHash;
    if (
      expectedHash !== undefined &&
      expectedHash !== null &&
      !(typeof expectedHash === 'string' && HASH_PATTERN.test(expectedHash))
    ) {
      badRequest(`${writePath}: expectedHash must be a sha256 hex string or null`);
    }
    return {
      path: writePath,
      expectedHash: expectedHash as string | null | undefined,
      json: w.json,
      hasJson,
      stageId: w.stageId as string | undefined,
      saveData: hasSaveData ? checkSaveDataRequest(writePath, w.saveData) : undefined,
      template: hasTemplate ? checkTemplateWrite(writePath, w.template, w.vars) : undefined,
    };
  });
  return { requested, isDryRun: dryRun === true };
};

const readHash = async (file: string) => {
  try {
    return sha256(await fs.readFile(file));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
};

/**
 * A font JSON's font file checked as `yarn importFont` checks it (p843 D4: the encoder can read
 * it, it has the fallback glyph), after its schema took it; null for any other file. The checks
 * (and fontkit) load with the first font JSON.
 */
const checkFontJsonFileAsync = async (target: DevFilePath, json: unknown) => {
  if (!target.repoPath.endsWith('.font.json')) return null;
  const { checkFontJsonAsync } = await import('../fonts/fontChecks');
  const issues = await checkFontJsonAsync(target.absPath, json as { fileName: string });
  return issues.length ? issues : null;
};

const planWrites = async (requested: RequestedWrite[], stage: DevFilesStage) => {
  const targets = await Promise.all(
    requested.map((write) => resolveDevFilePath(write.path, { isTemplate: !!write.template }))
  );

  let stamp: Promise<SaveDataStamp> | null = null;
  const getStamp = () => (stamp ??= readSaveDataStamp());
  const schemaIssues: DevFilesSchemaIssues = [];
  /** `currentHash`: a save entry's file as it was read (else it's read for the conflict check) */
  const contents: { data: Buffer; stageId?: string; currentHash?: string }[] = [];
  for (let i = 0; i < requested.length; i++) {
    const write = requested[i];
    const target = targets[i];
    let json = write.json;
    let currentHash: string | undefined;
    if (write.template) {
      const text = await renderTemplate(write.template.template, write.template.vars);
      contents.push({ data: Buffer.from(await formatDevFileText(text, target.absPath)) });
      continue;
    }
    if (write.saveData && write.hasJson) {
      json = await applySaveDataToJson(target, json, write.saveData, getStamp);
    } else if (write.saveData) {
      const result = await applySaveDataWrite(target, write.saveData, getStamp);
      currentHash = result.currentHash;
      if ('unchanged' in result) {
        contents.push({ data: result.unchanged, currentHash });
        continue;
      }
      json = result.json;
    } else if (write.hasJson !== target.isJson) {
      badRequest(`${target.repoPath}: a .json file takes json or saveData, any other a stageId`);
    }
    if (write.hasJson || write.saveData) {
      // Formatting only adds whitespace: a value over the limit before it is over after it, and
      // isn't formatted at all (p619 §1.4 F5)
      if (Buffer.byteLength(JSON.stringify(json) ?? '') > MAX_FILE_BYTES) {
        throw new DevFilesError('TOO_LARGE', `${target.repoPath} is over ${MAX_FILE_BYTES} bytes`);
      }
      const issues =
        validateGatheredJson(target.repoPath, json) ?? (await checkFontJsonFileAsync(target, json));
      if (issues) schemaIssues.push({ path: target.repoPath, issues });
      contents.push({
        data: Buffer.from(await formatDevFileJson(json, target.absPath)),
        currentHash,
      });
    } else {
      const entry = stage.get(write.stageId as string);
      const data = await fs.readFile(entry.file);
      checkImageBytes(target.repoPath, data);
      contents.push({ data, stageId: write.stageId });
    }
  }

  let batchBytes = 0;
  for (let i = 0; i < contents.length; i++) {
    const bytes = contents[i].data.length;
    if (bytes > MAX_FILE_BYTES) {
      throw new DevFilesError(
        'TOO_LARGE',
        `${targets[i].repoPath} is over ${MAX_FILE_BYTES} bytes`
      );
    }
    batchBytes += bytes;
  }
  if (batchBytes > MAX_BATCH_BYTES) {
    throw new DevFilesError('TOO_LARGE', `The batch is over ${MAX_BATCH_BYTES} bytes`);
  }

  if (schemaIssues.length) {
    throw new DevFilesError(
      'INVALID_SCHEMA',
      `Invalid ${schemaIssues.map((file) => file.path).join(', ')}`,
      schemaIssues
    );
  }

  const conflicts: DevFilesConflicts = [];
  const layoutIssues: DevFilesLayoutIssues = [];
  const planned: PlannedWrite[] = [];
  for (let i = 0; i < requested.length; i++) {
    const target = targets[i];
    const { data, stageId } = contents[i];
    const currentHash = contents[i].currentHash ?? (await readHash(target.absPath));
    const expected = requested[i].expectedHash;
    if (expected !== undefined && expected !== currentHash) {
      conflicts.push({ path: target.repoPath, currentHash });
    }
    // A file the batch creates must have its place in the layout (p842 D7): `layout.test.ts`
    // would fail on it
    const layoutError = currentHash === null ? getCreatedFileLayoutError(target.repoPath) : null;
    if (layoutError) layoutIssues.push({ path: target.repoPath, message: layoutError });
    const hash = sha256(data);
    const status: DevFilesWriteStatus =
      currentHash === null ? 'created' : currentHash === hash ? 'unchanged' : 'updated';
    planned.push({ target, data, sha256: hash, currentHash, status, stageId });
  }
  if (layoutIssues.length) {
    throw new DevFilesError(
      'LAYOUT',
      layoutIssues.map((issue) => `${issue.path}: ${issue.message}`).join('; '),
      layoutIssues
    );
  }
  if (conflicts.length) {
    throw new DevFilesError(
      'CONFLICT',
      `Changed on disk: ${conflicts.map((conflict) => conflict.path).join(', ')}`,
      conflicts
    );
  }
  return planned;
};

/** A commit's temporary files end with this (the scene gatherer ignores them) */
export const DEV_FILES_TEMP_SUFFIX = '.aek-tmp';

const tempFileFor = (absPath: string) =>
  path.join(
    path.dirname(absPath),
    `${path.basename(absPath)}.${randomBytes(6).toString('hex')}${DEV_FILES_TEMP_SUFFIX}`
  );

const removeQuietly = async (file: string) => {
  await fs.rm(file, { recursive: true, force: true }).catch(() => undefined);
};

const pruneBackups = async (backupsKept: number) => {
  if (backupsKept === -1) return;
  const dirs = (await fs.readdir(BACKUP_DIR).catch(() => [] as string[])).sort();
  for (const dir of dirs.slice(0, Math.max(0, dirs.length - backupsKept))) {
    await removeQuietly(path.join(BACKUP_DIR, dir));
  }
};

function writeFailed(message: string, err: unknown, details?: unknown): never {
  throw new DevFilesError('WRITE_FAILED', `${message}: ${(err as Error).message}`, details);
}

/**
 * Writes the batch's changed files, all or none.
 * @returns the files written into a folder the batch created
 */
const applyWrites = async (writes: PlannedWrite[], faults: CommitFaults, backupsKept: number) => {
  const commitId = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  const backupDir = path.join(BACKUP_DIR, commitId);
  /** The top folder each mkdir created, removed on a failure */
  const createdDirs: string[] = [];
  const temps: string[] = [];

  const cleanUp = async () => {
    for (const temp of temps) await removeQuietly(temp);
    for (const dir of createdDirs.reverse()) await removeQuietly(dir);
  };

  try {
    for (const write of writes) {
      const created = await fs.mkdir(path.dirname(write.target.absPath), { recursive: true });
      if (created) createdDirs.push(created);
      const temp = tempFileFor(write.target.absPath);
      temps.push(temp);
      await fs.writeFile(temp, write.data, { flag: 'wx' });
    }
    for (const write of writes) {
      if (write.currentHash === null) continue;
      const backup = path.join(backupDir, ...write.target.repoPath.split('/'));
      await fs.mkdir(path.dirname(backup), { recursive: true });
      await fs.copyFile(write.target.absPath, backup);
    }
  } catch (err) {
    await cleanUp();
    await removeQuietly(backupDir);
    writeFailed('The batch could not be prepared, nothing was written', err);
  }

  // The plan read each file before Prettier and the temporaries: a save in between (an editor's)
  // would be overwritten, so each target is checked again, as its backup holds it (F5)
  const conflicts: DevFilesConflicts = [];
  for (const write of writes) {
    const backup = path.join(backupDir, ...write.target.repoPath.split('/'));
    const hashNow = await readHash(write.currentHash === null ? write.target.absPath : backup);
    if (hashNow !== write.currentHash) {
      const currentHash = await readHash(write.target.absPath);
      conflicts.push({ path: write.target.repoPath, currentHash });
    }
  }
  if (conflicts.length) {
    await cleanUp();
    await removeQuietly(backupDir);
    throw new DevFilesError(
      'CONFLICT',
      `Changed on disk while the batch was prepared: ${conflicts.map((c) => c.path).join(', ')}`,
      conflicts
    );
  }

  let renamed = 0;
  try {
    for (; renamed < writes.length; renamed++) {
      if (faults.failRenameAt === renamed) throw new Error('Test fault (AEK_DEV_FILES_FAULTS)');
      await fs.rename(temps[renamed], writes[renamed].target.absPath);
    }
  } catch (err) {
    // Restore the renamed targets: the backups of the files there were, nothing for new ones
    const unrestored: string[] = [];
    for (const write of writes.slice(0, renamed).reverse()) {
      try {
        if (write.currentHash === null) {
          await fs.rm(write.target.absPath, { force: true });
        } else {
          const backup = path.join(backupDir, ...write.target.repoPath.split('/'));
          await fs.copyFile(backup, write.target.absPath);
        }
      } catch {
        unrestored.push(write.target.repoPath);
      }
    }
    temps.splice(0, renamed);
    await cleanUp();
    if (unrestored.length) {
      writeFailed(
        `The batch failed and ${unrestored.join(', ')} could not be restored (backups in ${backupDir})`,
        err,
        { unrestored, backupDir }
      );
    }
    await removeQuietly(backupDir);
    writeFailed('The batch failed, every file was restored', err);
  }
  // 0 kept: this commit's own backups go too, now that it landed
  await pruneBackups(backupsKept);
  return writes
    .map((write) => write.target.absPath)
    .filter((file) => createdDirs.some((dir) => file.startsWith(dir + path.sep)));
};

/** One commit at a time: two batches never interleave their checks and renames */
let queue: Promise<unknown> = Promise.resolve();

export type DevFilesCommitOutcome = {
  body: DevFilesCommitBody;
  /**
   * The files written into a folder the batch created (absolute). The file watcher may never
   * report them: chokidar reads a new folder before it watches it, and a rename in between is
   * missed (it saw the temporary file). The plugin reports them itself.
   */
  filesInNewFolders: string[];
  /** The batch was a dry run: nothing was written */
  isDryRun: boolean;
};

/**
 * Commits a batch (the module's header), one at a time.
 * @param opts.backupsKept the commits whose backups are kept (`parseBackupsKept`), default 20
 */
export const commitDevFiles = (
  body: unknown,
  opts: { stage: DevFilesStage; faults?: CommitFaults; backupsKept?: number }
): Promise<DevFilesCommitOutcome> => {
  const run = async () => {
    const { requested, isDryRun } = parseRequest(body);
    const planned = await planWrites(requested, opts.stage);
    const changed = planned.filter((write) => write.status !== 'unchanged');
    let filesInNewFolders: string[] = [];
    // A dry run keeps its staged files: the commit it confirms names them again
    if (!isDryRun) {
      if (changed.length) {
        const backupsKept = opts.backupsKept ?? DEFAULT_BACKUPS_KEPT;
        filesInNewFolders = await applyWrites(changed, opts.faults ?? {}, backupsKept);
      }
      for (const write of planned) {
        if (write.stageId) opts.stage.remove(write.stageId);
      }
    }
    return {
      body: {
        results: planned.map((write) => ({
          path: write.target.repoPath,
          sha256: write.sha256,
          status: write.status,
          previousHash: write.currentHash,
        })),
      },
      filesInNewFolders,
      isDryRun,
    };
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

/** `GET read`: the file's bytes and hash */
export const readDevFile = async (input: unknown) => {
  const target = await resolveDevFilePath(input);
  let data: Buffer;
  try {
    data = await fs.readFile(target.absPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new DevFilesError('NOT_FOUND', `${target.repoPath} doesn't exist`, {
        path: target.repoPath,
      });
    }
    throw err;
  }
  return { target, data, sha256: sha256(data) };
};
