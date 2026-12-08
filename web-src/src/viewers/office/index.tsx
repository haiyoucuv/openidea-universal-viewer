import type { ViewerProps } from "@/core/types";
import { DocxViewer } from "./DocxViewer";
import { SpreadsheetViewer } from "./SpreadsheetViewer";

export default function OfficeViewer(props: ViewerProps) {
  if (props.file.ext === "docx") {
    return <DocxViewer {...props} />;
  }
  return <SpreadsheetViewer {...props} />;
}
