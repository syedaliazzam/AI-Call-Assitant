/**
 * File: apps/web/src/server/searchDomains.ts
 * Purpose: ADR-0190: the two site lists of the live-answer web search step. SEARCH_ALLOWED_DOMAINS limits the
 *          trusted search (request A: the big AI and tech companies' own sites, major news outlets and wire services,
 *          Wikipedia); SEARCH_BLOCKED_DOMAINS keeps known aggregators out of the open search (request B) and out of
 *          every Note line. Plain host names only (the API rejects a scheme, a port, a wildcard or "www."); each also
 *          covers its subdomains; at most 64 per list (the API's cap).
 * Used by: src/server/claude.ts (searchDigest(), readSearchDigest()); tests
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0190-live-answers-search-source-quality.md
 */
import 'server-only';

/**
 * ADR-0190: the only sites the trusted search (request A) reads: the subject's own site for the questions live
 * answers look up most (AI models, tech companies, software releases), then major news outlets and wire services,
 * then Wikipedia. Not an answer to everything: a question about anything else finds nothing here, and the open
 * search (request B) answers it.
 */
export const SEARCH_ALLOWED_DOMAINS: readonly string[] = [
  // The companies' and projects' own sites.
  'openai.com',
  'anthropic.com',
  'claude.com',
  'blog.google',
  'deepmind.google',
  'ai.google.dev',
  'cloud.google.com',
  'microsoft.com',
  'meta.com',
  'nvidia.com',
  'apple.com',
  'amazon.com',
  'aboutamazon.com',
  'mistral.ai',
  'x.ai',
  'qwen.ai',
  'deepseek.com',
  'nodejs.org',
  'intel.com',
  'amd.com',
  'ibm.com',
  'samsung.com',
  // Wire services and major news outlets.
  'bloomberg.com',
  'cnbc.com',
  'washingtonpost.com',
  'fortune.com',
  'axios.com',
  'semafor.com',
  'cnn.com',
  'nbcnews.com',
  'cbsnews.com',
  'abcnews.go.com',
  'npr.org',
  'time.com',
  'finance.yahoo.com',
  'scientificamerican.com',
  'nature.com',
  // Technology press.
  'techcrunch.com',
  'engadget.com',
  'venturebeat.com',
  'theinformation.com',
  'technologyreview.com',
  'theregister.com',
  'tomshardware.com',
  '9to5mac.com',
  '9to5google.com',
  'androidauthority.com',
  'gizmodo.com',
  'tomsguide.com',
  'geekwire.com',
  'siliconangle.com',
  'infoworld.com',
  // Reference.
  'wikipedia.org',
];

/**
 * ADR-0190: sites the open search (request B) never reads and no Note line names: AI-news aggregators, roundup
 * newsletters, SEO blogs and model-comparison sites that live answers cited on 14 Dec 2026, and that carried wrong
 * or unconfirmed headline facts (an old model as Google's newest, details no primary source had).
 */
export const SEARCH_BLOCKED_DOMAINS: readonly string[] = [
  'mean.ceo',
  'buildfastwithai.com',
  'theneuron.ai',
  'aienews.org',
  'respan.ai',
  'aitoolsreview.co.uk',
  'llmgateway.io',
  'derrick-app.com',
  'layer3labs.io',
  'penchan.co',
  'versionlog.com',
  'thestacksentinel.com',
];

/**
 * ADR-0190: whether a host name is one of `domains` or under one of them.
 *
 * @param host    A host name without "www.".
 * @param domains The list.
 * @returns True when the host is on the list.
 * Called from: isBlockedSite(), isAllowedSite()
 */
function onList(host: string, domains: readonly string[]): boolean {
  const name = host.toLowerCase();
  return domains.some((domain) => name === domain || name.endsWith(`.${domain}`));
}

/**
 * ADR-0190: whether a site is blocked (SEARCH_BLOCKED_DOMAINS, subdomains included).
 *
 * @param host A host name without "www.".
 * @returns True when the site is blocked.
 * Called from: readSearchDigest() in src/server/claude.ts
 */
export function isBlockedSite(host: string): boolean {
  return onList(host, SEARCH_BLOCKED_DOMAINS);
}

/**
 * ADR-0190: whether a site is on the trusted list (SEARCH_ALLOWED_DOMAINS, subdomains included).
 *
 * @param host A host name without "www.".
 * @returns True when the site is trusted.
 * Called from: readSearchDigest() in src/server/claude.ts
 */
export function isAllowedSite(host: string): boolean {
  return onList(host, SEARCH_ALLOWED_DOMAINS);
}
