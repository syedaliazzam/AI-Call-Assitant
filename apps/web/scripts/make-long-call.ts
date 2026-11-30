/**
 * File: apps/web/scripts/make-long-call.ts
 * Purpose: Makes the long synthetic call for the live-reliability investigation (30 Nov 2026,
 *          docs/investigations/2026-11-30-live-call-reliability.md): about 35 minutes of an invented job
 *          interview, as two 16 kHz tracks, "you.wav" (the microphone) and "them.wav" (the call's sound), and
 *          a timeline.json with every spoken line (channel, voice, start, end, words) and the planned key
 *          presses. The other side has two voices (David and Zira, for the speaker labels of ADR-0138); the user
 *          is Zira on the microphone (a separate channel, so the voices never mix). It is built to reach the
 *          situations live calls hit:
 *          - phase A, normal questions and answers;
 *          - phase B, a 3-minute answer by the user with the other side silent (the press target flips to the
 *            user's own words after 2 minutes, ADR-0123), then a question pressed at once;
 *          - phase C, 75 s of silence on both channels (idle sockets);
 *          - phase D, two interviewers, short follow-ups, overlaps and quick turns;
 *          - phase E, normal again.
 *          Usage: pnpm --filter web exec tsx scripts/make-long-call.ts   (Windows only: built-in SAPI voices)
 * Used by: tests/e2e-prod/long-call.spec.ts (by hand; never in CI)
 * Depends on: scripts/lib/call-audio.ts, PowerShell + System.Speech
 * Architecture: docs/decisions/ADR-0063-synthetic-call-harness.md (the same approach, a longer script)
 *
 * Output (git-ignored): apps/web/eval-results/long-call/{you.wav,them.wav,timeline.json} and the spoken
 * sentences cached in eval-results/long-call/tts/. Every word is invented. Prints only lengths and counts.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addAt,
  CALL_RATE,
  growTo,
  noise,
  readWav,
  resample,
  scaleToRms,
  seededRandom,
  trimSilence,
  writeWav,
} from './lib/call-audio';

/** apps/web. */
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Where the call goes (git-ignored). */
export const LONG_CALL_DIR = path.join(WEB_DIR, 'eval-results', 'long-call');

/** The voices. 'them1' and 'them2' are the two interviewers; 'you' is the user. */
const VOICES = {
  them1: 'Microsoft David Desktop',
  them2: 'Microsoft Zira Desktop',
  you: 'Microsoft Zira Desktop',
} as const;

/** A speaker of the script. */
type Voice = keyof typeof VOICES;

/** Speech level (RMS of the speech, about -22 dBFS), as make-calls.ts. */
const VOICE_RMS = 0.08;

/** Pause between the sentences of one turn, s. */
const SENTENCE_GAP_S = 0.35;

/** Invented interview questions (the other side). */
const QUESTIONS = [
  'Could you start by telling me about your current role at Northwind Logistics?',
  'What made you interested in the platform engineer opening at Bluefin Route?',
  'How do you usually plan a migration when the old system still takes live traffic?',
  'Can you walk me through the last outage you were responsible for fixing?',
  'What does a good code review look like to you?',
  'How would you explain eventual consistency to a product manager?',
  'Tell me about a time you disagreed with your manager. What happened?',
  'Which metrics do you watch first when a service starts to slow down?',
  'How do you decide between building a tool yourself and buying one?',
  'What is the largest database you have operated, and how did you back it up?',
  'How do you keep on-call fair across a small team?',
  'Have you worked with Kubernetes in production, and what went wrong?',
  'How would you design rate limiting for a public API with bursty traffic?',
  'What would you do in your first ninety days on the Harbor Lane team?',
  'How do you test infrastructure changes before they reach production?',
  'Describe a project you are proud of and your part in it.',
  'How do you handle a deadline that you know the team cannot meet?',
  'What is your approach to writing documentation that people actually read?',
  'How do you mentor someone who is new to distributed systems?',
  'What questions do you have about the role so far?',
  'Why are you leaving your current company?',
  'How comfortable are you with Terraform and infrastructure as code?',
  'What would make you turn down an offer from us?',
  'How do you prioritise technical debt against new features?',
  'Can you tell me about a security incident you handled?',
  'What salary range are you expecting for this position?',
  'How do you work with teams in other time zones?',
  'What is one thing you would change about your last team?',
  'How do you know a system is ready for a ten times traffic increase?',
  'Is there anything in your background we have not covered yet?',
] as const;

