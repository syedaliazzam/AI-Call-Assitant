/**
 * Tests for apps/web/src/features/live/overlay/ModelChoice.tsx and its use in ControlBar.tsx and
 * LiveMenu.tsx (ADR-0094): the two choices with the current one checked; Smart disabled (aria-disabled,
 * so its tooltip still opens) when an admin has turned it off; the toast's words; bar 1's chip next to
 * Auto answer with the model's name, only when the live page says its model; and the ⋮ menu's Model row.
 * ADR-0095: the third choice, Fastest (Groq), disabled until the live page says Groq may be used. ADR-0123: no
 * Voice toggle on bar 1 or Voice switch in the ⋮ menu any more. 17 Nov 2026: the menu's Model entry is one row (choices open in
 * place) and Zoom, Theme, Opacity and Answer text size are in the Display sheet, so the menu fits a laptop.
 * Clicks, the popover, the toast and the fit rules are covered in tests/integration/live.spec.ts and
 * answers.spec.ts. ADR-0163: the retired GPT models in no list; the Gemini rows only with moreModels. ADR-0191,
 * ADR-0192: the GPT live choices for every account, listed only while the live page says gptAllowed.
 * ADR-0121: Groq is hidden: no row in any list, whatever its switch, and a call still set to it is named Claude Haiku.
 * ADR-0195: the GPT live models only while gptAllowed (GPT-6 Luna Recommended, its chip ✦ the normal colour), Claude
 * Haiku only without it; Claude Sonnet in no list.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CompactState } from '@/core/live/liveChannel';

vi.mock('@/platform', () => ({
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
  }),
  // ADR-0120 §4: the recording warning asks whether this is a Mac (useIsMac); here it is not.
  isMacComputer: () => false,
}));
const {
  ModelOptions,
  modelOf,
  modelOff,
  modelSwitchToast,
  modelName,
  modelRefusedToast,
  SMART_OFF_TIP,
} = await import('@/features/live/overlay/ModelChoice');
const { ControlBar } = await import('@/features/live/overlay/ControlBar');
const { LiveMenu } = await import('@/features/live/overlay/LiveMenu');
const { DisplaySheet } = await import('@/features/live/overlay/DisplaySheet');

/** A call's overlay state, on the fast model. */
const STATE: CompactState = {
  audio: { you: true, them: true },
  chips: [],
  answer: null,
  index: -1,
  total: 0,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
  autoAnswer: false,
  model: 'fast',
  smartAllowed: true,
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
};

/**
 * Bar 1 as HTML.
 *
 * @param state   The overlay state.
 * @param withChip True to give the bar its model chip handler.
 * @returns The markup.
 */
function bar(state: CompactState, withChip = true): string {
  return renderToString(
    <ControlBar
      state={state}
      onCommand={() => undefined}
      mac={false}
      collapsed={false}
      onCollapse={() => undefined}
      menuOpen={false}
      onMenu={() => undefined}
      deviceList={null}
      onDeviceList={() => undefined}
      menuButton={{ current: null }}
      {...(withChip ? { onModel: () => undefined, modelOpen: false } : {})}
    />,
  );
}

/**
 * The ⋮ menu as HTML.
 *
 * @param state The overlay state.
 * @returns The markup.
 */
function menu(state: CompactState): string {
  return renderToString(
    <LiveMenu
      state={state}
      onCommand={() => undefined}
      protection={{ supported: true, on: true }}
      onDisplay={() => undefined}
      opacity={0.9}
      onOpacity={() => undefined}
      onCallWindow={() => undefined}
      onPreferences={() => undefined}
      onModel={() => undefined}
    />,
  );
}

