"use client";
import { type FormEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import type { Project } from "../lib/data";
import { answeredTimeline, dueYears, type ProjectQuestion as Question, projectQuestion } from "../lib/project-question";
import { answerPill, fieldFrame, fieldSize, fieldTone, fieldWrong, iconFrame, iconHover, primaryButton } from "../lib/ui";
import { httpsLink, withHttps } from "../lib/web-address";
import { useAuth } from "./auth-provider";
import { useCommunity } from "./community-provider";
import { useToday } from "./relative-time";

const noSubscription = () => () => {};
/** Put away or answered in this browser: by the question, so a new date asks again. */
const keyOf = (project: Project, question: Question) => `planfri-asked:${project.id}:${question.check}:${question.date}`;
function putAway(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function keepAway(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    /* Put away for as long as the page is open. */
  }
}

/**
 * Under a project's timeline while a date on it has gone by: one question a
 * reader beside the site can answer, by a press ("Ja"; "Ikke ennå", then a
 * year), with a source if they have one (see `lib/project-question.ts`). A
 * member's answer goes to Forslag; a moderator's is saved at once.
 */
export default function ProjectQuestion({
  project,
  onNotify,
}: {
  project: Project;
  onNotify: (message: string, options?: { error?: boolean }) => void;
}) {
  const today = useToday();
  const question = today ? projectQuestion(project, Date.parse(`${today}T12:00:00Z`), project.looked?.settled) : undefined;
  if (!today || !question) return null;
  const key = keyOf(project, question);
  // Another question starts afresh.
  return <Asked key={key} storeKey={key} project={project} question={question} today={today} onNotify={onNotify} />;
}

function Asked({
  project,
  question,
  today,
  storeKey,
  onNotify,
}: {
  project: Project;
  question: Question;
  today: string;
  storeKey: string;
  onNotify: (message: string, options?: { error?: boolean }) => void;
}) {
  const { requireLogin, canModerate } = useAuth();
  const { suggest, editProject } = useCommunity();
  // Read once hydrated: the server can't know what this browser put away.
  const stored = useSyncExternalStore(noSubscription, () => putAway(storeKey), () => false);
  const [dismissed, setAway] = useState(false);
  const away = stored || dismissed;
  const [answer, setAnswer] = useState<"yes" | "not-yet">();
  const [due, setDue] = useState<string>();
  const [source, setSource] = useState("");
  const [wrong, setWrong] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const titleId = useId();
  const box = useRef<HTMLElement>(null);
  if (away && !sent) return null;

  /** On to the next part of the answer, focus with it: what was pressed is gone. */
  function step(change: () => void) {
    change();
    requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
  }
  function choose(next: "yes" | "not-yet") {
    if (!requireLogin("Du må være logget inn for å svare.")) return;
    step(() => setAnswer(next));
  }
  function dismiss() {
    keepAway(storeKey);
    setAway(true);
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending || !answer || (answer === "not-yet" && !due)) return;
    const link = withHttps(source) || undefined;
    if (link && !httpsLink(link)) return setWrong(true);
    setSending(true);
    const answered = (timeline: Project["timeline"]) =>
      answeredTimeline(
        timeline,
        question,
        answer === "yes" ? { yes: true } : { due: due!, source: link },
        today.slice(0, 7),
      );
    try {
      if (canModerate)
        await editProject(project.id, (current) => ({ ...current, timeline: answered(current.timeline) }));
      else
        await suggest({
          kind: "correction",
          projectId: project.id,
          changes: { timeline: answered(project.timeline) },
          note: [
            `${question.text} ${answer === "yes" ? "Ja." : `Ikke ennå, ventes ${due}.`}`,
            link && `Kilde: ${link}`,
          ]
            .filter(Boolean)
            .join(" "),
        });
      keepAway(storeKey);
      if (canModerate) onNotify("Endringen er lagret");
      step(() => setSent(true));
    } catch (error) {
      onNotify(errorMessage(error, "Kunne ikke sende svaret."), { error: true });
    } finally {
      setSending(false);
    }
  }

  const years = dueYears(today);
  const asksYear = answer === "not-yet" && !due;
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="relative mt-5 rounded-xl bg-surface-subtle px-4 py-3.5 ring-1 ring-border outline-none ring-inset max-md:mt-4 max-md:px-3.5"
      data-project-question={question.check}
    >
      {sent ? (
        <p id={titleId} role="status" className="text-ui font-medium text-ink">
          Takk! {canModerate ? "Svaret er lagret." : "En moderator ser over svaret, og du får varsel."}
        </p>
      ) : (
        <>
          <p className="pr-8 text-xs text-muted">{question.why}</p>
          <h2 id={titleId} className="mt-1 pr-8 text-ui font-medium text-ink">
            {asksYear ? question.whenDue : answer ? `${answer === "yes" ? "Ja" : `Ventes ${due}`}. Har du en kilde?` : question.text}
          </h2>
          <button
            type="button"
            className={cx(iconFrame, iconHover, "absolute top-2 right-2 size-8 rounded-lg after:absolute after:-inset-1.5")}
            aria-label="Skjul spørsmålet"
            onClick={dismiss}
          >
            <X size={16} />
          </button>
          {!answer && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={answerPill} onClick={() => choose("yes")}>
                Ja
              </button>
              <button type="button" className={answerPill} onClick={() => choose("not-yet")}>
                Ikke ennå
              </button>
            </div>
          )}
          {asksYear && (
            <div className="mt-3 flex flex-wrap gap-2">
              {years.map((year) => (
                <button
                  key={year}
                  type="button"
                  className={cx(answerPill, "tabular-nums")}
                  onClick={() => step(() => setDue(year))}
                >
                  {year}
                </button>
              ))}
            </div>
          )}
          {answer && !asksYear && (
            <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={send}>
              <input
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={source}
                onChange={(event) => {
                  setSource(event.target.value);
                  setWrong(false);
                }}
                aria-invalid={wrong || undefined}
                placeholder="Lenke, om du har en"
                aria-label="Lenke til kilden, om du har en"
                className={cx(fieldFrame, wrong ? fieldWrong : fieldTone, fieldSize, "min-w-48 flex-1 md:text-sm")}
              />
              <button type="submit" className={primaryButton} disabled={sending}>
                {sending ? "Sender …" : canModerate ? "Lagre" : "Send svaret"}
              </button>
              {wrong && (
                <p role="alert" className="basis-full text-xs text-danger">
                  Bruk en https-lenke som kilde
                </p>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}
