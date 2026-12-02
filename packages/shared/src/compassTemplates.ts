/**
 * File: packages/shared/src/compassTemplates.ts
 * Purpose: The six built-in Compass templates (one per kind of meeting): the suggested goal, the goals of both
 *          kinds (what to learn, what to say) and the playbook the model reads. They work before the company's
 *          own templates exist (the compass_templates table, migration 0012).
 * Used by: apps/web/src/features/compass/setup/*, apps/web/src/server/compass/*, apps/web/src/features/admin/compass/*
 * Depends on: ./compass.ts (types and limits)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 *
 * Generic, invented content only: the repository is public.
 */
import type { CompassGoal, CompassGoalKind, CompassTemplate, MeetingType } from './compass';

/**
 * Builds one kind's goals, first the most important.
 *
 * @param kind The kind of goal.
 * @param rows Each goal: its id, label, description and signals.
 * @returns The goals.
 * Called from: BUILT_IN_COMPASS_TEMPLATES
 */
function goals(
  kind: CompassGoalKind,
  rows: readonly (readonly [string, string, string, readonly string[]])[],
): CompassGoal[] {
  return rows.map(([id, label, description, signals], priority) => ({
    id,
    label,
    kind,
    description,
    signals: [...signals],
    priority,
  }));
}

/** The built-in templates, in the order the lists show them. */
export const BUILT_IN_COMPASS_TEMPLATES: readonly CompassTemplate[] = [
  {
    id: 'built-in:sales',
    scope: 'built-in',
    version: 1,
    name: 'Sales discovery',
    meetingType: 'sales',
    goal: 'Understand their problem and buying process, and agree a next step',
    plannedMinutes: 30,
    goals: [
      ...goals('learn', [
        [
          'problem',
          'The problem they want solved',
          'What hurts today, how often, and what it costs them.',
          ['a concrete example', 'a number, such as hours or money lost'],
        ],
        [
          'budget',
          'Budget range',
          'An amount or range they can spend, or how spending is approved.',
          ['an amount or range', 'a named budget holder'],
        ],
        [
          'decision',
          'Who decides, and how',
          'The people involved and the steps before a yes.',
          ['a person or role who signs', 'a step such as a legal or security review'],
        ],
        [
          'timeline',
          'When they need it',
          'A date or event that sets the deadline.',
          ['a date, month or quarter', 'an event that forces it'],
        ],
      ]),
      ...goals('say', [
        [
          'value',
          'How we solve that problem',
          'One clear link from their problem to what we do.',
          ['their own words for the problem, answered'],
        ],
        [
          'next-step',
          'A concrete next step',
          'A dated action with an owner on each side.',
          ['a date and time', 'who does what'],
        ],
      ]),
    ],
    playbook: `Steer towards a clear picture of need, money, people and time, and a dated next step.
- Problem: achieved only when they describe a real situation and its cost. A wish ("we want something better") is partial.
- Budget: achieved with an amount, a range or a clear approval limit. "It depends" is partial. Never ask for it before the problem is clear; ask through value ("What would fixing that be worth this year?").
- Decision: achieved when a person or role and at least one step are named. Ask "Who else would want to see this before you go ahead?".
- Timeline: achieved with a date or an event. Ask "What happens if this is not in place by then?".
- Value point: made when the user ties the offer to the problem in the other person's words.
- Next step: achieved when a date or a named action is agreed, not "let's talk again".
Good questions are short, open and pick up the other person's last point. One question at a time. Prefer depth on a fresh answer over jumping to the next goal. When they raise a concern, suggest exploring it before moving on. In the last fifth of the time, put the next step first.`,
  },
  {
    id: 'built-in:technical',
    scope: 'built-in',
    version: 1,
    name: 'Technical review',
    meetingType: 'technical',
    goal: 'Agree what is being built, its constraints and the open risks',
    plannedMinutes: 45,
    goals: [
      ...goals('learn', [
        [
          'requirements',
          'What it must do',
          'The main functions and who uses them.',
          ['a user and an action', 'what is out of scope'],
        ],
        [
          'scale',
          'Load and data size',
          'Numbers for users, requests, data or growth.',
          ['a number per second or day', 'a data size'],
        ],
        [
          'constraints',
          'Constraints and integrations',
          'Systems, rules or technology it has to fit.',
          ['a named system or standard', 'a security or compliance rule'],
        ],
        [
          'risks',
          'Known risks and unknowns',
          'What could go wrong or is not decided.',
          ['an open question', 'a past failure'],
        ],
      ]),
      ...goals('say', [
        [
          'approach',
          'Our proposed approach',
          'The main design choice and one reason for it.',
          ['a choice and its trade-off'],
        ],
        [
          'actions',
          'Decisions and owners',
          'What was decided and who does what next.',
          ['an owner and a date'],
        ],
      ]),
    ],
    playbook: `Steer towards facts that change the design: numbers, constraints, risks and decisions.
- Requirements: achieved when the main user actions and one thing out of scope are clear. A feature list without users is partial.
- Scale: achieved with at least one number. "A lot" is partial: ask "Roughly how many per day, and at the peak?".
- Constraints: achieved when named systems or rules are given. Ask what it must connect to, and what it must never do.
- Risks: achieved when a concrete risk or open decision is named with its effect. Ask "What went wrong the last time you tried this?".
- Approach: made when the user states a choice with its trade-off.
- Decisions and owners: achieved when at least one decision has a person and a time.
Good questions are precise and neutral: ask for a number, an example or a limit. Follow a vague word ("fast", "secure", "real time") with what it means in practice. Do not suggest solutions; help the user find what is still unknown. Warn when the talk stays on one detail while scale or constraints are still missing.`,
  },
  {
    id: 'built-in:finance',
    scope: 'built-in',
    version: 1,
    name: 'Finance review',
    meetingType: 'finance',
    goal: 'Agree the numbers, what drives them and what happens next',
    plannedMinutes: 45,
    goals: [
      ...goals('learn', [
        [
          'figures',
          'The figures against plan',
          'Actual numbers, the plan and the period.',
          ['two numbers and a period', 'a percentage with its base'],
        ],
        [
          'drivers',
          'What drives the difference',
          'The causes behind the largest gap.',
          ['a cause with its size', 'one-off or repeating'],
        ],
        [
          'forecast',
          'The forecast and its assumptions',
          'What they expect next and what it rests on.',
          ['a future number', 'an assumption'],
        ],
        [
          'risks',
          'Cash, cost and approval risks',
          'What could change the numbers or block approval.',
          ['a due date or limit', 'a person who approves'],
        ],
      ]),
      ...goals('say', [
        [
          'position',
          'Our position and its reason',
          'What we propose, with one reason in numbers.',
          ['a figure and why'],
        ],
        [
          'actions',
          'Actions, owners and dates',
          'Who corrects what, by when.',
          ['an owner and a date'],
        ],
      ]),
    ],
    playbook: `Steer towards exact figures with their period, unit and cause. Never compute or correct a number: only note what was said and what is missing.
- Figures: achieved when an actual figure, its plan or comparison and the period are said. One number alone is partial.
- Drivers: achieved when the largest gap has a named cause and a size. "Costs went up" is partial.
- Forecast: achieved with a future figure and at least one assumption.
- Risks: achieved when a limit, due date or approver is named.
- Position: made when the user states a proposal with a figure.
- Actions: achieved when an action has an owner and a date.
Good questions ask for the base ("Is that against plan or last year?"), the period ("Is that the month or the quarter?"), the cause ("Which part of that is one-off?") and the effect. Suggest separating fact from estimate when the two are mixed. When two figures for the same thing differ, suggest asking which one is right. Warn when the talk stays on small items while the largest gap is unexplained.`,
  },
  {
    id: 'built-in:interview-candidate',
    scope: 'built-in',
    version: 1,
    name: 'Interview (candidate)',
    meetingType: 'interview-candidate',
    goal: 'Show a strong fit for the role and learn enough to decide',
    plannedMinutes: 45,
    goals: [
      ...goals('say', [
        [
          'relevant-work',
          'My most relevant experience',
          'One project close to the role, with my part in it.',
          ['a project and my own role', 'a result'],
        ],
        [
          'result',
          'A measurable result',
          'A number or clear outcome I was responsible for.',
          ['a number', 'before and after'],
        ],
        [
          'why-role',
          'Why this role',
          'A specific reason tied to the work or team.',
          ['something particular to this role'],
        ],
      ]),
      ...goals('learn', [
        [
          'success',
          'What success looks like',
          'What the person hired should achieve early on.',
          ['a goal for the first months'],
        ],
        [
          'team',
          'The team and how it works',
          'Who I would work with, and how.',
          ['team size or roles', 'a way of working'],
        ],
        [
          'next-steps',
          'Next steps in the process',
          'What comes after this interview, and when.',
          ['a step or a date'],
        ],
      ]),
    ],
    playbook: `The user is being interviewed. Stay out of the way while they answer; keep track of the points they still want to make and the few questions they want to ask at the end.
- Relevant experience: made when the user names a project and what they did themselves. Team-only wording is partial.
- Measurable result: made when a number or a clear before-and-after is said.
- Why this role: made when the reason is specific to this role or company.
- Success, team, next steps: achieved only when the interviewer tells them something concrete.
Order the points not made by how well they fit the question being asked. Suggest questions to the interviewer only near the end, or when the interviewer asks "any questions for us?". Good questions build on what the interviewer said: "You mentioned the move to smaller services: what would the first months look like for this person?". Never suggest questions about pay, holidays or anything already answered. Never put claims in the user's mouth: only their own stated experience counts. One short question at a time.`,
  },
  {
    id: 'built-in:interview-interviewer',
    scope: 'built-in',
    version: 1,
    name: 'Interview (interviewer)',
    meetingType: 'interview-interviewer',
    goal: 'Get evidence for each skill the role needs and leave a fair impression',
    plannedMinutes: 45,
    goals: [
      ...goals('learn', [
        [
          'core-skill',
          'Evidence of the core skill',
          'A real example with their own actions and choices.',
          ['a situation, what they did, the outcome'],
        ],
        [
          'problem-solving',
          'How they solve problems',
          'A hard problem, the options and why they chose one.',
          ['options compared', 'what they would change'],
        ],
        [
          'teamwork',
          'How they work with others',
          'A disagreement or shared piece of work and their part.',
          ['another person and the outcome'],
        ],
        [
          'motivation',
          'Why they want the role',
          'A reason tied to the work, and their availability.',
          ['a specific reason', 'a start date'],
        ],
      ]),
      ...goals('say', [
        [
          'role',
          'The role and the team',
          'What the job is and who they would work with.',
          ['one main responsibility'],
        ],
        [
          'process',
          'What happens next',
          'The next step and when they will hear.',
          ['a step and a date'],
        ],
      ]),
    ],
    playbook: `Steer towards evidence, not opinions. Ask about real past work; compare every candidate on the same goals.
- Core skill: achieved when the candidate gives a situation, their own actions and an outcome. "We did" or a general opinion is partial.
- Problem solving: achieved when they name at least two options or say what they would change.
- Teamwork: achieved with a real situation involving another person and its outcome.
- Motivation: achieved when the reason is specific to this role.
- Role and process: made when the user has described the job and the next step.
Good follow-ups: "What was your own part in that?", "What other options did you look at?", "How did you know it worked?", "What would you do differently?". Ask one open question at a time and let them finish. Never suggest questions about age, family, health, religion, nationality or other protected matters. Warn when one topic takes a long time while a core goal has no evidence. Keep the last minutes for the candidate's questions and the next step.`,
  },
  {
    id: 'built-in:general',
    scope: 'built-in',
    version: 1,
    name: 'General',
    meetingType: 'general',
    goal: 'Reach a clear outcome with agreed next steps',
    plannedMinutes: 30,
    goals: [
      ...goals('learn', [
        [
          'purpose',
          'What they want from this',
          'What the other side hopes to leave with.',
          ['a wanted outcome in their words'],
        ],
        [
          'situation',
          'The current situation',
          'Where things stand and what has been tried.',
          ['a fact about today', 'something tried before'],
        ],
        [
          'concerns',
          'Concerns or blockers',
          'What worries them or stands in the way.',
          ['a named worry or obstacle'],
        ],
      ]),
      ...goals('say', [
        [
          'main-point',
          'Our main point',
          'The one message they should remember.',
          ['the message said plainly'],
        ],
        [
          'next-steps',
          'Next steps with owners',
          'Who does what, by when.',
          ['an owner and a date'],
        ],
      ]),
    ],
    playbook: `Steer towards a clear outcome: what both sides want, what stands in the way, and who does what next.
- Purpose: achieved when the other side says what they want to leave with. A topic without a wish is partial.
- Situation: achieved with at least one concrete fact about today or an earlier attempt.
- Concerns: achieved when a worry or blocker is named, or they clearly say there is none.
- Main point: made when the user has said the message plainly.
- Next steps: achieved when an action has a person and a time.
Good questions are short and open, and start from the last thing the other person said: "You mentioned the delay: what would help most there?". Ask one thing at a time. Explore a fresh concern before moving on. If small talk runs long, suggest a gentle way back to the goal. In the last fifth of the time, put the next steps first.`,
  },
];

/**
 * The built-in template of a kind of meeting.
 *
 * @param meetingType The kind of meeting.
 * @returns Its template.
 * Called from: apps/web/src/features/compass/setup/draft.ts, apps/web/src/server/compass/*; tests
 */
export function builtInTemplate(meetingType: MeetingType): CompassTemplate {
  return BUILT_IN_COMPASS_TEMPLATES.find((template) => template.meetingType === meetingType)!;
}
