/**
 * File: packages/shared/src/compassTemplates.ts
 * Purpose: The seven built-in Compass playbooks (ADR-0169), one per kind of meeting: how Compass behaves, the default
 *          length, the stages, the standard goals with their ready questions, the question style, when a talking
 *          point helps, and what people say when the meeting is ending. They work before the company's own playbooks
 *          exist (the compass_templates table, migration 0012). ADR-0176: the approved goal model: must-haves active,
 *          nice-to-haves in "Nice to have", and the kind "agree" for what both sides settle.
 * Used by: ./compassGoals.ts, apps/web/src/features/compass/*, apps/web/src/server/compass/*,
 *          apps/web/src/features/admin/compass/*, apps/web/src/core/compass/*
 * Depends on: ./compass.ts (types and limits)
 * Architecture: docs/decisions/ADR-0169-compass-v2-goals-and-playbooks.md, ADR-0176
 *
 * Generic, invented content only: the repository is public.
 */
import type { CompassGoal, CompassStage, CompassTemplate, MeetingType } from './compass';

/** A playbook goal before it has its place. */
type Row = Omit<CompassGoal, 'priority' | 'source'>;

/**
 * Something to learn (the other side says it).
 *
 * @param id        Its id.
 * @param title     Its title.
 * @param doneWhen  What must be heard.
 * @param questions Its ready questions.
 * @param notCount  Examples that do not count.
 * @returns The goal.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function learn(
  id: string,
  title: string,
  doneWhen: string,
  questions: string[],
  notCount: string[] = [],
): Row {
  return {
    id,
    title,
    kind: 'learn',
    doneWhen,
    completedBy: 'them',
    ...(notCount.length > 0 ? { notCount } : {}),
    questions,
  };
}

/**
 * Something to agree (ADR-0176: either side may settle it, such as a dated next step).
 *
 * @param id        Its id.
 * @param title     Its title.
 * @param doneWhen  What must be agreed.
 * @param questions Its ready questions.
 * @param notCount  Examples that do not count.
 * @returns The goal.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function agree(
  id: string,
  title: string,
  doneWhen: string,
  questions: string[],
  notCount: string[] = [],
): Row {
  return {
    id,
    title,
    kind: 'agree',
    doneWhen,
    completedBy: 'either',
    ...(notCount.length > 0 ? { notCount } : {}),
    questions,
  };
}

/**
 * A goal that starts in "Nice to have" (ADR-0176: tracked, asked only when the must-haves are covered).
 *
 * @param row The goal.
 * @returns The same goal, marked.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function nice(row: Row): Row {
  return { ...row, nice: true };
}

/**
 * A point to make.
 *
 * @param id       Its id.
 * @param title    Its title.
 * @param doneWhen What the user must say.
 * @param notCount Examples that do not count.
 * @returns The goal.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function say(id: string, title: string, doneWhen: string, notCount: string[] = []): Row {
  return {
    id,
    title,
    kind: 'say',
    doneWhen,
    completedBy: 'you',
    ...(notCount.length > 0 ? { notCount } : {}),
  };
}

/**
 * The goals with their places, in the order given.
 *
 * @param rows The goals.
 * @returns The goals.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function goals(rows: readonly Row[]): CompassGoal[] {
  return rows.map((row, priority) => ({ ...row, source: { kind: 'playbook' }, priority }));
}

/**
 * The four stages of a meeting.
 *
 * @param titles The names of opening, discovery, pitch and closing in this kind of meeting.
 * @param until  Where the first three end, as shares of the planned time.
 * @returns The stages.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function stages(
  titles: readonly [string, string, string, string],
  until: readonly [number, number, number],
): CompassStage[] {
  return [
    { id: 'opening', title: titles[0], until: until[0] },
    { id: 'discovery', title: titles[1], until: until[1] },
    { id: 'pitch', title: titles[2], until: until[2] },
    { id: 'closing', title: titles[3], until: 1 },
  ];
}

/** What people say at the end of most meetings. */
const COMMON_CUES = [
  "let's wrap up",
  'wrap this up',
  'running out of time',
  'have to jump',
  'anything else from your side',
  'thanks for your time',
];

