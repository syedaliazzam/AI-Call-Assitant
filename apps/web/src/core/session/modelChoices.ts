/**
 * File: apps/web/src/core/session/modelChoices.ts
 * Purpose: The answer-model choices as a person reads them, in one place, so the session wizard's AI
 *          preferences, Settings, the review and the overlay's chip and ⋮ Model row say the same thing. One list
 *          in the developer's order (ADR-0099): Gemini 3.5 Flash Lite, Claude Haiku (Recommended), Claude Sonnet
 *          (ADR-0104: Gemini 3.6 Flash retired, and "Recommended" moved to Claude Haiku; ADR-0121: Groq hidden;
 *          ADR-0163: the GPT models retired). Every account sees it; the Gemini row only the accounts
 *          in the Gemini rollout (KITE_ANSWER_MODELS_USERS). Also which choices are off for this account (an
 *          admin's switch, no server key). ADR-0191: the GPT live choices after Claude Sonnet; ADR-0192: in every
 *          account's list while the server has their key (and left out of every list without it). ADR-0195: the
 *          GPT live models are the only live-answer choices while the server has their key (GPT-6 Luna
 *          Recommended, the default); without it, Claude Haiku only. A saved choice the list does not offer is
 *          read as the default (chosenModel()). ADR-0204: the open models after the GPT models, only the ones the
 *          server names for this account.
 * Used by: src/features/session-setup/labels.ts, src/features/session-setup/PreferencesStep.tsx,
 *          src/features/settings/Settings.tsx, src/features/review/SessionReview.tsx,
 *          src/features/live/overlay/ModelChoice.tsx, src/features/live/LiveAnswers.tsx
 * Depends on: @kite/shared (AnswerModel, providerOf, liveAnswerModel), ./modelAccess.ts (AnswerModelAccess)
 * Architecture: docs/decisions/ADR-0099-gemini-and-openai-answer-models.md;
 *               docs/decisions/ADR-0195-gpt-live-models-only.md;
 *               docs/decisions/ADR-0163-gpt-retired-from-the-call-assistant.md;
 *               docs/decisions/ADR-0104-gemini-flash-lite-stays-in-rollout.md; ADR-0094; ADR-0095
 *
 * No React here (core/): plain data and pure functions.
 */
import {
  isHiddenModel,
  isOpenLiveModel,
  isRetiredModel,
  liveAnswerModel,
  providerOf,
  type AnswerModel,
  type OpenLiveModel,
} from '@kite/shared';
import type { AnswerModelAccess } from './modelAccess';

/** One model choice. */
export interface ModelChoiceEntry {
  /** The stored value. */
  value: AnswerModel;
  /** Its short name, on the overlay's model chip ("Haiku", "Flash Lite"). */
  name: string;
  /** Its name in lists ("Claude Haiku", "Claude Sonnet"). */
  title: string;
  /** What it is like, at the end of a wizard row ("Recommended"), or '' for nothing. */
  tag: string;
  /** Its row in the overlay's lists: the title, with the tag in brackets. */
  label: string;
}

/**
 * Builds one rollout entry: its overlay row is the title with the tag in brackets.
 *
 * @param value The stored value.
 * @param name  The chip's short name.
 * @param title The list name.
 * @param tag   What it is like, or ''.
 * @returns The entry.
 * Called from: ROLLOUT_MODEL_CHOICES
 */
function entry(value: AnswerModel, name: string, title: string, tag = ''): ModelChoiceEntry {
  return { value, name, title, tag, label: tag ? `${title} (${tag})` : title };
}

/**
 * ADR-0099: every choice, in the developer's order and words (ADR-0102: the Gemini rows only for the accounts in
 * the Gemini rollout; see STANDARD_MODEL_CHOICES). ADR-0104: Gemini 3.6 Flash, and ADR-0163: the GPT models, are
 * retired and not listed (a session still set to one is named and answered as Claude Haiku); "Recommended" is on Claude Haiku, the default, which the
 * 18 Nov 2026 measurement found quickest, cheapest and best-scoring (it was on Gemini 3.5 Flash Lite, the
 * candidate measured). ADR-0195: this is now the table that names every model (the chip, the review, the latency
 * page); the lists come from modelChoices(). "Recommended" is on GPT-6 Luna, the default (16 Dec 2026), and
 * Claude Sonnet is in no list.
 */
export const ROLLOUT_MODEL_CHOICES: readonly ModelChoiceEntry[] = [
  entry('gemini-lite', 'Flash Lite', 'Gemini 3.5 Flash Lite'),
  entry('fast', 'Haiku', 'Claude Haiku'),
  entry('smart', 'Sonnet', 'Claude Sonnet'),
  // ADR-0191: the GPT live choices; ADR-0192: every account, while the server has their key (modelChoices()).
  // ADR-0195: GPT-6.1 Sol added (reasoning 'low', the lowest it takes).
  entry('gpt-6-luna', 'Luna', 'GPT-6 Luna', 'Recommended'),
  entry('gpt-5.6-sol', '5.6 Sol', 'GPT-5.6 Sol'),
  entry('gpt-6.1-sol', '6.1 Sol', 'GPT-6.1 Sol'),
  // ADR-0204: the open models, only for an account the server names them for (modelChoices()).
  entry('kimi-k3.1-pro', 'Kimi', 'Kimi K3.1 Pro'),
  entry('deepseek-v4.1-flash', 'DeepSeek', 'DeepSeek V4.1 Flash'),
  entry('qwen4-35b', 'Qwen', 'Qwen4 35B'),
  // ADR-0121: Groq ("Groq (Fastest)") is hidden (HIDDEN_ANSWER_MODELS): no row, so no list offers it; a session
  // still set to it is named and answered as Claude Haiku until it is moved (retireModels.ts).
];

