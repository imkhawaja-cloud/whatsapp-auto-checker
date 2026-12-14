export const TARGET_NUMBER = '+923008455470';
export const REPORT_EVERYTHING = true;
export const WEEKLY_HEALTH_CHECK = true;

export const CHECKS = [
  {
    name: 'Website example.com is up',
    run: async () => {
      const res = await fetch('https://example.com', {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      return { ok: res.ok, detail: `HTTP ${res.status}` };
    },
  },
];