/** The built-in playbooks, in the order the lists show them. */
export const BUILT_IN_COMPASS_TEMPLATES: readonly CompassTemplate[] = [
  {
    id: 'built-in:sales',
    scope: 'built-in',
    version: 3,
    name: 'Sales',
    meetingType: 'sales',
    mode: 'lead',
    goal: 'Understand their need and how they buy, show the fit, and agree a dated next step',
    plannedMinutes: 30,
    stages: stages(['Opening', 'Discovery', 'Pitch', 'Closing'], [0.1, 0.55, 0.85]),
    goals: goals([
      learn(
        'need',
        'Need and pain',
        'They describe a real problem and what it costs or how often it happens.',
        [
          'What is the biggest problem you want to solve here?',
          'How often does that happen, and what does it cost you?',
        ],
        ['we just want something better'],
      ),
      learn(
        'budget',
        'Budget',
        'They give an amount, a range or a clear limit they can spend.',
        [
          'What range have you set aside for this?',
          'What would fixing this be worth to you this year?',
        ],
        ['it depends', 'we have not thought about money yet'],
      ),
      learn(
        'decision',
        'Decision maker',
        'They name the person or role who decides, or the steps before a yes.',
        [
          'Who else needs to see this before you go ahead?',
          'How does a decision like this usually get made?',
        ],
      ),
      learn(
        'timeline',
        'Timeline',
        'They give a date, a month or an event that sets when they need it.',
        ['When would you like this to be running?', 'What happens if it is not in place by then?'],
        ['soon', 'at some point'],
      ),
      say(
        'value',
        'Value for their need',
        'The user links the offer to the problem in their own words.',
      ),
      say('pricing', 'Pricing', 'The user states the price or the range from the documents.'),
      agree(
        'next-step',
        'Next step',
        'A next step with a date or a named action is agreed.',
        [
          'What would be a good next step, and when?',
          'Could we put a date in the calendar for that?',
        ],
        ["let's talk again some time"],
      ),
      nice(
        learn(
          'current-tools',
          'Current tools and competitors',
          'They name what they use today or who else they are looking at.',
          ['What are you using for this today?', 'Who else are you looking at?'],
        ),
      ),
      nice(
        learn(
          'success',
          'Success measure',
          'They name how they would judge success: a metric or a target.',
          ['How would you know it worked?'],
        ),
      ),
    ]),
    closingGoalIds: ['next-step'],
    wrapUpCues: [...COMMON_CUES, 'send me something', 'get back to you'],
    playbook: `Steer towards need, money, people and time, then a dated next step.
- Never ask about budget before the need is clear; ask through value.
- "It depends" or "we will see" makes a goal partial, not achieved: the note says what is still unclear.
- When they raise a concern, explore it before moving on.
- In the closing stage put the next step first.`,
    questionStyle:
      'Short, open and friendly. Pick up their last point. One question at a time. Never pushy.',
    triggers:
      'They mention a problem the offer solves, ask about price or terms, compare with a competitor, or raise an objection.',
  },
  {
    id: 'built-in:interview-candidate',
    scope: 'built-in',
    version: 3,
    name: 'Interview (candidate)',
    meetingType: 'interview-candidate',
    mode: 'calm',
    goal: 'Show a strong fit for the role and learn enough to decide',
    plannedMinutes: 45,
    stages: stages(
      ['Introduction', 'Their questions', 'Your strengths', 'Your questions'],
      [0.1, 0.5, 0.8],
    ),
    goals: goals([
      say(
        'relevant-work',
        'My most relevant project',
        'The user names a project close to the role and what they did in it themselves.',
        ['we worked on many projects'],
      ),
      say(
        'result',
        'A measurable result',
        'The user says a number or a clear before and after they were responsible for.',
      ),
      say(
        'top-requirement',
        'Proof for the top requirement',
        'The user gives a real example for the most important requirement of the role.',
      ),
      say('why-role', 'Why this role', 'The user gives a reason tied to this role or company.'),
      learn('next-steps', 'Next steps', 'They name the next step of the process or its date.', [
        'What are the next steps, and when can I expect to hear from you?',
      ]),
      nice(
        learn('team', 'The team', 'They say how big the team is or how it works.', [
          'How is the team set up, and who would I work with most?',
        ]),
      ),
      nice(
        learn(
          'challenge',
          'Their biggest challenge',
          'They describe the hardest thing the team faces now.',
          ['What is the biggest challenge for the team right now?'],
        ),
      ),
      nice(
        learn(
          'success',
          'What success looks like',
          'They say what the person hired should achieve early on.',
          ['What would a great first three months look like in this role?'],
        ),
      ),
    ]),
    closingGoalIds: ['next-steps', 'team', 'challenge', 'success'],
    wrapUpCues: [
      ...COMMON_CUES,
      'any questions for us',
      'any questions for me',
      'do you have any questions',
      'questions for us',
      'what would you like to know',
    ],
    playbook: `The user is being interviewed. Stay out of the way while they answer; keep track of the points not made and the few questions for the end.
- A point counts when the user says it about their own work. "We" without their part is partial.
- Questions to the interviewer only near the end, or when they offer to take questions.
- Build questions on what the interviewer said. Never ask about pay, holidays or anything already answered.
- Never put claims in the user's mouth: only their own experience counts.`,
    questionStyle: 'Curious, specific and short: one question that shows the user listened.',
    triggers:
      'The interviewer asks about a requirement that the CV proves: show the matching project or result.',
  },
  {
    id: 'built-in:interview-interviewer',
    scope: 'built-in',
    version: 3,
    name: 'Interview (interviewer)',
    meetingType: 'interview-interviewer',
    mode: 'lead',
    goal: 'Get evidence for each skill the role needs and leave a fair impression',
    plannedMinutes: 45,
    stages: stages(['Introduction', 'Skills', 'Role and motivation', 'Closing'], [0.1, 0.65, 0.88]),
    goals: goals([
      learn(
        'core-skill',
        'Evidence of the core skill',
        'The candidate gives a real example with their own actions and the outcome.',
        [
          'Tell me about a project where you used this most. What was your part?',
          'How did you know it worked?',
        ],
        ['I am very good at this', 'we did it as a team'],
      ),
      learn(
        'problem-solving',
        'How they solve problems',
        'They describe a hard problem, the options they saw and why they chose one.',
        ['What was the hardest problem in that, and what options did you look at?'],
      ),
      learn(
        'motivation',
        'Why they want the role',
        'They give a reason that is specific to this role or company.',
        ['What interests you about this role in particular?'],
      ),
      learn('notice', 'Availability', 'They say when they could start or their notice period.', [
        'When could you start?',
      ]),
      learn(
        'salary',
        'Salary expectation',
        'They give a figure, a range or say that the posted range fits.',
        ['What salary range are you looking for?'],
      ),
      say('process', 'What happens next', 'The user says the next step and when they will hear.'),
      nice(
        learn(
          'teamwork',
          'How they work with others',
          'They describe a real situation with another person and their own part in it.',
          ['Tell me about a disagreement at work and how it ended.'],
        ),
      ),
      nice(
        learn(
          'red-flags',
          'Open doubts cleared up',
          'They explain a gap, a short stay or an unclear answer, or there was none to explain.',
          ['Could you tell me more about that change of job?'],
        ),
      ),
      nice(say('role', 'The role and the team', 'The user describes the job and the team.')),
    ]),
    closingGoalIds: ['process', 'notice', 'salary'],
    wrapUpCues: [...COMMON_CUES, 'any questions for us', 'do you have any questions'],
    playbook: `Steer towards evidence, not opinions; compare candidates on the same goals.
- A skill is achieved only with a situation, their own actions and an outcome. When an answer is vague, suggest a follow-up about the same skill before moving on.
- Never suggest questions about age, family, health, religion, nationality or other protected matters.
- Keep the last minutes for the candidate's questions and the next step.`,
    questionStyle: 'Open and neutral. Ask for a real example, then one follow-up about their part.',
    triggers: 'The candidate asks about the role, the team, the process or the conditions.',
  },
  {
    id: 'built-in:daily-sync',
    scope: 'built-in',
    version: 2,
    name: 'Daily tech sync',
    meetingType: 'daily-sync',
    mode: 'tracker',
    goal: "Hear everyone's update and blockers, and leave with owners and dates",
    plannedMinutes: 15,
    stages: stages(['Opening', 'Updates', 'Blockers', 'Actions'], [0.1, 0.6, 0.85]),
    goals: goals([
      agree(
        'updates',
        "Everyone's update",
        'Each person who speaks says what they did or what they do next.',
        ['Who has not given an update yet?', 'What are you working on today?'],
        [],
      ),
      agree(
        'blockers',
        'Blockers',
        'Someone names what blocks them, or the group says there are none.',
        ['Is anything blocking you?', 'What do you need to unblock that?'],
        [],
      ),
      agree(
        'actions',
        'Actions with owner and date',
        'Each agreed action has a person and a date.',
        ['Who takes that, and by when?'],
        ['someone should look at it'],
      ),
      agree(
        'decisions',
        'Decisions',
        'A decision is stated, or the group says none is needed.',
        ['What did we decide on that?'],
        [],
      ),
    ]),
    closingGoalIds: ['actions', 'decisions'],
    wrapUpCues: [...COMMON_CUES, 'that is everyone', "that's everyone", 'back to work'],
    playbook: `Keep the round moving: one person after the other, then blockers, actions and decisions.
- An update counts when someone says what they did or will do. Small talk does not.
- An action needs a person and a date: ask for the one that is missing.
- Take long discussions out of the round ("shall we take that after the sync?").`,
    questionStyle: 'Very short and direct, with the person named.',
    triggers: 'Someone asks about a date, a number or a decision that the documents hold.',
  },
  {
    id: 'built-in:project',
    scope: 'built-in',
    version: 2,
    name: 'Project / steering',
    meetingType: 'project',
    mode: 'tracker',
    goal: 'Agree the status, decide what is open, and leave with owners and dates',
    plannedMinutes: 45,
    stages: stages(['Opening', 'Status', 'Risks and decisions', 'Actions'], [0.1, 0.5, 0.85]),
    goals: goals([
      agree(
        'status',
        'Status per workstream',
        'For each workstream someone says on track, late or done, with a fact.',
        ['Where does each workstream stand against the plan?', 'What changed since last time?'],
        ['all good'],
      ),
      agree(
        'risks',
        'Risks',
        'A risk is named with its effect, or the group says there is none.',
        ['What could still go wrong, and what would it cost us?'],
        [],
      ),
      agree(
        'decisions',
        'Decisions needed',
        'A decision that is needed is named, made or given to someone.',
        ['What do we need to decide today?'],
        [],
      ),
      agree(
        'approvals',
        'Approvals',
        'Someone approves, refuses or says who approves.',
        ['Who approves this, and by when?'],
        [],
      ),
      agree(
        'dates',
        'Dates',
        'A date for the next milestone or delivery is said.',
        ['Which date are we holding ourselves to?'],
        ['as soon as possible'],
      ),
      agree(
        'actions',
        'Actions with owner and date',
        'Each agreed action has a person and a date.',
        ['Who takes that, and by when?'],
        ['someone should look at it'],
      ),
    ]),
    closingGoalIds: ['actions', 'decisions'],
    wrapUpCues: COMMON_CUES,
    playbook: `Steer towards facts: status against plan, risks with their effect, decisions and dates.
- "On track" without a fact is partial. "As soon as possible" is not a date.
- A decision counts when it is stated with who decided.
- An action needs a person and a date: ask for the one that is missing.`,
    questionStyle: 'Precise and neutral: ask for a date, a number, an owner or an example.',
    triggers:
      'Someone asks for a date, a figure or a decision the documents hold, or doubts the plan.',
  },
  {
    id: 'built-in:finance',
    scope: 'built-in',
    version: 3,
    name: 'Finance review',
    meetingType: 'finance',
    mode: 'lead',
    goal: 'Explain each figure and variance, get the approvals, and name the owners',
    plannedMinutes: 45,
    stages: stages(['Opening', 'Figures', 'Position', 'Approvals'], [0.1, 0.6, 0.85]),
    goals: goals([
      agree(
        'figures',
        'Figures against plan',
        'An actual figure, its plan or comparison and the period are said.',
        ['Is that against plan or against last year?', 'Is that the month or the quarter?'],
        ['a lot', 'about what we expected'],
      ),
      agree(
        'variance',
        'Reason for the largest variance',
        'A cause is named for the largest gap, with its size.',
        ['What drives most of that difference?', 'Which part of that is one-off?'],
        ['costs went up'],
      ),
      agree(
        'forecast',
        'Forecast and assumptions',
        'A future figure and at least one assumption are said.',
        ['What do you expect for the next period, and what does it rest on?'],
        [],
      ),
      agree(
        'approvals',
        'Approvals',
        'Someone approves, refuses or says who approves.',
        ['Who has to approve this, and by when?'],
        [],
      ),
      agree(
        'owners',
        'Owners and dates',
        'Each correction or action has a person and a date.',
        ['Who takes that, and by when?'],
        [],
      ),
      say('position', 'Our position', 'The user states the proposal with a figure and a reason.'),
      nice(
        agree(
          'one-off',
          'One-off items',
          'Which part of a gap is one-off, and its size, is said.',
          ['Which part of that is one-off?'],
        ),
      ),
    ]),
    closingGoalIds: ['approvals', 'owners'],
    wrapUpCues: COMMON_CUES,
    playbook: `Steer towards exact figures with their period, unit and cause. Never compute or correct a number: only note what was said and what is missing.
- One number alone is partial: ask for the comparison and the period.
- When two figures for the same thing differ, ask which one is right.
- Put the largest unexplained gap first.`,
    questionStyle: 'Exact and calm: ask for the base, the period, the cause or the owner.',
    triggers: 'A figure is mentioned that the documents hold: show the right figure and its line.',
  },
  {
    id: 'built-in:general',
    scope: 'built-in',
    version: 3,
    name: 'General',
    meetingType: 'general',
    mode: 'lead',
    goal: 'Reach a clear outcome with agreed next steps',
    plannedMinutes: 30,
    stages: stages(['Opening', 'Questions', 'Answers', 'Closing'], [0.1, 0.55, 0.85]),
    goals: goals([
      learn(
        'purpose',
        'What they want from this',
        'They say what they want to leave the meeting with.',
        ['What would make this meeting a success for you?'],
        [],
      ),
      learn(
        'situation',
        'The current situation',
        'They give a concrete fact about today or what was tried.',
        ['Where do things stand today?'],
      ),
      learn(
        'concerns',
        'Concerns or blockers',
        'They name a worry or an obstacle, or say there is none.',
        ['What could get in the way?'],
      ),
      agree(
        'next-steps',
        'Next steps with owners',
        'An action has a person and a time.',
        ['Who does what next, and by when?'],
        [],
      ),
      nice(
        agree(
          'decisions',
          'Decisions',
          'A decision is stated, or it is said who decides.',
          ['What do we want to decide today?'],
          [],
        ),
      ),
    ]),
    closingGoalIds: ['next-steps', 'decisions'],
    wrapUpCues: COMMON_CUES,
    playbook: `Steer towards a clear outcome: what both sides want, what stands in the way, and who does what next.
- A topic without a wish is partial.
- Explore a fresh concern before moving on.
- In the closing stage put the next steps first.`,
    questionStyle: 'Short and open, starting from the last thing they said.',
    triggers: 'They ask something the documents answer, or doubt a point.',
  },
];

/**
 * The built-in playbook of a kind of meeting.
 *
 * @param meetingType The kind of meeting.
 * @returns Its playbook.
 * Called from: ./compassGoals.ts, apps/web/src/features/compass/setup/draft.ts, apps/web/src/server/compass/*; tests
 */
export function builtInTemplate(meetingType: MeetingType): CompassTemplate {
  return BUILT_IN_COMPASS_TEMPLATES.find((template) => template.meetingType === meetingType)!;
}
