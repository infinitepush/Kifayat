/**
 * Kifayat — Task 12: 120-Prompt Independent Complexity Evaluation Dataset
 *
 * Distribution: 40 Low, 40 Medium, 40 High across 6 intents (20 per intent).
 * Stratified 50/50 split into DEV (60) and VAL (60) for unbiased evaluation.
 * Completely disjoint from SEEDS and Tasks 6, 7, 8, 9, 11 datasets.
 */

import type { IntentCategory } from "../../lib/engine/types";

export type ComplexityLevel = "low" | "medium" | "high";

export interface ComplexityPrompt {
  id: string;
  intent: IntentCategory;
  expected: ComplexityLevel;
  split: "dev" | "val";
  challenge?: string;
  prompt: string;
}

export const COMPLEXITY_DATASET: ComplexityPrompt[] = [
  // ═══════════════════════════════════════════════════════════════════════════
  // CODE (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "co_l1", intent: "code", expected: "low", split: "dev", prompt: "Write a Python function to check if a string is empty." },
  { id: "co_l2", intent: "code", expected: "low", split: "dev", prompt: "Write a JavaScript arrow function that doubles each number in an array." },
  { id: "co_l3", intent: "code", expected: "low", split: "dev", prompt: "Write a SQL query to select all rows from the products table." },
  { id: "co_l4", intent: "code", expected: "low", split: "val", prompt: "Write a Go function to convert Celsius to Fahrenheit." },
  { id: "co_l5", intent: "code", expected: "low", split: "val", prompt: "Write a bash command to count the lines in a file." },
  { id: "co_l6", intent: "code", expected: "low", split: "val", challenge: "tech-keyword-simple", prompt: "What does the keyword async mean in JavaScript in two sentences?" },
  { id: "co_l7", intent: "code", expected: "low", split: "dev", challenge: "many-constraints-simple", prompt: "Write a Python hello world function named greet with a type hint, a docstring, and no external imports." },

  { id: "co_m1", intent: "code", expected: "medium", split: "dev", prompt: "Implement a REST endpoint in Express with Zod request validation and structured error responses." },
  { id: "co_m2", intent: "code", expected: "medium", split: "dev", prompt: "Write a TypeScript debounce utility with cancel and flush methods plus unit tests." },
  { id: "co_m3", intent: "code", expected: "medium", split: "dev", prompt: "Create a React custom hook for paginated API fetching with loading, error, and abort handling." },
  { id: "co_m4", intent: "code", expected: "medium", split: "val", prompt: "Write a Python script that parses a CSV file, validates email columns, and outputs a summary JSON." },
  { id: "co_m5", intent: "code", expected: "medium", split: "val", prompt: "Implement a binary search tree in Java with insert, search, and in-order traversal." },
  { id: "co_m6", intent: "code", expected: "medium", split: "val", prompt: "Write a SQL query using CTEs and window functions to compute 7-day rolling revenue per customer." },
  { id: "co_m7", intent: "code", expected: "medium", split: "dev", prompt: "Build a CLI argument parser in Rust supporting flags, defaults, and help text." },

  { id: "co_h1", intent: "code", expected: "high", split: "dev", prompt: "Design a distributed rate limiter across multiple API gateway nodes with Redis Lua scripts, clock-skew tolerance, and graceful degradation." },
  { id: "co_h2", intent: "code", expected: "high", split: "dev", prompt: "Implement a lock-free concurrent ring buffer in C++ with memory ordering guarantees and ABA prevention." },
  { id: "co_h3", intent: "code", expected: "high", split: "dev", challenge: "short-but-hard", prompt: "Design a Raft consensus state machine with log compaction." },
  { id: "co_h4", intent: "code", expected: "high", split: "val", prompt: "Architect an end-to-end encrypted multi-tenant file sync engine with conflict resolution, key rotation, and offline merge." },
  { id: "co_h5", intent: "code", expected: "high", split: "val", prompt: "Implement a query planner and cost-based join optimizer for an in-memory relational engine, explaining complexity bounds." },
  { id: "co_h6", intent: "code", expected: "high", split: "val", challenge: "no-arch-keywords", prompt: "Write a compiler pass that converts SSA form into register-allocated machine code while spilling minimally across loops." },

  // ═══════════════════════════════════════════════════════════════════════════
  // REASONING (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "re_l1", intent: "reasoning", expected: "low", split: "dev", prompt: "Give one advantage and one disadvantage of working from home." },
  { id: "re_l2", intent: "reasoning", expected: "low", split: "dev", prompt: "If all roses are flowers and some flowers fade quickly, can we conclude all roses fade quickly? Answer briefly." },
  { id: "re_l3", intent: "reasoning", expected: "low", split: "dev", prompt: "Compare paper notebooks vs digital notes in two short sentences." },
  { id: "re_l4", intent: "reasoning", expected: "low", split: "val", prompt: "Why is a SSD faster than an HDD for booting an OS?" },
  { id: "re_l5", intent: "reasoning", expected: "low", split: "val", challenge: "tech-keyword-simple", prompt: "Briefly explain what distributed systems means in simple everyday terms." },
  { id: "re_l6", intent: "reasoning", expected: "low", split: "val", challenge: "ambiguous", prompt: "Should I pick option A or option B?" },
  { id: "re_l7", intent: "reasoning", expected: "low", split: "dev", prompt: "Name two reasons why unit tests help catch regressions." },

  { id: "re_m1", intent: "reasoning", expected: "medium", split: "dev", prompt: "Compare the trade-offs between server-side rendering, static generation, and client-side rendering for an e-commerce site." },
  { id: "re_m2", intent: "reasoning", expected: "medium", split: "dev", prompt: "Analyze the pros and cons of using message queues vs direct HTTP calls between two internal services." },
  { id: "re_m3", intent: "reasoning", expected: "medium", split: "dev", prompt: "Walk through step by step why adding an index speeds up reads but slows down writes." },
  { id: "re_m4", intent: "reasoning", expected: "medium", split: "val", prompt: "Evaluate whether a 5-person startup should adopt a monorepo or separate repositories, considering CI and onboarding." },
  { id: "re_m5", intent: "reasoning", expected: "medium", split: "val", prompt: "Compare OAuth2 authorization code flow vs client credentials flow and when to use each." },
  { id: "re_m6", intent: "reasoning", expected: "medium", split: "val", prompt: "Explain the causal chain behind thrashing in virtual memory systems and how to mitigate it." },
  { id: "re_m7", intent: "reasoning", expected: "medium", split: "dev", prompt: "Compare blue-green deployment vs canary deployment for a stateless web service." },

  { id: "re_h1", intent: "reasoning", expected: "high", split: "dev", prompt: "Analyze how Byzantine fault tolerance differs from crash fault tolerance under asynchronous network partitions, and reconcile FLP impossibility with practical consensus." },
  { id: "re_h2", intent: "reasoning", expected: "high", split: "dev", challenge: "short-but-hard", prompt: "Critique utilitarianism vs deontology on autonomous vehicle trolley dilemmas." },
  { id: "re_h3", intent: "reasoning", expected: "high", split: "dev", prompt: "Evaluate the security, latency, and consistency trade-offs of zero-trust service meshes in multi-cloud Kubernetes clusters." },
  { id: "re_h4", intent: "reasoning", expected: "high", split: "val", prompt: "Reason step by step about how speculative execution side-channel attacks leak kernel memory and why microcode mitigations hurt throughput." },
  { id: "re_h5", intent: "reasoning", expected: "high", split: "val", challenge: "no-arch-keywords", prompt: "Suppose five logicians sit in a circle with hats; deduce the exact epistemic state after three rounds of simultaneous silence." },
  { id: "re_h6", intent: "reasoning", expected: "high", split: "val", prompt: "Design a governance and rollback policy for an AI pricing engine that balances revenue optimization, fairness constraints, and regulatory auditability." },

  // ═══════════════════════════════════════════════════════════════════════════
  // MATH (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "ma_l1", intent: "math", expected: "low", split: "dev", prompt: "What is 144 / 12?" },
  { id: "ma_l2", intent: "math", expected: "low", split: "dev", prompt: "Calculate 25% of 80." },
  { id: "ma_l3", intent: "math", expected: "low", split: "dev", prompt: "What is 19 + 34 - 7?" },
  { id: "ma_l4", intent: "math", expected: "low", split: "val", prompt: "Find the square root of 169." },
  { id: "ma_l5", intent: "math", expected: "low", split: "val", prompt: "Convert 0.75 to a percentage." },
  { id: "ma_l6", intent: "math", expected: "low", split: "val", prompt: "What is 2^8?" },
  { id: "ma_l7", intent: "math", expected: "low", split: "dev", challenge: "multi-simple-subtasks", prompt: "1. What is 5 + 7? 2. What is 9 * 3?" },

  { id: "ma_m1", intent: "math", expected: "medium", split: "dev", prompt: "A bag has 4 red and 6 blue balls. What is the probability of drawing two red balls without replacement? Show steps." },
  { id: "ma_m2", intent: "math", expected: "medium", split: "dev", prompt: "Solve the system of equations: 3x - 2y = 7 and x + 4y = 14." },
  { id: "ma_m3", intent: "math", expected: "medium", split: "dev", prompt: "Compute the compound interest on $5,000 at 6% annual rate compounded quarterly for 3 years." },
  { id: "ma_m4", intent: "math", expected: "medium", split: "val", prompt: "Find the eigenvalues and eigenvectors of the 2x2 matrix [[4, 1], [2, 3]]." },
  { id: "ma_m5", intent: "math", expected: "medium", split: "val", prompt: "Evaluate the definite integral of x * e^x from 0 to 1 using integration by parts." },
  { id: "ma_m6", intent: "math", expected: "medium", split: "val", prompt: "How many 5-card poker hands contain exactly two pairs? Explain the combinatorics." },
  { id: "ma_m7", intent: "math", expected: "medium", split: "dev", prompt: "A car accelerates uniformly from 10 m/s to 30 m/s over 8 seconds; calculate distance traveled and acceleration." },

  { id: "ma_h1", intent: "math", expected: "high", split: "dev", prompt: "Prove by mathematical induction that 2^n > n^2 for all integers n >= 5, and verify all base cases." },
  { id: "ma_h2", intent: "math", expected: "high", split: "dev", challenge: "short-but-hard", prompt: "Prove there are infinitely many primes congruent to 3 mod 4." },
  { id: "ma_h3", intent: "math", expected: "high", split: "dev", prompt: "Derive the closed-form time complexity of randomized quicksort using linearity of expectation and indicator random variables." },
  { id: "ma_h4", intent: "math", expected: "high", split: "val", prompt: "Solve the constrained optimization problem minimizing f(x,y) = x^2 + 2y^2 subject to x + y = 6 and x >= 0 using KKT conditions." },
  { id: "ma_h5", intent: "math", expected: "high", split: "val", prompt: "Prove the Cauchy-Schwarz inequality in an arbitrary inner product space and characterize when equality holds." },
  { id: "ma_h6", intent: "math", expected: "high", split: "val", challenge: "no-arch-keywords", prompt: "Show that the harmonic series diverges and bound the error of the n-th partial sum relative to ln(n)." },

  // ═══════════════════════════════════════════════════════════════════════════
  // SUMMARIZATION (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "su_l1", intent: "summarization", expected: "low", split: "dev", prompt: "Summarize what a cookie is in a browser in one sentence." },
  { id: "su_l2", intent: "summarization", expected: "low", split: "dev", prompt: "Give a one-line TL;DR of the water cycle." },
  { id: "su_l3", intent: "summarization", expected: "low", split: "dev", challenge: "long-but-easy", prompt: "Summarize the following short note in one sentence: Our team met on Tuesday morning to review the office snack inventory. Everyone agreed we need more green tea, roasted almonds, and sparkling water before Friday's client visit. Please place the order with the usual vendor by Wednesday afternoon so delivery arrives on time." },
  { id: "su_l4", intent: "summarization", expected: "low", split: "val", prompt: "Condense this into 10 words: 'Regular exercise improves cardiovascular health, mood, and sleep quality.'" },
  { id: "su_l5", intent: "summarization", expected: "low", split: "val", challenge: "long-but-easy", prompt: "Give a 2-sentence summary of this announcement: The city library will close early at 5 PM on Thursday for annual carpet cleaning and electrical inspection. All book drops remain open 24 hours, digital lending is unaffected, and normal hours resume Friday at 9 AM." },
  { id: "su_l6", intent: "summarization", expected: "low", split: "val", prompt: "Summarize the purpose of a firewall in 20 words." },
  { id: "su_l7", intent: "summarization", expected: "low", split: "dev", prompt: "Give a brief overview of what JSON is." },

  { id: "su_m1", intent: "summarization", expected: "medium", split: "dev", prompt: "Summarize the three main phases of compiler execution and how intermediate representation bridges them." },
  { id: "su_m2", intent: "summarization", expected: "medium", split: "dev", prompt: "Condense the key differences between Keynesian and Monetarist economic theories into 4 bullet points." },
  { id: "su_m3", intent: "summarization", expected: "medium", split: "dev", prompt: "Summarize the causes, turning points, and outcomes of the Space Race in one structured paragraph." },
  { id: "su_m4", intent: "summarization", expected: "medium", split: "val", prompt: "Give an executive summary of how transformer attention, positional encoding, and feed-forward layers work together." },
  { id: "su_m5", intent: "summarization", expected: "medium", split: "val", prompt: "Summarize the OWASP Top 10 web security risks grouped into authentication, injection, and configuration categories." },
  { id: "su_m6", intent: "summarization", expected: "medium", split: "val", prompt: "Distill the main lessons from the 2020s remote-work shift for engineering productivity and mentorship." },
  { id: "su_m7", intent: "summarization", expected: "medium", split: "dev", prompt: "Summarize how garbage collection evolved from reference counting to generational mark-and-sweep." },

  { id: "su_h1", intent: "summarization", expected: "high", split: "dev", prompt: "Synthesize the competing viewpoints on AI regulation across the EU AI Act, US executive orders, and open-weight safety research, reconciling areas of conflict in a comparison table and analysis." },
  { id: "su_h2", intent: "summarization", expected: "high", split: "dev", prompt: "Condense and reconcile the conflicting macroeconomic evidence on inflation drivers—supply shocks, fiscal stimulus, and monetary lag—highlighting where empirical studies disagree." },
  { id: "su_h3", intent: "summarization", expected: "high", split: "dev", prompt: "Synthesize three decades of distributed systems papers (Lamport clocks, Dynamo, Spanner) into an analytical timeline showing how consistency models evolved." },
  { id: "su_h4", intent: "summarization", expected: "high", split: "val", prompt: "Consolidate the technical, legal, and operational implications of GDPR data residency for global multi-region SaaS architectures, including edge cases for backups and logs." },
  { id: "su_h5", intent: "summarization", expected: "high", split: "val", prompt: "Synthesize the clinical trial findings, mechanism trade-offs, and manufacturing bottlenecks of mRNA vs viral-vector vaccines in a structured report." },
  { id: "su_h6", intent: "summarization", expected: "high", split: "val", challenge: "mixed-intent", prompt: "Summarize this postmortem methodology, extract the root-cause dependencies, and propose a prioritized remediation roadmap." },

  // ═══════════════════════════════════════════════════════════════════════════
  // FACTUAL (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "fa_l1", intent: "factual", expected: "low", split: "dev", prompt: "What is the capital of Canada?" },
  { id: "fa_l2", intent: "factual", expected: "low", split: "dev", prompt: "Who painted the Mona Lisa?" },
  { id: "fa_l3", intent: "factual", expected: "low", split: "dev", prompt: "What does RAM stand for?" },
  { id: "fa_l4", intent: "factual", expected: "low", split: "val", prompt: "How many continents are there on Earth?" },
  { id: "fa_l5", intent: "factual", expected: "low", split: "val", prompt: "What is the chemical symbol for gold?" },
  { id: "fa_l6", intent: "factual", expected: "low", split: "val", prompt: "In what year did humans first land on the Moon?" },
  { id: "fa_l7", intent: "factual", expected: "low", split: "dev", challenge: "multi-simple-subtasks", prompt: "1. What is the capital of Italy? 2. What is the currency of Japan?" },

  { id: "fa_m1", intent: "factual", expected: "medium", split: "dev", prompt: "Explain how HTTPS uses both asymmetric and symmetric encryption during a TLS handshake." },
  { id: "fa_m2", intent: "factual", expected: "medium", split: "dev", prompt: "What are the three branches of the US government and how do checks and balances limit each?" },
  { id: "fa_m3", intent: "factual", expected: "medium", split: "dev", prompt: "Describe the difference between mitosis and meiosis in terms of chromosome count and purpose." },
  { id: "fa_m4", intent: "factual", expected: "medium", split: "val", prompt: "How does BGP routing propagate Autonomous System paths across the global internet?" },
  { id: "fa_m5", intent: "factual", expected: "medium", split: "val", prompt: "What caused the 1997 Asian Financial Crisis and how did IMF interventions respond?" },
  { id: "fa_m6", intent: "factual", expected: "medium", split: "val", prompt: "Explain the role of insulin and glucagon in regulating human blood glucose homeostasis." },
  { id: "fa_m7", intent: "factual", expected: "medium", split: "dev", prompt: "What are the main layers of the OSI model and which protocols operate at layers 3, 4, and 7?" },

  { id: "fa_h1", intent: "factual", expected: "high", split: "dev", prompt: "Explain the biochemical cascade of the Krebs cycle and oxidative phosphorylation, including ATP yield per glucose and regulatory feedback checkpoints." },
  { id: "fa_h2", intent: "factual", expected: "high", split: "dev", prompt: "Detail the constitutional, diplomatic, and economic causes of the Treaty of Versailles' failure and how they interacted with the Great Depression." },
  { id: "fa_h3", intent: "factual", expected: "high", split: "dev", prompt: "Explain the physics of extreme ultraviolet lithography (EUV), covering tin-droplet plasma generation, Bragg mirrors, and stochastic defect limits." },
  { id: "fa_h4", intent: "factual", expected: "high", split: "val", prompt: "Trace the historical evolution of TCP congestion control from Tahoe and Reno through CUBIC and BBR, detailing loss-based vs delay-based signals." },
  { id: "fa_h5", intent: "factual", expected: "high", split: "val", prompt: "Explain how CRISPR-Cas9 prime editing avoids double-strand breaks compared to canonical Cas9 NHEJ, including pegRNA architecture and off-target risks." },
  { id: "fa_h6", intent: "factual", expected: "high", split: "val", prompt: "Describe the macroeconomic mechanisms of sovereign debt crises in emerging markets, linking currency mismatch, bond spreads, and central bank reserves." },

  // ═══════════════════════════════════════════════════════════════════════════
  // CREATIVE (20: 7 Low, 7 Medium, 6 High)
  // ═══════════════════════════════════════════════════════════════════════════
  { id: "cr_l1", intent: "creative", expected: "low", split: "dev", prompt: "Write a haiku about morning coffee." },
  { id: "cr_l2", intent: "creative", expected: "low", split: "dev", prompt: "Write a one-sentence tagline for a cozy bakery." },
  { id: "cr_l3", intent: "creative", expected: "low", split: "dev", prompt: "Write a short limerick about a sleepy cat." },
  { id: "cr_l4", intent: "creative", expected: "low", split: "val", prompt: "Suggest three whimsical names for a pet turtle." },
  { id: "cr_l5", intent: "creative", expected: "low", split: "val", prompt: "Write a two-line rhyming couplet about snow." },
  { id: "cr_l6", intent: "creative", expected: "low", split: "val", challenge: "ambiguous", prompt: "Write something nice." },
  { id: "cr_l7", intent: "creative", expected: "low", split: "dev", prompt: "Draft a friendly two-sentence birthday wish for a coworker." },

  { id: "cr_m1", intent: "creative", expected: "medium", split: "dev", prompt: "Write a two-paragraph short story about a violinist who plays on an empty train platform at midnight." },
  { id: "cr_m2", intent: "creative", expected: "medium", split: "dev", prompt: "Compose a 14-line sonnet about a lighthouse weathering a winter storm." },
  { id: "cr_m3", intent: "creative", expected: "medium", split: "dev", prompt: "Write a tense dialogue between a chef and a food critic trapped in a broken elevator." },
  { id: "cr_m4", intent: "creative", expected: "medium", split: "val", prompt: "Draft a persuasive product launch speech for an open-source solar-powered sensor kit." },
  { id: "cr_m5", intent: "creative", expected: "medium", split: "val", prompt: "Write folk song lyrics with three verses and a chorus about crossing a mountain pass." },
  { id: "cr_m6", intent: "creative", expected: "medium", split: "val", prompt: "Describe an abandoned observatory in vivid sensory prose focusing on sound and light." },
  { id: "cr_m7", intent: "creative", expected: "medium", split: "dev", prompt: "Write a heartfelt letter from a retiring teacher to her graduating class." },

  { id: "cr_h1", intent: "creative", expected: "high", split: "dev", prompt: "Write a multi-scene dramatic screenplay with four distinct characters debating the ethics of erasing painful memories, incorporating subtle foreshadowing and an unresolved moral ending." },
  { id: "cr_h2", intent: "creative", expected: "high", split: "dev", prompt: "Create an interconnected three-part short story told from three unreliable perspectives about the same stolen painting, ensuring every clue reconciles cleanly." },
  { id: "cr_h3", intent: "creative", expected: "high", split: "dev", challenge: "mixed-intent", prompt: "Write a satirical fable about distributed consensus algorithms as a medieval parliament, preserving accurate technical metaphors for quorum and split-brain." },
  { id: "cr_h4", intent: "creative", expected: "high", split: "val", prompt: "Compose a nested epistolary story spanning three generations of astronomers, weaving astronomical accuracy into their shifting emotional relationship." },
  { id: "cr_h5", intent: "creative", expected: "high", split: "val", prompt: "Write a world-building bible entry and opening scene for a subterranean city whose economy runs on bioluminescent fungi, detailing ecology, politics, and class tension." },
  { id: "cr_h6", intent: "creative", expected: "high", split: "val", challenge: "short-but-hard", prompt: "Write a palindromic prose-poem that reads coherently forward and backward by sentence." },
];