describe('the model choice (ADR-0094)', () => {
  it('names each model by its short name (ADR-0102)', () => {
    expect(modelName('fast')).toBe('Haiku');
    expect(modelName('smart')).toBe('Sonnet');
    // ADR-0121: Groq is hidden, so a call still set to it is named Claude Haiku.
    expect(modelName('groq')).toBe('Haiku');
  });

  it('says what the switch means in its toast', () => {
    expect(modelSwitchToast('smart')).toBe('Claude Sonnet on');
    expect(modelSwitchToast('fast')).toBe('Claude Haiku on');
    expect(modelSwitchToast('groq')).toBe('Claude Haiku on');
  });

  it('offers no choice when the live page does not say its model (an older live page)', () => {
    expect(modelOf(null)).toBeNull();
    const { model: _model, ...older } = STATE;
    expect(modelOf(older)).toBeNull();
    expect(modelOf(STATE)).toEqual({
      model: 'fast',
      smartAllowed: true,
      groqAllowed: false,
      geminiAllowed: false,
      gptAllowed: false,
      moreModels: false,
    });
    expect(modelOf({ ...STATE, smartAllowed: false, groqAllowed: true })).toEqual({
      model: 'fast',
      smartAllowed: false,
      groqAllowed: true,
      geminiAllowed: false,
      gptAllowed: false,
      moreModels: false,
    });
  });

  it('checks the current model', () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="gpt-5.6-sol"
        smartAllowed
        groqAllowed
        gptAllowed
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toMatch(/aria-checked="false"[^>]*data-model="gpt-6-luna"/);
    expect(html).toMatch(/aria-checked="true"[^>]*data-model="gpt-5\.6-sol"/);
    expect(html).not.toContain('data-model="groq"');
    expect(html).not.toContain('aria-disabled');
  });

  it('ADR-0121: offers no Groq row, whatever its switch says', () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="fast"
        smartAllowed
        groqAllowed={false}
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).not.toContain('data-model="groq"');
    expect(html).not.toMatch(/aria-disabled="true"[^>]*data-model="smart"/);
    expect(modelOff('groq', { smartAllowed: true, groqAllowed: false })).toBe(true);
    expect(modelOff('groq', { smartAllowed: true, groqAllowed: true })).toBe(true);
    expect(modelOff('fast', { smartAllowed: false, groqAllowed: false })).toBe(false);
  });

  it('ADR-0195: lists no Claude Sonnet row, whatever its switch, and keeps the admin words for a choice that is off', () => {
    for (const smartAllowed of [true, false]) {
      for (const gptAllowed of [true, false]) {
        const html = renderToString(
          <ModelOptions
            label="Model"
            model="fast"
            smartAllowed={smartAllowed}
            groqAllowed
            gptAllowed={gptAllowed}
            onSelect={() => undefined}
            onClose={() => undefined}
          />,
        );
        expect(html).not.toContain('data-model="smart"');
        expect(html).not.toContain('aria-disabled');
      }
    }
    expect(SMART_OFF_TIP).toBe('Turned off by your admin');
  });
});

