# Author Q&A

Below are the most frequently asked questions and design trade-offs to review before using ModelPrism. For methodology-focused Q&As such as color spaces and quantization sensitivity, see [Section Q&A in HuePrint Core Principles](/en/principles/hueprint#section-q-a).

## Where does ModelPrism's fingerprint library come from? Are the sources trustworthy?

ModelPrism's closed-source reference library is collected from OpenRouter and Cloudflare AI Gateway, while open-weights models come from OpenRouter, Cloudflare AI Gateway, Alibaba Cloud Bailian, and SiliconFlow.

If you're skeptical about self-hosted open-weights models on OpenRouter, that's completely understandable — some upstream providers forcibly strip certain parameters during collection, and we've done our best to filter out and mitigate those effects.

Wait, are you seriously questioning the closed-source models on OpenRouter and the official models via Cloudflare AI Gateway???

Those are direct official upstreams, come on! Where could anyone even find third-party deployments for GPT-5-series onward or Claude models? We treat those as pure official-endpoint pass-throughs.

## Why did my model fail to match its claimed label? Should I go confront the provider?

Whoa, hold on, slow down!!

First, there's a major caveat to consider: reverse-engineered channels.

In general, models routed through reverse-engineered clients such as AWS Kiro (most commonly seen with Claude) deviate for several reasons:

- **Prompt injection**: Because Kiro is a commercial coding client, it injects massive prepended system prompts — including UI color-scheme and aesthetic instructions. This forcibly shifts the model's answering preferences so its true color fingerprint doesn't come through.
- **Tokenizer anomalies**: Kiro's upstream doesn't return native Anthropic token counts, forcing the proxy to estimate and split counts locally, which triggers ModelPrism's tokenizer-probe alarms.
- **Cryptographic signature mismatches**: Most Kiro-style reverse-engineered gateways don't produce genuine `thinking.signature` payloads and stuff a plain UUID in instead, failing ModelPrism's 1-bit cryptographic verification.

There are plenty of other quirks too, though most cases boil down to the points above.

Templates and billing conventions affect input token counts. Extra input alone cannot establish that a gateway added a system prompt. The report keeps this observation without deducting points. If the closest candidate differs from the claimed model, check the attribution gate, repeat with Standard and compare with a known reference under the same conditions.

## Why can certain models appearing near the top of nearest neighbors be treated as model substitution?

First up, everyone's favorite classic: Claude coming back as DeepSeek.

It's practically impossible for DeepSeek to show up in the top 2 or even top 3 nearest neighbors of any current mainstream Claude or GPT model.

Because of how they are trained, nearly every model develops its own signature color preferences (see the Principles section for details), and entire model families tend to favor distinct color families and clusters. That's why half or more of a Claude run's top-5 nearest neighbors are other Claude models, and the same holds for GPT.

Across the nearly one hundred thousand probe requests we've collected, certain hex colors are literally only ever emitted by one specific model.

By the same token, certain colors simply never occur in a given model. For example, suppose Claude Opus 5.5 frequently picks `#66CCFF` on one specific prompt, whereas DeepSeek V4.1 Flash 1017 picks `#39C5BB` *(purely illustrative examples — those two are Luo Tianyi blue and Hatsune Miku teal)*.

Now imagine the "pure exclusive official-relay Opus 5.5" endpoint you paid for starts spitting out colors that only DeepSeek emits. Enough said.

*(Come on, pick a more plausible matching color!.jpg)*

Keep in mind, though, that heavy prompt injection can also alter model behavior and elicit rare colors — treat this as a diagnostic clue and evaluate carefully. *(Then again, I doubt any provider deliberately injects a prompt telling Claude to output DeepSeek-exclusive hex codes.)*

## Why is the match score relatively low even when I already know for sure which model it is?

Answers can vary with the date, provider and configuration. A score of 90 does not mean a 90% probability that a model is genuine. Similar models can score highly. A low score alone cannot establish substitution.

A first Standard check uses 10 prompts in English and Chinese with three answers per language, for 60 requests. If the answers match the claimed direct reference, ModelPrism also applies stratified permutation checks for fine-grained within-group color differences and recurring cross-group color shifts. With at least 16 comparable groups, this adjustment deducts up to 6 points in total. Channel deductions apply separately. A score can fall from 90 to 85 while the verdict remains a match. An independent 60-request confirmation uses its own rules.

Each prompt in one language is one group. Both sides need at least two valid answers for that group to count. With 12 to 15 comparable groups, the score is capped at 84 before channel deductions. With fewer than 12, the cap is 79. Very sparse results may receive no score. Check for failed requests and missing reference answers.

## Why do you recommend using the ModelPrism Skill edition?

Here's why: the ModelPrism Skill edition includes several new capabilities specifically tailored to AI agents. Some subtle forensic clues are things only an AI investigator can spot at a glance, so pairing an AI agent with those Skill features gives you the best of both worlds! Feel free to try it out and share your feedback~

## Why can't I ask 30 color questions in the same chat window to run a self-audit?

Let me hand the mic to Gemini Neon for a second — my hands are tired from writing docs.

Within a single context window, LLMs exhibit strong autocorrelation: right after emitting a hex code on the previous turn, the next response either deliberately avoids it (negative autocorrelation) or locks onto the same palette (positive autocorrelation), violating the statistical independence assumption across samples. Accordingly, `ModelPrism Skill`'s zero-key self-audit protocol enforces **1 prompt = 1 fresh, blank-context read-only Subagent**, and prioritizes `stealth` implicit CSS probes on coding-assistant hosts to minimize system-prompt drift.

Oof, that's a mouthful. Let me translate that into plain English:

Models act a lot like people — once they answer one question, they'll either dodge their previous pick or stay stuck on it on the next round, throwing off the measurement. So you have to wipe the model's memory clean before each question. In `ModelPrism Skill`, that means spinning up a fresh batch of clean-context subagents (we can't scrub the host system prompt, so we scrub the user conversation history instead) to answer each probe independently.

## I'm a service provider — why is the model I host flagging anomalies?

Please email me at kirarin@kirarin.dev and attach the exported audit JSON from your test run. I'll review it and reply with the detailed findings and explanation. Color-preference probing is genuinely the best-suited approach we have to date (you can check the benchmark comparison in the Principles section), though even the most rigorous method can have edge cases — thank you very much for your understanding. *(bows)*

## Yo, this tool is actually insane—total game-changer! Shut up and take my money!

Haha, appreciate the love! The tool is completely free to use, but if it saved you some time (or sanity), you can help cover server costs via [https://ko-fi.com/kirarin](https://ko-fi.com/kirarin)
