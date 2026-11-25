declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    /** Secret. DeepSeek API key for AI cooking advice; the feature is off without it. */
    DEEPSEEK_API_KEY?: string;
    /** Optional overrides, e.g. to point local testing at a mock server. */
    DEEPSEEK_BASE_URL?: string;
    DEEPSEEK_MODEL?: string;
    ADVICE_QUOTA?: DurableObjectNamespace<import("./lib/advice/quota-object").AdviceQuota>;
  }
}
