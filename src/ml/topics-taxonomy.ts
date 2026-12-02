export interface BuiltinTopicDef {
  id: string;
  label: string;
  anchorText: string;
  keywords: string[];
}

/**
 * Rich internet slang, abbreviations, and domain terminology expander.
 * Bridges colloquial X shorthand to full semantic concepts across all modes.
 */
export const SLANG_EXPANSIONS: Record<string, string> = {
  // AI / ML / Open Source AI
  llm: 'large language model ai',
  llms: 'large language models ai',
  gguf: 'open source local quantized ai model weights llama.cpp',
  q4_k_m: 'quantized open weights local model inference',
  q8_0: 'quantized weights local ai inference',
  lora: 'fine tuning adapter open source ai model weights',
  qlora: 'quantized fine tuning open source ai model',
  vllm: 'open source llm inference serving engine gpu',
  ollama: 'local open source ai model runner weights',
  'llama.cpp': 'local open source ai model inference gguf',
  llama: 'meta open weights ai language model',
  qwen: 'open source multilingual ai language model weights',
  deepseek: 'open weights reasoning ai model release',
  mistral: 'open weights european ai language model',
  gemma: 'google open weights ai model',
  hf: 'hugging face open source ai models weights datasets',
  huggingface: 'open source ai models hub weights datasets',
  moe: 'mixture of experts neural network architecture',
  rlhf: 'reinforcement learning human feedback model alignment',
  sota: 'state of the art benchmark performance',
  evals: 'ai model benchmarks evaluation scores',
  rag: 'retrieval augmented generation vector search',
  vram: 'gpu memory local ai inference hardware',
  tok: 'tokens per second inference speed',
  // Software Engineering & Tech
  ts: 'typescript programming software',
  js: 'javascript web development',
  py: 'python programming',
  rs: 'rust systems programming',
  k8s: 'kubernetes containers infrastructure devops',
  pr: 'pull request code review git',
  ci: 'continuous integration build pipeline',
  cd: 'continuous deployment release',
  cve: 'security vulnerability exploit patch',
  '0day': 'zero day cybersecurity exploit',
  oss: 'open source software repository github',
  cli: 'command line tool developer utility',
  sdk: 'software development kit library api',
  wasm: 'webassembly browser runtime performance',
  webgpu: 'browser gpu compute shader acceleration',
  // Startups / Finance / Markets
  mrr: 'monthly recurring revenue saas startup',
  arr: 'annual recurring revenue saas business',
  pmf: 'product market fit startup growth',
  yc: 'y combinator startup founder demo day',
  vc: 'venture capital startup funding round',
  ath: 'all time high price market rally',
  atl: 'all time low price market drop',
  etf: 'exchange traded fund finance investing',
  fed: 'federal reserve interest rates macro economy',
  cpi: 'inflation consumer price index macro',
  // Crypto / Web3
  defi: 'decentralized finance crypto protocol',
  ct: 'crypto twitter web3 trading',
  wagmi: 'we are all gonna make it crypto optimism',
  ngmi: 'not gonna make it failure critique',
  fud: 'fear uncertainty doubt market sentiment',
  airdrop: 'crypto token giveaway claim wallet',
  // Internet Slang / Discourse / Ragebait Signals
  ratio: 'replies outnumber likes controversial disagreement',
  delulu: 'delusional unrealistic exaggeration',
  grift: 'scam opportunistic outrage monetization',
  cooked: 'finished ruined defeated situation',
  mid: 'mediocre overrated unimpressive',
  kino: 'cinema great film movie appreciation',
  stan: 'obsessive fandom fanbase loyalty',
  cope: 'denial rationalization defensive reaction',
  seethe: 'angry outraged reaction',
  lfg: 'excited lets go enthusiasm',
  tbh: 'to be honest opinion',
  imo: 'in my opinion perspective',
  imho: 'in my humble opinion',
  afaik: 'as far as i know',
  iykyk: 'if you know you know inside reference',
  smh: 'shaking my head disappointment',
  ngl: 'not gonna lie candidly',
  fr: 'for real genuine agreement',
  rn: 'right now currently',
  goat: 'greatest of all time top sports player artist',
  fomo: 'fear of missing out hype urgency',
  tldr: 'summary brief overview',
  // Gaming
  fps: 'first person shooter frame rate gaming',
  rpg: 'role playing video game',
  dlc: 'downloadable game expansion content',
  goty: 'game of the year video games',
  nerf: 'balance reduction game patch',
  buff: 'balance boost game patch',
};

