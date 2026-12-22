/**
 * Moves `Date` on by as many days as TEST_LATER says, to find specs (and
 * code) that only work until some date: `TEST_LATER=15 bun run test`. Loaded
 * by the specs' server and by the tests (playwright.config.ts), and put in
 * their pages (tests/support.ts), where `testLater` says it.
 */
(() => {
  const days = typeof process === "undefined" ? globalThis.testLater : Number(process.env.TEST_LATER);
  if (!days || globalThis.Date.later) return;
  const ahead = days * 24 * 3600_000;
  const Now = Date;
  globalThis.Date = class Date extends Now {
    static later = true;
    constructor(...given) {
      if (given.length) super(...given);
      else super(Now.now() + ahead);
    }
    static now() {
      return Now.now() + ahead;
    }
    // Dates made before, or by the platform, are dates too.
    static [Symbol.hasInstance](value) {
      return value instanceof Now;
    }
  };
})();
