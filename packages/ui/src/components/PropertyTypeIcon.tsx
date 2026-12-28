import React from "react";
import {
  Calendar,
  CalendarClock,
  CheckSquare,
  CircleDot,
  FileText,
  Hash,
  Link2,
  List,
  Mail,
  Phone,
  Sigma,
  Star,
  Tag,
  Tags,
  Type,
} from "lucide-react";

export interface PropertyTypeIconProps {
  /** Column input/type (e.g. "date", "select", "tags", "checkbox", "number", "relation") or column key (e.g. "file.name"). */
  type?: string | null;
  col?: string;
  size?: number;
  className?: string;
}

/** Notion-style small type icon for database column headers and property rows. */
export const PropertyTypeIcon: React.FC<PropertyTypeIconProps> = ({ type, col, size = 13, className }) => {
  const props = {
    size,
    "aria-hidden": true as const,
    className,
    style: { flexShrink: 0, opacity: 0.72 },
  };
  if (col === "file.name" || col === "file.basename") return <FileText {...props} />;
  if (col === "file.day" || col === "file.ctime" || col === "file.mtime") return <Calendar {...props} />;
  const t = (type ?? "").toLowerCase();
  switch (t) {
    case "number":
      return <Hash {...props} />;
    case "date":
      return <Calendar {...props} />;
    case "datetime":
      return <CalendarClock {...props} />;
    case "checkbox":
    case "boolean":
      return <CheckSquare {...props} />;
    case "status":
      return <CircleDot {...props} />;
    case "select":
      return <Tag {...props} />;
    case "multiselect":
    case "tags":
      return <Tags {...props} />;
    case "list":
      return <List {...props} />;
    case "relation":
    case "link":
    case "url":
      return <Link2 {...props} />;
    case "email":
      return <Mail {...props} />;
    case "phone":
      return <Phone {...props} />;
    case "rating":
      return <Star {...props} />;
    case "formula":
    case "rollup":
      return <Sigma {...props} />;
    default:
      return <Type {...props} />;
  }
};