export const BUILTIN_TOPICS: BuiltinTopicDef[] = [
  {
    id: 'open_source_ai',
    label: 'Open-Source AI',
    anchorText:
      'open source ai models open weights local llm inference quantization gguf llama qwen deepseek mistral gemma fine tuning lora hugging face transformers vllm ollama',
    keywords: ['open source ai', 'open weights', 'gguf', 'llama', 'qwen', 'deepseek', 'mistral', 'gemma', 'ollama', 'vllm', 'huggingface', 'lora', 'quantized', 'local llm', 'weights'],
  },
  {
    id: 'ai_research',
    label: 'AI & ML Research',
    anchorText:
      'artificial intelligence machine learning neural networks transformers reasoning benchmarks alignment scaling laws multimodal agents training',
    keywords: ['ai', 'machine learning', 'neural', 'transformer', 'benchmark', 'reasoning', 'agent', 'dataset', 'training', 'gpt', 'claude', 'gemini', 'arxiv', 'paper'],
  },
  {
    id: 'software_eng',
    label: 'Software Engineering',
    anchorText:
      'programming code architecture compiler rust typescript python javascript react browser extension database performance debugging open source github',
    keywords: ['code', 'programming', 'typescript', 'rust', 'python', 'javascript', 'react', 'compiler', 'database', 'api', 'github', 'debug', 'linux', 'browser', 'architecture'],
  },
  {
    id: 'science_space',
    label: 'Science & Space',
    anchorText:
      'physics biology astronomy space rocket launch telescope nasa fusion quantum chemistry climate research study peer reviewed discovery',
    keywords: ['science', 'physics', 'biology', 'space', 'rocket', 'orbit', 'nasa', 'quantum', 'telescope', 'experiment', 'research', 'study', 'discovery', 'chemistry'],
  },
  {
    id: 'startups_business',
    label: 'Startups & Business',
    anchorText:
      'startup founder indie hacker saas revenue growth product launch bootstrapping venture capital customers pricing marketing strategy',
    keywords: ['startup', 'founder', 'saas', 'revenue', 'mrr', 'arr', 'product', 'launch', 'customers', 'bootstrapped', 'funding', 'venture', 'company', 'business'],
  },
  {
    id: 'finance_markets',
    label: 'Finance & Markets',
    anchorText:
      'stock market equities earnings macro economy inflation interest rates central bank bonds investing portfolio valuation trading',
    keywords: ['stocks', 'market', 'earnings', 'economy', 'inflation', 'fed', 'rates', 'etf', 'investing', 'valuation', 'shares', 'gdp', 'bond', 'dividend'],
  },
  {
    id: 'crypto_web3',
    label: 'Crypto & Web3',
    anchorText:
      'bitcoin ethereum solana blockchain defi crypto wallet token protocol onchain smart contract exchange',
    keywords: ['bitcoin', 'btc', 'eth', 'ethereum', 'solana', 'crypto', 'blockchain', 'defi', 'onchain', 'token', 'wallet', 'web3'],
  },
  {
    id: 'politics_policy',
    label: 'Politics & Policy',
    anchorText:
      'government election legislation congress parliament policy regulation diplomacy geopolitics campaign party vote law',
    keywords: ['election', 'policy', 'government', 'parliament', 'congress', 'senate', 'president', 'minister', 'legislation', 'bill', 'regulation', 'geopolitics', 'vote'],
  },
  {
    id: 'world_news',
    label: 'World News',
    anchorText:
      'breaking news international report journalism conflict treaty summit economy infrastructure crisis update',
    keywords: ['breaking', 'report', 'journalist', 'officials', 'summit', 'international', 'update', 'announced', 'statement'],
  },
  {
    id: 'gaming_esports',
    label: 'Gaming & Esports',
    anchorText:
      'video games pc console playstation xbox nintendo steam gameplay trailer patch esports tournament speedrun rpg fps',
    keywords: ['game', 'gaming', 'steam', 'playstation', 'xbox', 'nintendo', 'esports', 'patch', 'fps', 'rpg', 'goty', 'trailer', 'gameplay'],
  },
  {
    id: 'sports',
    label: 'Sports',
    anchorText:
      'football soccer basketball nba nfl premier league champions league match score goal championship athlete transfer',
    keywords: ['match', 'goal', 'league', 'nba', 'nfl', 'fifa', 'championship', 'playoffs', 'coach', 'player', 'season', 'tournament', 'score'],
  },
  {
    id: 'design_ui',
    label: 'Design & Craft',
    anchorText:
      'ui ux interface typography graphic design motion animation figma css layout product design interaction craft illustration',
    keywords: ['design', 'typography', 'ui', 'ux', 'interface', 'figma', 'css', 'animation', 'layout', 'font', 'motion', 'illustration', 'craft'],
  },
  {
    id: 'film_tv',
    label: 'Film & TV',
    anchorText:
      'movie cinema film director screenplay box office streaming series episode anime animation review soundtrack',
    keywords: ['movie', 'film', 'cinema', 'series', 'episode', 'season', 'director', 'anime', 'trailer', 'box office', 'kino', 'netflix'],
  },
  {
    id: 'music_culture',
    label: 'Music & Culture',
    anchorText:
      'album song concert tour producer vinyl lyrics band artist festival playlist release music',
    keywords: ['album', 'song', 'track', 'concert', 'tour', 'lyrics', 'artist', 'music', 'vinyl', 'festival', 'playlist'],
  },
  {
    id: 'memes_culture',
    label: 'Humor & Internet Culture',
    anchorText:
      'funny joke meme comedy shitpost parody internet culture reaction relatable humor',
    keywords: ['meme', 'joke', 'funny', 'lmao', 'lol', 'parody', 'comedy', 'hilarious', 'shitpost', 'skit'],
  },
  {
    id: 'hardware_gadgets',
    label: 'Hardware & Gadgets',
    anchorText:
      'gpu cpu nvidia amd apple silicon laptop smartphone chip motherboard benchmark battery oled robotics drone',
    keywords: ['gpu', 'cpu', 'nvidia', 'amd', 'chip', 'silicon', 'laptop', 'phone', 'hardware', 'battery', 'robotics', 'oled', 'macbook', 'rtx'],
  },
  {
    id: 'health_fitness',
    label: 'Health & Fitness',
    anchorText:
      'workout training nutrition sleep longevity medicine clinical trial strength running marathon mental health',
    keywords: ['health', 'workout', 'fitness', 'sleep', 'nutrition', 'protein', 'running', 'medicine', 'clinical', 'longevity', 'gym'],
  },
  {
    id: 'productivity_tools',
    label: 'Productivity & Workflows',
    anchorText:
      'workflow automation notes obsidian knowledge base keyboard shortcuts focus deep work habits tools extension',
    keywords: ['workflow', 'productivity', 'automation', 'obsidian', 'notes', 'habits', 'focus', 'shortcuts', 'extension', 'setup'],
  },
  {
    id: 'law_privacy',
    label: 'Law & Digital Privacy',
    anchorText:
      'privacy encryption security open web antitrust court ruling copyright gdpr surveillance digital rights',
    keywords: ['privacy', 'encryption', 'antitrust', 'court', 'ruling', 'copyright', 'gdpr', 'surveillance', 'rights', 'lawsuit'],
  },
  {
    id: 'climate_energy',
    label: 'Energy & Climate',
    anchorText:
      'solar battery grid nuclear power renewable energy electric vehicle carbon emissions climate infrastructure',
    keywords: ['solar', 'nuclear', 'battery', 'grid', 'energy', 'renewable', 'ev', 'emissions', 'climate', 'megawatt'],
  },
];
