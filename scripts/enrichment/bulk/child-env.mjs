import { SECRET_ENV } from '../../../.claude/skills/shop-research/scripts/check-isolation.mjs';

/** The environment for anything that reads the web or runs a model: this process's own, without its keys. */
export const envWithoutSecrets = (env = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET_ENV.test(name) && !/^ANTHROPIC_/i.test(name)));
