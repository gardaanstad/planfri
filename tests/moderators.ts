/**
 * The addresses that moderate in the specs' server (playwright.config.ts
 * starts it with them); `newModerator` in tests/support.ts hands them out.
 */
export const moderatorsPerWorker = 25;
export const moderatorEmail = (worker: number, index: number) => `moderator-${worker}-${index}@example.test`;
/** Sixteen workers' worth. */
export const moderatorEmails = Array.from({ length: 16 * moderatorsPerWorker }, (_, i) =>
  moderatorEmail(Math.floor(i / moderatorsPerWorker), i % moderatorsPerWorker),
);