/**
 * Finds one entry of the table.
 *
 * @param value The stored value.
 * @returns Its entry.
 * Called from: the lists below
 */
function choiceOf(value: AnswerModel): ModelChoiceEntry {
  return ROLLOUT_MODEL_CHOICES.find((choice) => choice.value === value)!;
}

/** Claude Haiku's entry: the name of any value not in the table. */
const HAIKU_CHOICE: ModelChoiceEntry = choiceOf('fast');

/** ADR-0102: the Gemini rows, only for an account in the Gemini rollout. */
const GEMINI_CHOICES: readonly ModelChoiceEntry[] = ROLLOUT_MODEL_CHOICES.filter(
  (choice) => providerOf(choice.value) === 'gemini',
);

/** ADR-0195: the live-answer choices while the server has the GPT key: the GPT live models only. */
export const GPT_LIVE_CHOICES: readonly ModelChoiceEntry[] = ROLLOUT_MODEL_CHOICES.filter(
  (choice) => providerOf(choice.value) === 'openai',
);

/** ADR-0195: the choice without the GPT key: Claude Haiku only. */
export const NO_GPT_CHOICES: readonly ModelChoiceEntry[] = [HAIKU_CHOICE];

/**
 * The list this account sees (ADR-0195).
 *
 * @param moreModels True for an account in the Gemini rollout (ModelAccessResponse.moreModels): the Gemini row
 *                   comes first.
 * @param gptLive    True when the server has the GPT live models' key (ModelAccessResponse.gptLive): the GPT
 *                   models; false (also until the server has answered): Claude Haiku only.
 * @param openModels ADR-0204: the open models this account may choose (ModelAccessResponse.openModels), shown last.
 * @returns The list.
 * Called from: PreferencesStep.tsx, Settings.tsx, ModelChoice.tsx (through labels.ts for the first two)
 */
export function modelChoices(
  moreModels: boolean,
  gptLive = false,
  openModels: readonly OpenLiveModel[] = [],
): readonly ModelChoiceEntry[] {
  const live = gptLive ? GPT_LIVE_CHOICES : NO_GPT_CHOICES;
  const listed = moreModels ? [...GEMINI_CHOICES, ...live] : live;
  return openModels.length > 0 ? [...listed, ...openModels.map(choiceOf)] : listed;
}

/**
 * ADR-0195: the model a saved choice stands for, read when it is shown or sent (nothing stored changes): an
 * offered GPT model, or the rollout's Gemini model, stays itself; anything else is GPT-6 Luna while the server
 * has the GPT key, Claude Haiku without it. The server makes the same choice on every answer (allowedModel()).
 *
 * @param saved  The stored model.
 * @param access What the server said (only openai, gemini and openModels are read).
 * @returns The model shown as chosen.
 * Called from: LiveAnswers.tsx, PreferencesStep.tsx, Settings.tsx; tests
 */
export function chosenModel(
  saved: AnswerModel,
  access: Pick<AnswerModelAccess, 'openai' | 'gemini' | 'openModels'>,
): AnswerModel {
  return liveAnswerModel(saved, {
    openai: access.openai,
    gemini: access.gemini,
    open: access.openModels,
  });
}

/**
 * One model's entry, named the same for every account (ADR-0102), so a session set to a Gemini model keeps its
 * name even where the Gemini rows are not shown.
 *
 * @param model The model.
 * @returns Its entry (Claude Haiku's for an unknown value).
 * Called from: ModelChoice.tsx (chip, toasts), SessionReview.tsx, LiveMenu.tsx; tests
 */
export function modelEntry(model: AnswerModel): ModelChoiceEntry {
  return ROLLOUT_MODEL_CHOICES.find((choice) => choice.value === model) ?? HAIKU_CHOICE;
}

/**
 * Whether a choice is off for this account: Smart or a provider turned off by an admin, or (Groq, Gemini)
 * not configured on the server; for Gemini also outside the rollout (ADR-0102); ADR-0104: always for a
 * retired model. The server enforces
 * every one of these on each answer anyway; this only shows it.
 *
 * @param model  The choice.
 * @param access What the server said (core/session/modelAccess.ts).
 * @returns True when it is shown disabled.
 * Called from: PreferencesStep.tsx, LiveAnswers.tsx, ModelChoice.tsx; tests
 */
export function modelOff(model: AnswerModel, access: AnswerModelAccess): boolean {
  const provider = providerOf(model);
  // ADR-0121: a hidden model (Groq) is off like a retired one.
  if (isRetiredModel(model) || isHiddenModel(model)) return true;
  if (model === 'smart') return !access.smart;
  if (provider === 'groq') return !access.groq;
  if (provider === 'gemini') return !access.gemini;
  // ADR-0191: the GPT live choices (the retired GPT ids returned above).
  if (provider === 'openai') return !access.openai;
  // ADR-0204: an open model the server does not name for this account.
  if (isOpenLiveModel(model)) return !access.openModels?.includes(model);
  return false;
}