/** Short follow-ups (phase D). */
const FOLLOW_UPS = [
  'Why was that?',
  'And how long did that take?',
  'Who else was involved?',
  'Would you do it the same way again?',
  'What did you measure?',
  'How did the customer react?',
  'Can you give me a number for that?',
  'And what happened next?',
] as const;

/** Sentences the user's answers are built from (any order reads as an answer). */
const ANSWER_SENTENCES = [
  'At Northwind Logistics I lead a team of four engineers who run the shipment tracking platform.',
  'We moved our core services from virtual machines to containers over about eight months.',
  'The hardest part was keeping the old and new systems in step while customers kept using both.',
  'We used a strangler pattern, so each endpoint moved on its own and could move back in minutes.',
  'I always start with the user facing symptoms, then the error rate, then latency at the ninety ninth percentile.',
  'One outage I remember was a certificate that expired on a load balancer at two in the morning.',
  'Since then we have alerts thirty days before any certificate expires, and a runbook for renewing them.',
  'For code review I care most that the change is small, tested, and explains why it was made.',
  'I would rather approve a small imperfect change today than a perfect large change next month.',
  'I think of eventual consistency as two shop windows that show the same stock a few seconds apart.',
  'When I disagreed with my manager, I wrote down both options with their costs and we picked together.',
  'Buying makes sense when the tool is not our core business and the vendor has a clear exit path.',
  'Our largest database was about four terabytes of Postgres, backed up nightly with point in time recovery.',
  'We tested restores every month, because a backup that was never restored is only a hope.',
  'On call worked best for us with one week shifts, a paid day off afterwards, and a shared handover note.',
  'In production Kubernetes, our biggest problem was memory limits that were set far too low.',
  'For rate limiting I would use a token bucket per key, with a larger burst allowance for trusted clients.',
  'In my first ninety days I would listen first, fix one painful thing, and write down what I learned.',
  'We test infrastructure changes in a staging account that mirrors production, then roll out by region.',
  'The project I am proudest of cut our deployment time from forty minutes to six.',
  'When a deadline cannot be met, I say so early and offer a smaller version that can ship on time.',
  'Good documentation answers the question someone has at three in the morning, in the first paragraph.',
  'When I mentor someone, I pair with them on real tickets rather than giving them reading lists.',
  'I am leaving because I want to work on a product with more traffic and a larger platform team.',
  'I have used Terraform for about five years, mostly with modules shared across several teams.',
  'Technical debt gets a fixed share of every sprint on my team, roughly one day in five.',
  'The security incident I handled was a leaked access key, which we rotated within forty minutes.',
  'Working across time zones is easier with written decisions and a few hours of overlap each day.',
  'To know a system is ready for more traffic, we run load tests at twice the target and watch the queues.',
  'I would like to understand how the platform team decides what to build next.',
] as const;

/** Things the user says to the assistant on their own (Ctrl+Shift+Space presses in the plan). */
const OWN_QUESTIONS = [
  'What is a good way to describe the strangler pattern in one sentence?',
  'Remind me what Bluefin Route sells to its customers.',
] as const;

/** One spoken line of the timeline. */
export interface TimelineLine {
  /** Its number. */
  n: number;
  /** Which channel it is on. */
  channel: 'you' | 'them';
  /** Which voice says it. */
  voice: Voice;
  /** Which phase of the call it belongs to. */
  phase: string;
  /** Its words (invented). */
  text: string;
  /** True when the other side asks a question with it. */
  question: boolean;
  /** Start in the track, s. */
  start: number;
  /** End in the track, s. */
  end: number;
}

/** One planned key press. */
export interface PlannedPress {
  /** When to press, track seconds. */
  at: number;
  /** Which key: 'answer' (Ctrl+Enter) or 'own' (Ctrl+Shift+Space). */
  key: 'answer' | 'own';
  /** Why it is in the plan (for the report). */
  why: string;
  /** The line it is meant for, if any. */
  line: number | null;
}

/**
 * Speaks every sentence not cached yet, in one PowerShell process (as make-calls.ts does).
 *
 * @param jobs Text, voice and output file of each sentence.
 * @throws Error when PowerShell or a voice fails.
 */
function speak(jobs: { text: string; voice: string; out: string }[]): void {
  if (jobs.length === 0) return;
  const work = path.join(tmpdir(), `kite-long-call-${process.pid}`);
  mkdirSync(work, { recursive: true });
  const list = path.join(work, 'jobs.json');
  writeFileSync(list, JSON.stringify(jobs), 'utf8');
  const script = [
    'Add-Type -AssemblyName System.Speech',
    `$jobs = Get-Content -Raw -Encoding UTF8 '${list}' | ConvertFrom-Json`,
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'foreach ($job in $jobs) {',
    '  $s.SelectVoice($job.voice)',
    '  $s.SetOutputToWaveFile($job.out)',
    '  $s.Speak($job.text)',
    '  $s.SetOutputToNull()',
    '}',
  ].join('\n');
  const file = path.join(work, 'speak.ps1');
  writeFileSync(file, script, 'utf8');
  const run = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (run.status !== 0) throw new Error(`Text-to-speech failed (${run.status})`);
}

