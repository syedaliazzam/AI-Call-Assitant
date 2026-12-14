# ADR-0190: Live-answer web search prefers trusted sites (two searches at once)

- **Status:** Accepted (released 14 Dec 2026 by the owner's decision, after the re-check below; see Validation)
- **Date:** 2026-12-14
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.2 (version 4.104.0)
- **Supersedes / superseded by:** none (extends ADR-0188)
- **Releases:** web only. The Windows and Mac apps load the deployed site.

## Context

ADR-0188's search step (fast model, Anthropic's basic web search tool, one search, 3,500 ms deadline) cited AI-news
aggregators and SEO blogs (blog.mean.ceo, buildfastwithai.com, theneuron.ai, aienews.org …). In a production test on
14 Dec 2026, 4 of 20 answers carried a wrong or unconfirmed claim. For example, "Gemini 4 Argon" was given as
Google's newest model in 1 of 4 runs; it is Gemini 4 Neon, from 18 Nov 2026.

First attempt, the same day: a `blocked_domains` list of 12 aggregators, plus an instruction in the search step to
trust the company's own site, then major outlets, then Wikipedia. Gemini became consistent (Neon 4 of 4), but other
long-tail sites took the blocked ones' place, and news and CEO answers still had unconfirmed claims. With one search,
the provider's result list decides what the step can use: an instruction cannot bring in primary sources that are not
in the results, and a block-list (at most 64 sites) cannot cover the long tail.

## Decision

1. **Two searches at once** (`lookUpFreshFacts()` in `server/freshFacts.ts`), each `max_uses` 1, under the same
   deadline, with the same fixed system text and the same sentence (privacy unchanged):
   - **A, trusted:** `allowed_domains` = `SEARCH_ALLOWED_DOMAINS` (`server/searchDomains.ts`): the big AI and tech
     companies' own sites, major news outlets and Wikipedia; 61 sites.
   - **B, open:** `blocked_domains` = `SEARCH_BLOCKED_DOMAINS`, with the source-ranking instruction.
2. **Selection** (`chooseSearch()`): A as soon as it ends with results. When B ends with results first, A still gets
   `FRESH_PREFER_TRUSTED_MS` (500 ms), never past the deadline; then B. When one finds nothing, the other is waited
   for; when neither finds anything, the answer goes on without results (ADR-0188, unchanged). The search not used
   is stopped.
3. **Counting and log:** one looked-up question counts as one search against the 30-a-day cap. The log's `fresh`
   gains `used` ('A', 'B' or 'none') and `a` / `b` (each search's outcome and ms); `searches` is both requests'
   billed searches. No question, query, digest or site in the log.
4. **Notes:** a blocked site is never named; a trusted search names only allowed sites.
5. **A refused second search** (`max_uses_exceeded`, when the model asks for a second search) no longer fails the
   step if the first search returned results (`readSearchDigest()` in `server/claude.ts`).
6. **Label self-talk is dropped whatever its length** (`isSelfTalk()` / `isLabelTalk()` in `server/answer-meta.ts`,
   live answers only, as for ADR-0189). A leading line is dropped when it opens like reasoning ("Hmm", "Wait",
   "Actually", "Okay", "So", "Correcting", "Let me", "I need to", "I should") and names two of the hidden label's
   fields with label grammar ("the type should…", "for should be kite", "source is general", "source docs?", "this
   is a typed question", "I'll use docs"), or names one and ends with "Correcting:". ADR-0189's 100-character limit
   does not apply to it, and such a line is held to its end past `MAX_LEADING_CHARS` (at most 1,200 characters).
   A field named without label grammar ("the source of the delay", "open source docs say", "the type of plan")
   does not count, so an answer that names a type or a source is kept. Ordinary first lines still go out at once
   ("Correcting" joins the openers held to their line's end). Code, screenshot and other modes are unchanged.
7. **Not changed:** the answer contract and prompt files, `FRESH_DEADLINE_MS`, the daily cap, `needsFreshInfo()`.

The API rejects an `allowed_domains` list that names a site Anthropic's crawler may not read. On 14 Dec 2026 it
rejected 21: reuters.com, apnews.com, nytimes.com, wsj.com, ft.com, bbc.com, bbc.co.uk, theguardian.com,
theverge.com, wired.com, arstechnica.com, economist.com, businessinsider.com, marketwatch.com, politico.com,
zdnet.com, latimes.com, usatoday.com, theatlantic.com, newscientist.com and pcmag.com. They are not on the list; a
unit test keeps the main ones out, since one such site would fail every trusted request.

## Consequences

- About twice the search cost per looked-up question (two billed searches, about $0.02 more), with no added wait.
- Questions the trusted sites do not cover (sport, local news) fall back to B.
- The list needs care: a site that later blocks Anthropic's crawler makes every trusted request fail with a 400
  (the step then uses B).

## Validation

Local check, 14 Dec 2026 (`next start`, production database and key), 22 looked-up answers (5 questions × 4, plus 2
Node.js):

- A used in 20 of 22, B in 1, neither in 1 (both searches at the deadline: 1 of 22).
- A's Note sites were all on the allowed list (cnbc.com, fortune.com, finance.yahoo.com, anthropic.com,
  en.wikipedia.org, blog.google, deepmind.google, time.com, techcrunch.com, nodejs.org …).
- Gemini: Neon 4 of 4.
- In questions 1, 2, 4 and 5, 2 of 16 answers had an unconfirmed claim (both CEO answers: "Altman still oversees
  finance, research and consumer hardware").
- First words: 4.0 to 6.4 s locally, the same as before.
- 0 empty answers.
- **Failed:** 3 of 22 answers opened with self-talk about the hidden label line ("Hmm, wait — the type should
  reflect the question… Correcting:"). These lines are longer than ADR-0189's 100-character limit, so they were not
  dropped. None were seen in about 75 searched answers earlier the same day. A likely but unproven cause is that
  results from official sites make the model debate the label's source ("general" or "docs").

Decision 6 was added for this (the guard change). Its re-check is below.

Re-check, 14 Dec 2026 (same set run twice, 44 looked-up answers, `next start`, production database and key):

- Leaks: 1 of 44. One CEO answer opened with "Hmm, I'm not sure of that one." followed by "Let me restate: … Correct
  header:". The first line can be an answer, so it was shown, and lines after a shown line are never checked.
- Lines dropped: 3, all self-talk, with no false drops. Two were label talk caught only by decision 6, one of them
  about 300 characters long.
- Search used: A in 37 of 44, B in 3, neither in 4. All 4 deadline hits (9%) came in the first pass, against 1 of
  22 before. Search time is set by the provider; the guard does not touch the search.
- First words: 3.9 to 5.9 s in the second pass. The first pass ran to 12.6 s: the deadline hits, plus one wait of
  about 9 s before the stream opened. The guard added wait only when it dropped a line, 0.3 to 1.0 s.
- **Failed** on facts at the deadline. An answer with no search results falls back to the model's own knowledge:
  "GPT-5" and "GPT-4o" as OpenAI's latest, and "the Gemini 2.5 series" as Google's latest. One searched Gemini answer
  also named Gemini 4 Live (2 December) as the latest instead of Neon.

Release decision, 14 Dec 2026: the owner released it. The failed criteria were judged to be local network variance
and the deadline fallback that production already has, not a regression from this change. Local deadline hits were 4
of 44, in line with earlier local runs (5 of 70 and 3 of 35), and production had 0 timeouts in about 80 searches. The
3,500 ms deadline, the answer contract and the prompt files stay unchanged. A production check follows the deploy.
