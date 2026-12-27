import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fixtures } from './examples/windows.ts';
import { simulateWindow } from './src/simulation.ts';

import {
  assertEvaluationPackIsSafe,
  buildTrajectoryEvaluationPack,
} from './src/trajectory-evaluation-pack.ts';

function readOptions(name: string) {
  const prefix = `--${name}=`;
  return process.argv
    .filter((argument) => argument.startsWith(prefix))
    .map((argument) => argument.slice(prefix.length).trim())
    .filter(Boolean);
}

function readOption(name: string) {
  return readOptions(name)[0] ?? null;
}

async function readRecords(path: string) {
  const contents = await readFile(path, 'utf8');
  return contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      let parsed: unknown;
      try { parsed = JSON.parse(line); }
      catch { throw new Error('Invalid JSON on line ' + (index + 1)); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${path}:${index + 1} must contain a JSON object`);
      }
      return parsed as Record<string, unknown>;
    });
}

function safeSegment(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`Unsafe sample id: ${value}`);
  return value;
}

async function assertOutputDoesNotExist(path: string) {
  try {
    await stat(path);
    throw new Error(`Output already exists: ${path}. Choose a new --out directory.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function json(value: unknown) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function buildReadme(sampleCount: number) {
  return `# AgentTrader Evaluation Pack V0

This offline pack contains ${sampleCount} normalized AgentTrader trajectories for offline review.

## Structure

- \`dataset-manifest.json\`: pack identity, contents, and safety boundary
- \`quality-summary.json\`: coverage, missing classes, and release blockers
- \`langfuse-crosswalk.json\`: offline mapping to Langfuse concepts
- \`showcase-selection.json\`: deterministic candidates and missing evidence classes
- \`field-dictionary.md\`: field semantics and interpretation rules
- \`samples/<sample_id>/\`: task, dependencies, flow, outputs, rubric, scores, provenance, and an editable annotation template

## Review order

Read only task.json, data-dependencies.json and rubric.json before scoring. Then inspect actual-output.json and flow.json. The annotation template includes outcome information.

## Interpretation

HTTP success means the request was processed. Review acceptance means an action was accepted for execution. Neither proves a fill. Use execution and replay evidence for the final outcome.

Golden outputs and rubric scores are intentionally marked \`needs_human_review\`. They are not inferred from realized PnL, because doing so would introduce hindsight bias.

## Safety boundary

The generator reads only synthetic fixtures or your local JSONL. It does not connect to the production database, upload to Langfuse, or enter the web/worker import graph.
`;
}

const FIELD_DICTIONARY = `# Field Dictionary

| Field | Meaning |
| --- | --- |
| \`sample_id\` | Stable candidate identifier. Action-scoped samples combine trajectory and action identity. |
| \`sample_class\` | Evidence-based coarse class; it is not a quality score. |
| \`task.evaluation_focus\` | Optional action identifier. Review and execution results are kept in the evidence files. |
| \`task.query\` | Normalized evaluation instruction, not a verbatim hidden model prompt. |
| \`data_dependencies\` | Briefing and detail evidence before the first decision, or the available context in an observation-only trace. |
| \`flow.observations\` | Ordered event tree with explicit input/output roles derived from event semantics. |
| \`actual_output\` | Observed decision, review, execution, and replay evidence. |
| \`expected_output\` | Human-authored golden placeholder; never inferred from PnL. |
| \`rubric\` | Six-dimensional 0-4 ex-ante evaluation rubric. |
| \`scores.observed_labels\` | Existing platform labels; separate from human rubric scores. |
| \`provenance\` | Source identity, timestamps, hash, and telemetry coverage. Check for personal data before sharing. |
| \`annotation.json\` | Editable golden-output and rubric template for a human reviewer. |

Null means the source export did not prove the value. Missing model, token, cost, latency, release, or environment telemetry is declared rather than estimated.

A context-only trace proves only that no decision was observed. It does not prove that an agent intentionally chose no_trade.
`;

async function main() {
  const inputFile = readOption('file');
  const inputDirectories = readOptions('dir');
  const outputDirectory = readOption('out');
  const demo = process.argv.includes('--demo');
  if ([Boolean(inputFile), inputDirectories.length > 0, demo].filter(Boolean).length !== 1 || readOptions('file').length > 1) {
    throw new Error('Choose --demo, one --file=... or one or more --dir=... inputs');
  }
  if (!outputDirectory) throw new Error('--out=/new/evaluation-pack-directory is required');
  await assertOutputDoesNotExist(outputDirectory);

  const files = inputFile
    ? [inputFile]
    : (
        await Promise.all(
          inputDirectories.map(async (directory) =>
            (await readdir(directory))
              .filter((name) => extname(name).toLowerCase() === '.jsonl')
              .sort()
              .map((name) => join(directory, name))
          )
        )
      ).flat();
  if (!demo && files.length === 0) throw new Error('No .jsonl files found');

  const records = demo ? fixtures().map(item => simulateWindow(item).trace)
    : (await Promise.all(files.map(readRecords))).flat();
  const pack = buildTrajectoryEvaluationPack(records);
  assertEvaluationPackIsSafe(pack);

  const ids = pack.samples.map(sample => safeSegment(sample.sample_id).toLowerCase());
  if (new Set(ids).size !== ids.length) throw new Error('Sample paths collide on case-insensitive systems');
  await mkdir(outputDirectory);
  await mkdir(join(outputDirectory, 'samples'));
  await Promise.all([
    writeFile(join(outputDirectory, 'dataset-manifest.json'), json(pack.manifest), { encoding: 'utf8', flag: 'wx' }),
    writeFile(join(outputDirectory, 'quality-summary.json'), json(pack.quality_summary), { encoding: 'utf8', flag: 'wx' }),
    writeFile(join(outputDirectory, 'langfuse-crosswalk.json'), json(pack.langfuse_crosswalk), { encoding: 'utf8', flag: 'wx' }),
    writeFile(join(outputDirectory, 'showcase-selection.json'), json(pack.showcase_selection), { encoding: 'utf8', flag: 'wx' }),
    writeFile(join(outputDirectory, 'README.md'), buildReadme(pack.samples.length), { encoding: 'utf8', flag: 'wx' }),
    writeFile(join(outputDirectory, 'field-dictionary.md'), FIELD_DICTIONARY, { encoding: 'utf8', flag: 'wx' }),
  ]);

  for (const sample of pack.samples) {
    const sampleDirectory = join(outputDirectory, 'samples', safeSegment(sample.sample_id));
    await mkdir(sampleDirectory);
    await Promise.all([
      writeFile(join(sampleDirectory, 'task.json'), json(sample.task), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'data-dependencies.json'), json(sample.data_dependencies), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'flow.json'), json(sample.flow), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'actual-output.json'), json(sample.actual_output), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'expected-output.json'), json(sample.expected_output), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'rubric.json'), json(sample.rubric), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'scores.json'), json(sample.scores), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'provenance.json'), json(sample.provenance), { encoding: 'utf8', flag: 'wx' }),
      writeFile(join(sampleDirectory, 'annotation.json'), json(sample.annotation_template), { encoding: 'utf8', flag: 'wx' }),
    ]);
  }

  process.stderr.write(`Wrote ${pack.samples.length} evaluation samples to ${outputDirectory}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
