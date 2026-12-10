/** A page's title, and nothing said about it. */
export default function PageTitle({ title }: { title: string }) {
  return (
    <h1 id="collection-title" className="text-display text-balance text-ink">
      {title}
    </h1>
  );
}