/**
 * The cache file of one sentence in one voice.
 *
 * @param voice The voice.
 * @param text  The sentence.
 * @returns The file path.
 */
function ttsFile(voice: Voice, text: string): string {
  const hash = createHash('sha256').update(`${VOICES[voice]}|${text}`).digest('hex').slice(0, 16);
  return path.join(LONG_CALL_DIR, 'tts', `${voice}-${hash}.wav`);
}

/**
 * Reads one spoken sentence as a trimmed, levelled 16 kHz clip.
 *
 * @param voice The voice.
 * @param text  The sentence.
 * @returns The samples.
 */
function clipOf(voice: Voice, text: string): Float32Array {
  const wav = readWav(ttsFile(voice, text));
  const samples = wav.rate === CALL_RATE ? wav.samples : resample(wav.samples, wav.rate, CALL_RATE);
  return scaleToRms(trimSilence(samples), VOICE_RMS);
}

/**
 * Builds the script: every turn with its sentences, and where it goes. Times are filled in by main().
 *
 * @returns The turns, in order, with the gap before each and any overlap.
 */
function buildScript(): {
  voice: Voice;
  phase: string;
  sentences: string[];
  question: boolean;
  gapBefore: number;
  overlap?: number;
  press?: { delay: number; why: string }[];
}[] {
  const random = seededRandom(20261130);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const answer = (count: number) => Array.from({ length: count }, () => pick(ANSWER_SENTENCES));
  const turns: ReturnType<typeof buildScript> = [];
  let q = 0;
  const nextQuestion = () => QUESTIONS[q++ % QUESTIONS.length]!;
  /** Press plans cycled through for normal questions: soon after, a bit later, during, double. */
  const pressStyles: { delay: number; why: string }[][] = [
    [{ delay: 0.4, why: 'after-question' }],
    [{ delay: 1.2, why: 'after-question-late' }],
    [{ delay: -1.5, why: 'during-question' }],
    [
      { delay: 0.5, why: 'after-question' },
      { delay: 1.1, why: 'double-press' },
    ],
    [{ delay: 0.8, why: 'after-question' }],
  ];
  let style = 0;
  const ask = (phase: string, voice: Voice, gap = 0.8) => {
    turns.push({
      voice,
      phase,
      sentences: [nextQuestion()],
      question: true,
      gapBefore: gap,
      press: pressStyles[style++ % pressStyles.length]!,
    });
  };
  // Phase A: 0 to about 12 minutes.
  for (let i = 0; i < 20; i += 1) {
    ask('A', 'them1', i === 0 ? 3 : 1 + random());
    turns.push({ voice: 'you', phase: 'A', sentences: answer(5), question: false, gapBefore: 0.9 });
  }
  // Phase B: the user's 3-minute answer, the other side silent; then a question pressed straight away.
  turns.push({
    voice: 'them1',
    phase: 'B',
    sentences: [
      'Take your time and tell me the whole story of the migration, from start to finish.',
    ],
    question: true,
    gapBefore: 1.2,
  });
  turns.push({
    voice: 'you',
    phase: 'B',
    sentences: answer(30),
    question: false,
    gapBefore: 1,
    press: [{ delay: 125, why: 'own-after-2min-them-silence' }],
  });
  turns.push({
    voice: 'them1',
    phase: 'B',
    sentences: [nextQuestion()],
    question: true,
    gapBefore: 1,
    press: [{ delay: 0.3, why: 'first-them-question-after-long-silence' }],
  });
  turns.push({ voice: 'you', phase: 'B', sentences: answer(3), question: false, gapBefore: 0.8 });
  // Phase C: 75 s of silence on both channels, then the call goes on.
  ask('C', 'them1', 75);
  turns.push({ voice: 'you', phase: 'C', sentences: answer(3), question: false, gapBefore: 0.9 });
  // Phase D: two interviewers, follow-ups, overlaps, quick turns, own questions.
  for (let i = 0; i < 12; i += 1) {
    const voice: Voice = i % 2 === 0 ? 'them2' : 'them1';
    ask('D', voice, 0.6 + random());
    // Every third answer starts 1 s before the question ends (talking over the end of it).
    turns.push({
      voice: 'you',
      phase: 'D',
      sentences: answer(2),
      question: false,
      gapBefore: 0.7,
      ...(i % 3 === 1 ? { overlap: 1 } : {}),
    });
    turns.push({
      voice: voice === 'them1' ? 'them2' : 'them1',
      phase: 'D',
      sentences: [pick(FOLLOW_UPS)],
      question: true,
      gapBefore: 0.5,
      press: [{ delay: 0.5, why: 'follow-up' }],
    });
    turns.push({ voice: 'you', phase: 'D', sentences: answer(2), question: false, gapBefore: 0.6 });
    if (i === 4 || i === 9) {
      turns.push({
        voice: 'you',
        phase: 'D',
        sentences: [OWN_QUESTIONS[i === 4 ? 0 : 1]!],
        question: false,
        gapBefore: 2,
        press: [{ delay: 0.6, why: 'own-question-key' }],
      });
    }
  }
  // Phase E: normal again, to the end (about 35 minutes).
  for (let i = 0; i < 18; i += 1) {
    ask('E', i % 3 === 2 ? 'them2' : 'them1', 1 + random());
    turns.push({ voice: 'you', phase: 'E', sentences: answer(5), question: false, gapBefore: 0.9 });
  }
  return turns;
}

