import { ChevronRight, type LucideIcon } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { type SectionId, sectionUrl } from "../sections";

/** Where the tiles of the surrounding plugin lead. */
export const TileSectionContext = createContext<SectionId>("overview");

interface TileProps {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "warn" | "err" | "accent";
}

export function Tile({ icon: Icon, label, value, detail, tone }: TileProps) {
  const section = useContext(TileSectionContext);
  return (
    <a className={`tile ${tone ? `tone-${tone}` : ""}`} href={sectionUrl(section)}>
      <span className="tile-head">
        <span className="tile-label">
          <Icon size={13} />
          {label}
        </span>
        <ChevronRight size={13} className="tile-chevron" aria-hidden="true" />
      </span>
      <strong className={`tile-value ${tone ?? ""}`}>{value}</strong>
      <span className="tile-detail">{detail}</span>
    </a>
  );
}
