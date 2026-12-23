"use client";
import { useMemo, useState } from "react";
import { ArrowDownUp, Bookmark } from "lucide-react";
import type { ProjectActivity } from "../lib/community";
import type { ListProject } from "../lib/data";
import type { CardDensity } from "../lib/explore-state";
import { type ProjectNews, unreadCount } from "../lib/unread";
import { cx } from "../lib/cn";
import { sortChoiceFlush, underHeader, panelScroll } from "../lib/ui";
import ChoiceSelect from "./choice-select";
import EmptyState from "./empty-state";
import { FollowedPlaces } from "./follow-place";
import { PanelHeader } from "./panel";
import ProjectCard from "./project-card";

const time = (date?: string) => (date ? Date.parse(date) || 0 : 0);

/**
 * The projects a user has saved, as cards like the project list's, with what
 * is new on each. Self-contained inside a `Panel`: it lays out its own
 * header, sorting and scrolling list.
 */
export default function SavedProjects({
  projects,
  activity,
  density,
  news,
  onOpen,
  onSave,
  onHover,
}: {
  /** The saved projects, in any order. */
  projects: ListProject[];
  activity: Record<string, ProjectActivity>;
  density: CardDensity;
  news: ReadonlyMap<string, ProjectNews>;
  onOpen: (id: string, section?: "discussion" | "updates") => void;
  onSave: (id: string) => void;
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const [sort, setSort] = useState<"activity" | "title">("activity");
  const sorted = useMemo(() => {
    const fresh = (project: ListProject) => {
      const item = news.get(project.id);
      return item ? unreadCount(item) > 0 : false;
    };
    const latest = (project: ListProject) =>
      Math.max(time(news.get(project.id)?.latest), time(project.updated));
    return [...projects].sort((a, b) =>
      sort === "title"
        ? a.title.localeCompare(b.title, "nb")
        : // What has news first, then the latest activity.
          Number(fresh(b)) - Number(fresh(a)) || latest(b) - latest(a),
    );
  }, [news, projects, sort]);

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      aria-labelledby="saved-projects-title"
      data-saved-projects=""
    >
      <PanelHeader
        id="saved-projects-title"
        title="Lagret"
        actions={
          sorted.length > 1 && (
            <ChoiceSelect
              label="Sorter lagrede prosjekter"
              value={sort}
              className={cx(sortChoiceFlush, "mr-1")}
              icon={<ArrowDownUp size={14} />}
              onChange={(value) => setSort(value as typeof sort)}
              options={[
                { value: "activity", label: "Aktivitet" },
                { value: "title", label: "Alfabetisk" },
              ]}
            />
          )
        }
      />
      <div
        className={cx(panelScroll, underHeader)}
        data-saved-scroll=""
        data-drawer-scroll
      >
        <FollowedPlaces className="pt-1 pb-3" />
        {sorted.length === 0 ? (
          <EmptyState
            level={2}
            icon={<Bookmark size={24} />}
            title="Ingen lagrede prosjekter"
            description="Lagre et prosjekt, så finner du det her og får vite når noe endrer seg."
          />
        ) : (
          <ol aria-label="Lagrede prosjekter" className="relative" data-sheet-rules="">
            {sorted.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                commentCount={activity[project.id]?.comments ?? 0}
                density={density}
                saved
                news={news.get(project.id)}
                onOpen={onOpen}
                onSave={onSave}
                onHover={onHover}
              />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