describe('bar 1 and the ⋮ menu (ADR-0094)', () => {
  it('puts the model chip right after Auto answer, with its name and tooltip', () => {
    const html = bar(STATE);
    const auto = html.indexOf('aria-label="Auto answer"');
    const chip = html.indexOf('aria-label="Model: Haiku"');
    expect(auto).toBeGreaterThan(-1);
    expect(chip).toBeGreaterThan(auto);
    expect(html).toContain('data-tip="Model: Claude Haiku"');
    // ADR-0195: the default GPT model, as the live page shows it once the server has the GPT key.
    const luna = bar({ ...STATE, model: 'gpt-6-luna', gptAllowed: true });
    expect(luna).toContain('aria-label="Model: Luna"');
    expect(luna).toContain('data-tip="Model: GPT-6 Luna (Recommended)"');
  });

  it('puts the chip in the part of the bar that gives way, never among the pinned controls', () => {
    const html = bar(STATE);
    const giving = html.indexOf('data-fit-step');
    const chip = html.indexOf('aria-label="Model: Haiku"');
    const pinnedRight = html.indexOf('aria-label="Overlay menu"');
    expect(chip).toBeGreaterThan(giving);
    expect(chip).toBeLessThan(pinnedRight);
    expect(html.indexOf('aria-label="Transcript"')).toBeLessThan(giving);
  });

  it('has no chip without a model from the live page, or without a handler', () => {
    const { model: _model, ...older } = STATE;
    expect(bar(older)).not.toContain('aria-label="Model:');
    expect(bar(STATE, false)).not.toContain('aria-label="Model:');
  });

  it('has a one-row Model entry in the ⋮ menu, before Auto answer, naming the model in use', () => {
    const html = menu(STATE);
    expect(html).toContain('aria-label="Model: Claude Haiku"');
    expect(html.indexOf('data-menu-row="model"')).toBeLessThan(html.indexOf('Auto answer'));
    // Shut until clicked, so the menu stays one complete card (its choices open in place).
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-label="Model: Claude Haiku"/);
    expect(html).not.toContain('aria-label="Answer model"');
    // ADR-0121: a call still set to the hidden Groq is named Claude Haiku.
    expect(menu({ ...STATE, model: 'groq', groqAllowed: true })).toContain(
      'aria-label="Model: Claude Haiku"',
    );
    const { model: _model, ...older } = STATE;
    expect(menu(older)).not.toContain('data-menu-row="model"');
  });

  it('keeps Opacity in the root menu and Theme and text size in Display; no Zoom anywhere (ADR-0198)', () => {
    const html = menu(STATE);
    expect(html).toContain('Display');
    expect(html).toContain('Opacity');
    for (const moved of ['Zoom', 'Answer text size', 'aria-label="Theme"']) {
      expect(html).not.toContain(moved);
    }
    const sheet = renderToString(
      <DisplaySheet theme="dark" fontScale={1} onBack={() => undefined} />,
    );
    for (const row of ['Back', 'aria-label="Theme"', 'Answer text size']) {
      expect(sheet).toContain(row);
    }
    expect(sheet).not.toContain('Zoom');
    expect(sheet).not.toContain('Opacity');
  });
});

describe('No Voice control any more (ADR-0123 removes ADR-0095 Voice mode from the overlay)', () => {
  it('has no Voice toggle on bar 1 and no Voice switch in the ⋮ menu, even if a state still says Voice mode', () => {
    expect(bar({ ...STATE, voiceMode: 'off' })).not.toContain('data-voice-mode');
    expect(bar({ ...STATE, voiceMode: 'listening' })).not.toContain('Voice');
    expect(menu({ ...STATE, voiceMode: 'listening' })).not.toContain('>Voice<');
  });
});