/**
 * Makes the tracks and the timeline.
 *
 * @returns Nothing (writes the files).
 */
function main(): void {
  mkdirSync(path.join(LONG_CALL_DIR, 'tts'), { recursive: true });
  const turns = buildScript();
  // Speak every sentence not cached yet.
  const jobs = new Map<string, { text: string; voice: string; out: string }>();
  for (const turn of turns) {
    for (const text of turn.sentences) {
      const out = ttsFile(turn.voice, text);
      if (!existsSync(out)) jobs.set(out, { text, voice: VOICES[turn.voice], out });
    }
  }
  speak([...jobs.values()]);
  let you: Float32Array = new Float32Array(0);
  let them: Float32Array = new Float32Array(0);
  const lines: TimelineLine[] = [];
  const presses: PlannedPress[] = [];
  let cursor = 0;
  const gapSamples = Math.round(SENTENCE_GAP_S * CALL_RATE);
  for (const turn of turns) {
    let clip: Float32Array = new Float32Array(0);
    for (const [i, text] of turn.sentences.entries()) {
      const sentence = clipOf(turn.voice, text);
      clip = addAt(clip, sentence, i === 0 ? 0 : clip.length + gapSamples);
    }
    const start = Math.max(0, cursor + turn.gapBefore - (turn.overlap ?? 0));
    const startIndex = Math.round(start * CALL_RATE);
    const channel = turn.voice === 'you' ? 'you' : 'them';
    if (channel === 'you') you = addAt(you, clip, startIndex);
    else them = addAt(them, clip, startIndex);
    const end = start + clip.length / CALL_RATE;
    const n = lines.length + 1;
    lines.push({
      n,
      channel,
      voice: turn.voice,
      phase: turn.phase,
      text: turn.sentences.join(' '),
      question: turn.question,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
    });
    for (const press of turn.press ?? []) {
      // A negative delay presses before the line ends (during it); the 2-minute press counts from its start.
      const at = press.why.startsWith('own-after') ? start + press.delay : end + press.delay;
      presses.push({
        at: Math.round(at * 1000) / 1000,
        key: press.why.startsWith('own-question-key') ? 'own' : 'answer',
        why: press.why,
        line: n,
      });
    }
    cursor = Math.max(cursor, end);
  }
  // 20 s of quiet at the end, and a faint noise floor on the microphone (a real microphone is never silent).
  const total = Math.round((cursor + 20) * CALL_RATE);
  you = growTo(you, total);
  them = growTo(them, total);
  const floor = noise(total, 0.0008, 'pink', 7);
  for (let i = 0; i < total; i += 1) you[i] = (you[i] ?? 0) + (floor[i] ?? 0);
  writeWav(path.join(LONG_CALL_DIR, 'you.wav'), you);
  writeWav(path.join(LONG_CALL_DIR, 'them.wav'), them);
  writeFileSync(
    path.join(LONG_CALL_DIR, 'timeline.json'),
    JSON.stringify({ seconds: total / CALL_RATE, lines, presses }, null, 1),
    'utf8',
  );
  console.info(
    `long call: ${(total / CALL_RATE / 60).toFixed(1)} min, ${lines.length} lines ` +
      `(${lines.filter((l) => l.channel === 'them').length} them), ${presses.length} presses, ` +
      `${jobs.size} sentences spoken now`,
  );
}

main();
