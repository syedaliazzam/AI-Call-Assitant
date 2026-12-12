/**
 * Tests for apps/web/src/server/aiBudget.ts (ADR-0089, ADR-0091): the live answers input-budget facts,
 * with answerBudgetUse() from @kite/shared: the largest request without a global prompt fits the budget,
 * the default-sized prompt does not warn, and a prompt as large as the budget does. ADR-0188: the largest request
 * counts the tail's date line (TODAY_LINE_MAX_CHARS) and the largest web results block (WEB_RESULTS_MAX_CHARS).
 */
import { answerBudgetUse } from '@kite/shared';
import { describe, expect, it, vi } from 'vitest';
import { budgetFacts } from '@/server/aiBudget';

describe('budgetFacts', () => {
  it('counts the global prompt with its heading, and warns only near the budget', () => {
    const facts = budgetFacts();
    expect(facts.baseTokens).toBeGreaterThan(0);
    expect(facts.baseTokens).toBeLessThan(facts.budgetTokens);
    expect(answerBudgetUse({ ...facts, chars: 15_000 + facts.headingChars }).near).toBe(false);
    expect(
      answerBudgetUse({ ...facts, chars: facts.budgetTokens * facts.charsPerToken }).near,
    ).toBe(true);
  });

  it('counts the date line of the tail (ADR-0188)', async () => {
    const base = budgetFacts().baseTokens;
    vi.resetModules();
    vi.doMock('@/server/prompt', async (original) => {
      const real = await original<typeof import('@/server/prompt')>();
      return { ...real, TODAY_LINE_MAX_CHARS: real.TODAY_LINE_MAX_CHARS + 3_000 };
    });
    const { budgetFacts: withLongerDate } = await import('@/server/aiBudget');
    // BUDGET_CHARS_PER_TOKEN is 3: 3,000 more characters are 1,000 more tokens.
    expect(withLongerDate().baseTokens).toBe(base + 1_000);
    vi.doUnmock('@/server/prompt');
  });

  it('counts the largest web results block (ADR-0188)', async () => {
    const base = budgetFacts().baseTokens;
    vi.resetModules();
    vi.doMock('@/server/prompt', async (original) => {
      const real = await original<typeof import('@/server/prompt')>();
      return { ...real, WEB_RESULTS_MAX_CHARS: real.WEB_RESULTS_MAX_CHARS + 3_000 };
    });
    const { budgetFacts: withMoreResults } = await import('@/server/aiBudget');
    expect(withMoreResults().baseTokens).toBe(base + 1_000);
    vi.doUnmock('@/server/prompt');
  });
});
