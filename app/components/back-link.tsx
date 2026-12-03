import Link from "next/link";
import { ArrowLeftIcon } from "./icons";
import { cx } from "../lib/cn";
import { button, textHover, textSize } from "../lib/ui";

export default function BackLink({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className={button(cx(textHover, "w-fit text-muted"), textSize)}>
      <ArrowLeftIcon size={18} aria-hidden="true" />
      Tilbake
    </Link>
  );
}