describe('ADR-0099: the new-models rollout in the overlay', () => {
  it("lists the rollout's three choices in order, with their tags, and disables a provider that is off", () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="gemini-lite"
        smartAllowed
        groqAllowed
        geminiAllowed={false}
        moreModels
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    // ADR-0195: without the GPT key, the rollout sees Gemini, then Claude Haiku only.
    const order = ['Gemini 3.5 Flash Lite', 'Claude Haiku'].map((label) => html.indexOf(label));
    expect(html).not.toContain('Claude Sonnet');
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // ADR-0121: Groq is hidden.
    expect(html).not.toContain('Groq');
    expect(html).toMatch(/aria-disabled="true" data-model="gemini-lite"/);
    expect(html).not.toMatch(/aria-disabled="true" data-model="fast"/);
    // ADR-0163: the retired GPT-5.6 Luna and Terra stay out.
    expect(html).not.toContain('GPT-5.6 Luna');
    expect(html).not.toContain('GPT-5.6 Terra');
    // ADR-0192: the GPT live choices are left out while the server has not allowed them.
    expect(html).not.toContain('GPT');
    // ADR-0104: Gemini 3.6 Flash is retired.
    expect(html).not.toContain('Gemini 3.6 Flash');
  });

  it('ADR-0195: lists the GPT live choices after Gemini, enabled, and no Claude row, when the server allows them', () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="fast"
        smartAllowed
        groqAllowed
        geminiAllowed={false}
        gptAllowed
        moreModels
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html.indexOf('GPT-6 Luna')).toBeGreaterThan(html.indexOf('Gemini 3.5 Flash Lite'));
    expect(html).not.toContain('Claude');
    expect(html).not.toMatch(/aria-disabled="true" data-model="gpt-6-luna"/);
    expect(html).toMatch(/aria-disabled="true" data-model="gemini-lite"/);
  });

  it('ADR-0195: lists only the GPT live choices for an account outside the Gemini rollout, Luna Recommended', () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="fast"
        smartAllowed
        groqAllowed
        gptAllowed
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    const order = ['GPT-6 Luna (Recommended)', 'GPT-5.6 Sol', 'GPT-6.1 Sol'].map((label) =>
      html.indexOf(label),
    );
    expect(html).not.toContain('Claude');
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain('Gemini');
    expect(html).not.toContain('aria-disabled');
  });

  it('ADR-0195: shows everyone else Claude Haiku only without the GPT key', () => {
    const html = renderToString(
      <ModelOptions
        label="Model"
        model="fast"
        smartAllowed
        groqAllowed
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
    const order = ['Claude Haiku'].map((label) => html.indexOf(label));
    expect(html).not.toContain('Claude Sonnet');
    expect(html).not.toContain('Recommended');
    expect(html).not.toContain('GPT');
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain('Gemini');
    expect(html).not.toContain('Groq');
    expect(html).not.toContain('aria-disabled');
  });

  it('names the new models in its toasts and on the chip', () => {
    expect(modelSwitchToast('gemini-lite')).toBe('Gemini 3.5 Flash Lite on');
    expect(modelRefusedToast('gemini-lite')).toBe(
      'Gemini 3.5 Flash Lite is turned off by your admin',
    );
    expect(modelName('gemini-lite')).toBe('Flash Lite');
    // ADR-0163: a call still set to a retired GPT model is named Claude Haiku.
    expect(modelName('gpt-luna')).toBe('Haiku');
  });
});

describe('ADR-0130: the model chip is as bright as the other bar buttons', () => {
  /**
   * The chip's ✦ span, from the rendered chip.
   * @param html The chip's HTML.
   * @returns The span's opening tag.
   */
  const iconTag = (html: string): string =>
    /<span[^>]*data-model-icon="[^"]*"[^>]*>/.exec(html)?.[0] ?? '';

  it('draws the default model ✦ in the normal text colour, never muted (ADR-0195: GPT-6 Luna too)', async () => {
    const { ModelChip } = await import('@/features/live/overlay/ModelChoice');
    for (const [word, model] of [
      [false, 'fast'],
      [true, 'fast'],
      [true, 'gpt-6-luna'],
    ] as const) {
      const html = renderToString(
        <ModelChip
          model={model}
          word={word}
          open={false}
          disabled={false}
          onToggle={() => undefined}
        />,
      );
      expect(iconTag(html)).toContain('data-model-icon="normal"');
      expect(iconTag(html)).toContain('text-ui-text');
      expect(html).not.toContain('text-ui-muted');
      // Only `ended` dims the chip, with the bar's shared disabled style.
      expect(html).not.toContain('disabled=""');
    }
  });

  it('still marks another model with the accent ✦ and ring', async () => {
    const { ModelChip } = await import('@/features/live/overlay/ModelChoice');
    const html = renderToString(
      <ModelChip
        model="smart"
        word={false}
        open={false}
        disabled={false}
        onToggle={() => undefined}
      />,
    );
    expect(iconTag(html)).toContain('text-ui-accent');
    expect(html).toContain('ring-ui-accent-fill');
  });
});
